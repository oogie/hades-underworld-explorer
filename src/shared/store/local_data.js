// Wat er van HADES in deze browser staat (About: "Your data in this browser") en het wissen ervan per
// categorie: modeldata in de Cache API (gedownload én geïmporteerd), creaties (layer of slice) met hun
// blobs in IndexedDB, en de werkbladinstellingen in session-/localStorage. Zuiver rekenwerk; de UI-toestand (modelCache,
// blob-url's) zet de pagina zelf terug.

import { db } from './db.js';
import { listCreations, removeCreation, blobIdsOf } from './creations.js';
import { settings, session } from './settings.js';
import { announce, TOPICS } from './sync.js';
import { ownFiles, topographyFiles, withPackedSizes, openStore, storedStatus, storedBytes, clearStore } from '../data/model_cache.js';
import { listImported, clearImported } from '../data/imported_models.js';


//→ { models, modelBytes, layers, layerBytes, slices, sliceBytes }; een model telt zodra er iets van in de
//opslag staat, een geïmporteerd model altijd (met zijn bestandsgrootte); de bytes tellen elk bestand één
//keer, de topografie en de compute engine (`runtime`) erbij. modelBytes is de downloadgrootte (`packed`:
//{pad: bytes van de gzip-versie}), niet wat het op schijf is
export async function localDataSummary(manifest, dataBase, { store = null, runtime = [], packed = null } = {}) {
    const creations = await listCreations();
    const allFiles = new Map();
    let models = 0;

    for (const entry of manifest?.models || []) {
        const files = withPackedSizes(ownFiles(manifest, entry.id, dataBase), packed);
        if (files.length && await storedStatus(files, store) !== 'missing') models += 1;
        for (const file of files) allFiles.set(file.url, file);
    }
    for (const file of [...withPackedSizes(topographyFiles(manifest, dataBase), packed), ...runtime]) allFiles.set(file.url, file);

    const imported = await listImported();
    const importedBytes = imported.reduce((sum, r) => sum + (r.files?.slice?.bytes || 0) + (r.separateLayer ? r.files?.layer?.bytes || 0 : 0), 0);

    const sizes = new Map((await db().all('blobs')).map((doc) => [doc.id, doc.bytes?.byteLength || 0]));
    const bytesOf = (kind) => creations.filter((c) => c.kind === kind)
        .reduce((sum, c) => sum + blobIdsOf(c).reduce((s, id) => s + (sizes.get(id) || 0), 0), 0);

    return {
        models: models + imported.length, modelBytes: await storedBytes([...allFiles.values()], store) + importedBytes,
        layers: creations.filter((c) => c.kind === 'layer').length, layerBytes: bytesOf('layer'),
        slices: creations.filter((c) => c.kind === 'slice').length, sliceBytes: bytesOf('slice'),
    };
}

//ook de geïmporteerde modellen: hun bytes gaan mee met de store, hun records apart
export async function clearModels({ cachesImpl = globalThis.caches } = {}) {
    await clearStore(cachesImpl);
    await clearImported();
    announce(TOPICS.models);
}

//alle creaties van één soort, met hun blobs; zonder soort alles
export async function clearCreations(kind) {
    if (!kind) {
        await db().clear('creations');
        await db().clear('blobs');
        announce(TOPICS.creations);
        return;
    }
    for (const creation of await listCreations(kind)) await removeCreation(creation.id);
}

export function clearSettings() {
    settings.clear();
    session.clear();
}

export { openStore };
