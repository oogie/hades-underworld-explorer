// De enige plek die de backend-worker en de conversieworker aanstuurt: batches van hoogstens
// zestien frames (de grens van de worker), annuleren via een AbortSignal. `loadInputs()` levert
// per batch de modelbytes ({url: ArrayBuffer}) die de worker overneemt (ze worden verplaatst,
// dus elke batch vraagt ze opnieuw; uit de opslag is dat snel). Voortgang gaat als tellingen:
// { stage: 'frames' | 'convert', done, total, step? }; de fasen van de worker binnen een frame komen
// als { stage: 'frames', done, total, phase } (done = het frame dat loopt).

export const BATCH_SIZE = 16;

export function chunk(list, size = BATCH_SIZE) {
    const result = [];
    for (let i = 0; i < list.length; i += size) result.push(list.slice(i, i + size));
    return result;
}

function throwIfAborted(signal) {
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
}

//operaties → PostScript per frame; frames die mislukken komen in `failures` (vrije tekst).
//`sessionModel` (een geïmporteerd model, session_transport.js) gaat met elke batch mee.
//Met `method: 'data'` komen niet de plots maar de waarden erachter (backend.data, jobs/data_export.js)
export async function runOperations(operations, { backend, signal, onProgress, loadInputs, manifest = null, sessionModel = null, method = 'run' }) {
    const files = [];
    const failures = [];
    const total = operations.length;
    let done = 0;

    onProgress?.({ stage: 'frames', done: 0, total });

    for (const batch of chunk(operations)) {
        throwIfAborted(signal);
        const inputs = loadInputs ? await loadInputs() : null;
        throwIfAborted(signal);

        let current = 0;   //het frame van deze batch dat loopt
        const response = await backend[method](batch, {
            signal,
            ...(inputs ? { inputs } : {}),
            ...(manifest ? { manifest } : {}),
            ...(sessionModel ? { sessionModel } : {}),
            //de fasen binnen een frame (load-modules, run-d3int-…, run-p); bij één frame komen alleen die
            onProgress: (phase) => onProgress?.({ stage: 'frames', done: done + current, total, phase }),
            //de worker meldt per frame start/done/error; alleen een afgerond frame telt
            onBatchProgress: (message) => {
                if (message.phase === 'start') { current = Math.max(0, (message.index || 1) - 1); return; }
                onProgress?.({ stage: 'frames', done: done + (message.index || 0), total });
            },
        });

        files.push(...response.files);
        failures.push(...response.failures);
        done += batch.length;
        onProgress?.({ stage: 'frames', done, total });
    }

    return { files, failures };
}

//alle frames → één mp4 op dezelfde dpi als de previews; de worker meldt 'measure i/n' en 'encode i/n'
export async function renderVideo(files, { converter, dpi, fps, signal, onProgress }) {
    throwIfAborted(signal);
    onProgress?.({ stage: 'convert', step: 'measure', done: 0, total: files.length });

    const { output } = await converter.convert({
        postscript: files.map((file) => file.bytes.slice().buffer),
        format: 'mp4',
        options: { dpi, crop: 'ink', video: { fps } },
        onProgress: (phase) => {
            const match = /^(measure|encode) (\d+)\/(\d+)$/.exec(phase || '');
            if (!match) return;
            onProgress?.({ stage: 'convert', step: match[1], done: Number(match[2]), total: Number(match[3]) });
        },
    });

    return { name: 'video.mp4', bytes: output };
}

//PostScript → PNG-preview per frame; de bytes worden gekopieerd omdat de worker ze overneemt
export async function renderPreviews(files, { converter, dpi, signal, onProgress }) {
    const previews = [];

    for (const [index, file] of files.entries()) {
        throwIfAborted(signal);
        onProgress?.({ stage: 'convert', done: index, total: files.length });

        const { output } = await converter.convert({
            postscript: file.bytes.slice().buffer,
            format: 'png',
            options: { dpi, crop: 'ink' },
        });
        previews.push({ name: file.name.replace(/\.ps$/i, '.png'), bytes: output });
    }

    onProgress?.({ stage: 'convert', done: files.length, total: files.length });
    return previews;
}
