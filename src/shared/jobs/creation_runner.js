// Eén creatie van begin tot eind: opslaan als `running`, backend, previews, blobs wegschrijven,
// status bijwerken. De UI krijgt elke tussenstand via onUpdate(creation, progress), waarin
// progress de drie vakken van creation_progress.js is (of null als hij klaar is).
// `inputs({signal})` levert de modeldata voor de worker (uit de opslag van de browser of van de
// server); dat laden valt onder het eerste frame.
// Met `video: {fps}` wordt een reeks frames één mp4 (creation.video); lukt dat niet in deze browser,
// dan komen de frames toch als plaatjes, met een notitie erbij. `timing` (frame_timing.js) geeft de
// voortgangsbalk de verwachte duur per fase en krijgt na een geslaagde creatie de gemeten duur terug.
// Zolang hij loopt houdt deze tab een Web Lock op de creatie (sync.js), zodat andere tabs zien dat hij
// echt gemaakt wordt en niet onderbroken is. Is hij ondertussen toch verwijderd (andere tab, About), dan
// komt hij terug met `removed: true` en gaan zijn blobs ook weg.

import { newCreation, saveCreation, updateCreation, blobIdsOf } from '../store/creations.js';
import { putBlob, removeBlobs } from '../store/blobs.js';
import { holdLock, creationLock } from '../store/sync.js';
import { runOperations, renderPreviews, renderVideo } from './runner.js';
import { createProgress } from './creation_progress.js';
import { errorText } from '../helpers/friendly_error.js';
import { applyPalette } from '../postscript/palette.js';


//`sessionModel` is een geïmporteerd model voor de worker (session_transport.js); `label` komt op de creatie;
//`palette` (params.palette) kleurt de PostScript om voordat hij bewaard en gerenderd wordt
export async function runCreation({ kind, spec, operations, backend, converter, dpi, palette = 'classic', signal, inputs, manifest = null, sessionModel = null, label = '', video = null, timing = null, onUpdate }) {
    const creation = newCreation({ kind, spec, jobs: operations.map((op) => op.job), label });
    const progress = createProgress({
        kind,
        frames: operations.length,
        video: Boolean(video && operations.length > 1),
        expect: timing?.expect || null,
        //zonder kaart slaat de worker de bathymetrie over (tomo_browser_pipeline_worker.js)
        skip: kind === 'slice' && operations.every((op) => op.job?.plot?.map?.visible === false) ? ['bathymetry'] : [],
        onUpdate: (snapshot) => onUpdate?.(creation, snapshot),
    });
    const release = holdLock(creationLock(creation.id));

    try {
        await saveCreation(creation);
        onUpdate?.(creation, progress.snapshot());
        await produce(creation, progress, { operations, backend, converter, dpi, palette, signal, inputs, manifest, sessionModel, video });
        progress.stop();
        if (creation.status === 'done') timing?.remember?.(progress.learned());
        //geslaagd: de tijd van het resultaat (alles staat in de opslag), niet van de opdracht
        if (creation.status === 'done') creation.created = Date.now();

        const stored = await updateCreation(creation.id, {
            status: creation.status, frames: creation.frames, video: creation.video, notice: creation.notice,
            error: creation.error, timing: creation.timing, created: creation.created,
        });
        if (!stored) {
            creation.removed = true;
            await removeBlobs(blobIdsOf(creation));
        }
    }
    finally {
        release();
    }

    onUpdate?.(creation, null);
    return creation;
}

//het eigenlijke werk; zet status, frames, video, notice, error en timing op de creatie
async function produce(creation, progress, { operations, backend, converter, dpi, palette, signal, inputs, manifest, sessionModel, video }) {
    const startedAt = Date.now();
    //wat al in de opslag staat: faalt een latere blob, dan verwijst geen creatie hiernaar en ruimen we het op
    const written = [];
    const store = async (bytes, type) => {
        const id = await putBlob(bytes, type);
        written.push(id);
        return id;
    };

    try {
        const loadInputs = inputs ? () => inputs({ signal }) : null;

        const { files, failures } = await runOperations(operations, {
            backend, signal, loadInputs, manifest, sessionModel,
            onProgress: (p) => {
                progress.frames(p.done, p.total);
                if (p.phase) progress.phase(p.phase);
            },
        });
        const backendMs = Date.now() - startedAt;

        if (!files.length) throw new Error(failures[0] || 'The backend returned no result');
        for (const file of files) file.bytes = applyPalette(file.bytes, palette);

        const onConvert = (p) => progress.create(p.done, p.total, p.step || null);
        let mp4 = null;
        let notice = null;
        if (video && files.length > 1) {
            try { mp4 = await renderVideo(files, { converter, dpi, fps: video.fps, signal, onProgress: onConvert }); }
            catch (error) {
                if (error?.name === 'AbortError' || signal?.aborted) throw error;
                notice = `The video could not be made in this browser (${errorText(error)}); the frames are shown as separate images instead.`;
                progress.video = false;
            }
        }

        //bij een film alleen een thumbnail van het eerste frame; de plaatjes zelf zitten in de film
        const previews = await renderPreviews(mp4 ? files.slice(0, 1) : files, { converter, dpi, signal, onProgress: mp4 ? null : onConvert });

        const saves = files.length + (mp4 ? 1 : 0);
        progress.save(0, saves);
        const frames = [];
        for (const [index, file] of files.entries()) {
            const operation = operations.find((op) => op.name === file.name) || operations[index];
            frames.push({
                index,
                caption: operation?.caption || '',
                psBlobId: await store(file.bytes, 'application/postscript'),
                thumbBlobId: previews[index] ? await store(previews[index].bytes, 'image/png') : null,
            });
            progress.save(index + 1, saves);
        }

        Object.assign(creation, {
            status: 'done',
            frames,
            video: mp4 ? { blobId: await store(mp4.bytes, 'video/mp4'), fps: video.fps, dpi, frames: files.length } : null,
            notice,
            error: failures.length ? failures.join('\n') : null,
            timing: { backendMs, convertMs: Date.now() - startedAt - backendMs },
        });
        progress.save(saves, saves);
    }
    catch (error) {
        const cancelled = error?.name === 'AbortError' || signal?.aborted;
        Object.assign(creation, {
            status: cancelled ? 'cancelled' : 'error',
            error: cancelled ? null : errorText(error),
        });
        //de opslag kan net zo stuk zijn als bij het schrijven: dan blijven ze staan, de oorspronkelijke fout telt
        if (written.length) await removeBlobs(written).catch(() => {});
    }
}
