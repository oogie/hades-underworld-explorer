// Bewaking van de opslagruimte: hoeveel de browser de app geeft en of het krap wordt. De app
// gooit nooit ongevraagd iets weg; de history biedt aan de oudste creaties te verwijderen.

import { storageEstimate } from './db.js';
import { listCreations, removeCreation } from './creations.js';
import { general } from '../helpers/general.js';


export const NEARLY_FULL_RATIO = 0.85;
export const MIN_FREE_BYTES = 200 * 1000 * 1000;
export const OLDEST_BATCH = 10;

//→ { usage, quota, free, ratio, nearlyFull } of null als de browser het niet zegt
export async function storageStatus(estimate = storageEstimate) {
    let result = null;
    try { result = await estimate(); }
    catch { return null; }
    if (!result || !(result.quota > 0)) return null;

    const usage = result.usage || 0;
    const free = Math.max(0, result.quota - usage);
    const ratio = usage / result.quota;

    return { usage, quota: result.quota, free, ratio, nearlyFull: ratio > NEARLY_FULL_RATIO || free < MIN_FREE_BYTES };
}

//"1.2 GB of 4.0 GB used in this browser" (opmaak: helpers/general.js displayFileSize)
export function describeStorage(status) {
    if (!status) return '';
    return `${general.displayFileSize(status.usage)} of ${general.displayFileSize(status.quota)} used in this browser`;
}

//"9.0 GB free space in your browser" (boven de history: alleen wat er nog bij kan)
export function describeFreeStorage(status) {
    if (!status) return '';
    return `${general.displayFileSize(status.free)} free space in your browser`;
}

//de oudste creaties (alle soorten), oudste eerst
export async function oldestCreations(count = OLDEST_BATCH) {
    const all = await listCreations();
    return all.slice(-count).reverse();
}

export async function removeCreations(creations) {
    for (const creation of creations) await removeCreation(creation.id);
    return creations.length;
}
