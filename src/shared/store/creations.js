// De creation history: elke creatie is één document met de volledige spec om hem terug te zetten,
// de verstuurde jobs en per frame verwijzingen naar blobs (PostScript, thumbnail).

import { db } from './db.js';
import { removeBlobs } from './blobs.js';
import { announce, TOPICS } from './sync.js';
import { general } from '../helpers/general.js';

export const STATUS = ['running', 'done', 'error', 'cancelled'];


export function newCreation({ kind, spec, jobs = [], label = '' }) {
    if (kind !== 'layer' && kind !== 'slice') throw new Error(`unknown creation kind: ${kind}`);

    return {
        id: general.uuid(),
        kind,
        created: Date.now(),   // bij een geslaagde creatie wordt dit het moment van afronden (creation_runner.js)
        status: 'running',
        label,
        spec: structuredClone(spec),
        jobs: structuredClone(jobs),
        frames: [],          // [{ index, psBlobId, thumbBlobId, caption }]; bij een film alleen frame 0 een thumbnail
        video: null,         // { blobId, fps, frames } als de frames één mp4 zijn geworden
        notice: null,        // tekst voor de gebruiker die geen fout is (de film lukte niet, toch plaatjes)
        timing: { backendMs: 0, convertMs: 0 },
        error: null,
    };
}

//elke wijziging wordt aan de andere tabs gemeld (sync.js), zodat hun history en viewer volgen
export async function saveCreation(creation) {
    const saved = await db().put('creations', creation);
    announce(TOPICS.creations, { id: creation.id });
    return saved;
}

export async function getCreation(id) {
    return db().get('creations', id);
}

//→ de bijgewerkte creatie, of null als hij ondertussen verwijderd is (andere tab, About)
export async function updateCreation(id, patch) {
    if (patch.status && !STATUS.includes(patch.status)) throw new Error(`unknown status ${patch.status}`);
    const current = await getCreation(id);
    if (!current) return null;

    return saveCreation({ ...current, ...patch });
}

//nieuwste eerst; zonder kind alles
export async function listCreations(kind) {
    const all = await db().all('creations');
    return all
        .filter((c) => !kind || c.kind === kind)
        .sort((a, b) => b.created - a.created);
}

//alle blobs van een creatie: PostScript en thumbnail per frame, en de film
export function blobIdsOf(creation) {
    return [...creation.frames.flatMap((f) => [f.psBlobId, f.thumbBlobId]), creation.video?.blobId].filter(Boolean);
}

//verwijdert ook de blobs
export async function removeCreation(id) {
    const creation = await getCreation(id);
    if (!creation) return;

    await removeBlobs(blobIdsOf(creation));
    await db().remove('creations', id);
    announce(TOPICS.creations, { id, removed: true });
}

//[{ day: '2026-07-05', label: '5 July 2026', items: [...] }], nieuwste dag eerst
export function groupByDay(creations) {
    const groups = new Map();

    for (const creation of creations) {
        const day = general.dayKey(creation.created);
        if (!groups.has(day)) groups.set(day, { day, label: general.formatDay(creation.created), items: [] });
        groups.get(day).items.push(creation);
    }

    return [...groups.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}
