// Geïmporteerde modellen: de bytes in de Cache API-store hades-models
// onder een synthetische url imported/<id>/model.bin (en layer.bin bij een apart layerbestand), de
// beschrijving als record in de IndexedDB-store imported_models. Zonder Cache API, of als de opslag
// niets bewaart, blijft alles in het geheugen van deze sessie (record.persistent false). Zuiver
// rekenwerk + opslag; de toestand voor de UI staat in imported_models_state.js.
//
// Record: { id: 'session-model-<n>', label, classification: 'P'|'S'|'votemap', separateLayer,
//   files: { slice: {url, bytes, name}, layer: {url, bytes, name} | null },
//   descriptors: { slice, layer | null }, voteRangeConfirmed, importedAt, persistent }

import { db } from '../store/db.js';
import { openStore, putStored, readStoredBlob, removeStored } from './model_cache.js';
import { updateSessionRuntimeMetadata } from '../tomo_backend/imported_model_metadata.js';


export const IMPORTED_STORE = 'imported_models';
export const IMPORTED_ID = /^session-model-[1-9][0-9]*$/;   //de vorm die de worker eist
export const CLASSIFICATIONS = ['P', 'S', 'votemap'];
export const MAX_LABEL = 120;

export const modelUrl = (id) => `imported/${id}/model.bin`;
export const layerUrl = (id) => `imported/${id}/layer.bin`;

//records die alleen in het geheugen staan (persistent false): zonder bytes heeft IndexedDB geen zin
const memoryRecords = new Map();

//<n> = Date.now(), nooit hergebruikt: twee imports in dezelfde milliseconde krijgen opvolgende nummers
let lastId = 0;

export function newImportedId(now = Date.now()) {
    lastId = Math.max(now, lastId + 1);
    return `session-model-${lastId}`;
}

export function normalizeLabel(value) {
    return String(value || '')
        .replace(/[\u0000-\u001f\u007f]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_LABEL);
}

//het label uit de bestandsnaam, zonder pad en extensie
export function labelFromFilename(filename) {
    const name = String(filename || '').split(/[\\/]/).pop();
    return normalizeLabel(name.replace(/\.(?:asc|bin|d3int|txt)$/i, '') || name);
}

function fileEntry(url, file, descriptor) {
    return { url, bytes: descriptor?.sizeBytes ?? file?.size ?? 0, name: String(file?.name || url.split('/').pop()) };
}

//een nieuw record uit het formulier (nog niet opgeslagen); descriptors komen van de inspector
export function newImportedRecord({ label, classification, separateLayer = false, files, descriptors, voteRangeConfirmed = false }, now = Date.now()) {
    if (!CLASSIFICATIONS.includes(classification)) throw new Error('The model type must be P, S or vote map');
    if (!files?.slice || !descriptors?.slice) throw new Error('The model file has not been validated');
    const separate = Boolean(separateLayer);
    if (separate && (!files.layer || !descriptors.layer)) throw new Error('The layer file has not been validated');
    if (descriptors.slice.sizeBytes !== files.slice.size) throw new Error('The model file does not match its validation');
    if (separate && descriptors.layer.sizeBytes !== files.layer.size) throw new Error('The layer file does not match its validation');

    const id = newImportedId(now);
    return {
        id,
        label: normalizeLabel(label) || labelFromFilename(files.slice.name) || 'imported model',
        classification,
        separateLayer: separate,
        files: {
            slice: fileEntry(modelUrl(id), files.slice, descriptors.slice),
            layer: separate ? fileEntry(layerUrl(id), files.layer, descriptors.layer) : null,
        },
        descriptors: { slice: descriptors.slice, layer: separate ? descriptors.layer : null },
        voteRangeConfirmed: Boolean(voteRangeConfirmed),
        importedAt: now,
        persistent: false,
    };
}

//de descriptor voor een mode; layer valt terug op slice zonder apart layerbestand
export function descriptorFor(record, mode) {
    return (mode === 'layer' && record.separateLayer ? record.descriptors.layer : record.descriptors.slice) || null;
}

function fileFor(record, mode) {
    return mode === 'layer' && record.separateLayer ? record.files.layer : record.files.slice;
}

const resolveStore = async (store) => (store === undefined ? openStore() : store);

//alle records: uit de database plus die van deze sessie alleen in geheugen, nieuwste eerst
export async function listImported(database = db()) {
    const stored = await database.all(IMPORTED_STORE);
    const all = [...stored.filter((record) => !memoryRecords.has(record.id)), ...memoryRecords.values()];
    return all.sort((a, b) => (b.importedAt || 0) - (a.importedAt || 0));
}

//bytes wegschrijven, dan het record; → het record zoals het bewaard is (persistent zegt waar)
export async function putImported(record, files, { store, database = db() } = {}) {
    if (!IMPORTED_ID.test(record?.id || '')) throw new Error('Invalid imported model id');
    const cache = await resolveStore(store);
    const written = [[record.files.slice.url, files.slice]];
    if (record.separateLayer) written.push([record.files.layer.url, files.layer]);

    const results = [];
    for (const [url, blob] of written) results.push(await putStored(url, blob, cache));
    const persistent = results.every(Boolean);
    if (!persistent) {
        //half bewaard heeft geen zin: alles naar het geheugen van deze sessie
        for (const [index, [url, blob]] of written.entries()) {
            if (results[index]) { await removeStored(url, cache); await putStored(url, blob, null); }
        }
    }

    const stored = { ...record, persistent };
    if (persistent) {
        memoryRecords.delete(stored.id);
        await database.put(IMPORTED_STORE, stored);
    }
    else {
        memoryRecords.set(stored.id, stored);
    }
    return stored;
}

export async function removeImported(id, { store, database = db() } = {}) {
    const cache = await resolveStore(store);
    for (const url of [modelUrl(id), layerUrl(id)]) await removeStored(url, cache);
    memoryRecords.delete(id);
    await database.remove(IMPORTED_STORE, id);
}

//na "delete all models": de records weg (de bytes gaan al mee met clearStore)
export async function clearImported(database = db()) {
    memoryRecords.clear();
    await database.clear(IMPORTED_STORE);
}

//→ Blob uit de opslag of het geheugen; gooit als het bestand er niet (meer) staat
export async function blobFor(record, mode, { store } = {}) {
    const file = fileFor(record, mode);
    const blob = file ? await readStoredBlob(file.url, await resolveStore(store)) : null;
    if (!blob) {
        const error = new Error(`The file of imported model '${record.label}' is no longer stored in this browser`);
        error.code = 'model-missing';
        throw error;
    }
    return blob;
}

//het model zoals createSessionRuntimeMetadata het verwacht, zonder bestanden (voor de catalogus)
export function runtimeShape(record) {
    return {
        id: record.id,
        source: 'session-upload',
        scientificStatus: 'unproven',
        label: record.label,
        classification: record.classification,
        separateLayer: Boolean(record.separateLayer),
        voteRangeConfirmed: Boolean(record.voteRangeConfirmed),
        files: { slice: null, layer: null },
        descriptors: { slice: descriptorFor(record, 'slice'), layer: descriptorFor(record, 'layer') },
        runtimeMetadata: { slice: null, layer: null },
    };
}

//het model met Blobs en runtimeMetadata, voor sessionTransportPayload
export async function runtimeModel(record, { store } = {}) {
    const cache = await resolveStore(store);
    const model = runtimeShape(record);
    model.files.slice = await blobFor(record, 'slice', { store: cache });
    model.files.layer = record.separateLayer ? await blobFor(record, 'layer', { store: cache }) : model.files.slice;
    updateSessionRuntimeMetadata(model);
    return model;
}
