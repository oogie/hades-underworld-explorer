// Modelbestanden in de persistente opslag van de browser (Cache API, cache 'hades-models'), zodat
// een model één keer gedownload wordt en in latere sessies klaarstaat. De app leest de bytes hier
// uit en reikt ze aan de worker aan (config.inputs); wat er nog niet in staat komt
// van de server en gaat er dan in. Zonder Cache API (oude browser, privémodus) blijven de bytes
// alleen in het geheugen van deze sessie.
//
// Zuiver rekenwerk plus fetch/caches; de toestand voor de UI staat in model_cache_state.js.

import { withLock, fileLock } from '../store/sync.js';
import { unshuffle } from './byte_shuffle.js';

export const LARGE_MODEL_BYTES = 100 * 1024 * 1024;
export const STORE_NAME = 'hades-models';
const SHUFFLED_SUFFIX = '.shuf.gz';   //de herschikte gzip-versie, zie download()

function joinUrl(base, relative) {
    return `${String(base).replace(/\/+$/, '')}/${String(relative).replace(/^\/+/, '')}`;
}

export function manifestEntry(manifest, modelId) {
    return manifest?.models?.find((entry) => entry.id === modelId || entry.demoManifest?.id === modelId) || null;
}

//de bestanden die een creatie met dit model nodig heeft: modelbestand, metadata en (slices) topografie;
//`part` zegt welke van de drie het is. Zelfde paden als tomo_browser/model_resolver.js: file.path onder
//de databasis, dus de worker herkent de url's waaronder we de bytes aanreiken.
export function modelFiles(manifest, modelId, dataBase, mode = null) {
    const inputs = manifestEntry(manifest, modelId)?.runtimeInputs || {};
    const files = new Map();

    for (const [inputMode, input] of Object.entries(inputs)) {
        if (!input || (mode && inputMode !== mode)) continue;   //een model kan een mode op null hebben

        for (const part of ['model', 'metadata', 'topography']) {
            const path = input[part]?.file?.path || input[part]?.url;
            if (!path) continue;
            const url = joinUrl(dataBase, path);
            if (!files.has(url)) files.set(url, { url, path, name: path.split('/').pop(), bytes: input[part].file?.sizeBytes ?? 0, part });
        }
    }

    return [...files.values()];
}

//wat een download van dit model ophaalt: modelbestand(en) en metadata van layer én slice samen (een model
//kan per methode een eigen bestand hebben), zonder de topografie: die is een eigen item, zie topographyFiles
export function ownFiles(manifest, modelId, dataBase) {
    return modelFiles(manifest, modelId, dataBase).filter((file) => file.part !== 'topography');
}

//de topografie (het reliëf boven een slice): één bestand, gedeeld door alle modellen
export function topographyFiles(manifest, dataBase) {
    const files = new Map();
    for (const entry of manifest?.models || []) {
        for (const file of modelFiles(manifest, entry.id, dataBase)) {
            if (file.part === 'topography' && !files.has(file.url)) files.set(file.url, file);
        }
    }
    return [...files.values()];
}

//de compute engine: d3int, P en de temperatuuromzetter als WebAssembly plus de P-data, samen zo'n 7 MB. Eén
//set voor alle modellen; de worker krijgt ze aangereikt onder hun eigen url (config.inputs), net als een model
export function runtimeFiles(artifactBase, defs) {
    return (defs || []).map((def) => ({ url: joinUrl(artifactBase, def.path), path: def.path, name: def.path.split('/').pop(), bytes: def.sizeBytes || 0, packed: def.packedBytes ?? null, part: 'runtime' }));
}

//de eigen bestanden van dit model die geen ander model uit het manifest gebruikt; voor "remove from disk",
//zodat andere modellen compleet blijven
export function exclusiveFiles(manifest, modelId, dataBase) {
    const own = manifestEntry(manifest, modelId);
    const shared = new Set();
    for (const entry of manifest?.models || []) {
        if (entry === own) continue;
        for (const file of ownFiles(manifest, entry.id, dataBase)) shared.add(file.url);
    }
    return ownFiles(manifest, modelId, dataBase).filter((file) => !shared.has(file.url));
}

export function totalBytes(files) {
    return files.reduce((sum, file) => sum + (file.bytes || 0), 0);
}

//wat er over de lijn komt: de gzip-versie als die er is (file.packed), anders het bestand zelf
const packedSize = (file) => file.packed ?? file.bytes ?? 0;

export function packedBytes(files) {
    return files.reduce((sum, file) => sum + packedSize(file), 0);
}

//de grootte over de lijn erbij: `sizes` is {pad onder de databasis: bytes van de gzip-versie} (uit de
//build, config.wasmBackend.dataPacked); de compute engine heeft hem al van runtimeFiles. `shuffled` (paden,
//config.wasmBackend.dataShuffled): daarvan staat er een herschikte gzip-versie, zie download()
export function withPackedSizes(files, sizes, shuffled = null) {
    return files.map((file) => (file.part === 'runtime' ? file : { ...file, packed: sizes?.[file.path] ?? null, shuffled: Boolean(shuffled?.includes(file.path)) }));
}

//terugval zonder Cache API: de bytes van deze sessie
const memory = new Map();

//de opslag van de browser, of null als die er niet is
export async function openStore(cachesImpl = globalThis.caches) {
    try { return cachesImpl ? await cachesImpl.open(STORE_NAME) : null; }
    catch { return null; }
}

//'ready' (alles aanwezig), 'partial' of 'missing'. Alleen de modelbestanden zelf tellen voor 'partial':
//de gedeelde topografie van een ander model maakt dit model nog niet "deels aanwezig".
export async function storedStatus(files, store) {
    let present = 0;
    let ownPresent = 0;

    for (const file of files) {
        if (memory.has(file.url) || (store && await store.match(file.url))) {
            present += 1;
            if (!file.part || file.part === 'model') ownPresent += 1;
        }
    }

    if (files.length && present === files.length) return 'ready';
    return ownPresent === 0 ? 'missing' : 'partial';
}

//hoeveel er van deze bestanden in de opslag staat, als downloadgrootte (de app noemt overal wat er over
//de lijn komt, niet wat het op schijf wordt)
export async function storedBytes(files, store) {
    let bytes = 0;
    for (const file of files) {
        if (memory.has(file.url) || (store && await store.match(file.url))) bytes += packedSize(file);
    }
    return bytes;
}

//een model uit de opslag halen (en uit het geheugen van deze sessie); de volgende keer komt hij weer van de server
export async function removeFiles(files, store) {
    for (const file of files) {
        memory.delete(file.url);
        if (store) await store.delete(file.url);
    }
}

//alle modeldata weg; → true als de opslag er was
export async function clearStore(cachesImpl = globalThis.caches) {
    memory.clear();
    try { return cachesImpl ? await cachesImpl.delete(STORE_NAME) : false; }
    catch { return false; }
}

function throwIfAborted(signal) {
    if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
}

async function hasStored(url, store) {
    return memory.has(url) || Boolean(store && await store.match(url));
}

async function readStored(url, store) {
    if (memory.has(url)) return memory.get(url).slice();
    const response = store ? await store.match(url) : null;
    return response ? new Uint8Array(await response.arrayBuffer()) : null;
}

//--- losse bestanden onder een eigen url (geïmporteerde modellen, data/imported_models.js)

//bewaren in de opslag; → true als het er daarna echt staat, anders (geen Cache API, opslag vol, Safari
//privémodus dat ja zegt en niets bewaart) alleen in het geheugen van deze sessie en false
export async function putStored(url, blobOrBytes, store) {
    const blob = blobOrBytes instanceof Blob ? blobOrBytes : new Blob([blobOrBytes]);
    try {
        if (!store) throw new Error('no persistent storage');
        await store.put(url, new Response(blob, {
            headers: { 'content-type': 'application/octet-stream', 'content-length': String(blob.size) },
        }));
        if (!await store.match(url)) throw new Error('not retained');
        memory.delete(url);
        return true;
    }
    catch {
        memory.set(url, blob);
        return false;
    }
}

//→ Blob (met size, slice en arrayBuffer, zoals de worker eist) uit de opslag of het geheugen, of null
export async function readStoredBlob(url, store) {
    if (memory.has(url)) {
        const kept = memory.get(url);
        return kept instanceof Blob ? kept : new Blob([kept]);
    }
    const response = store ? await store.match(url) : null;
    return response ? response.blob() : null;
}

export async function removeStored(url, store) {
    memory.delete(url);
    if (store) await store.delete(url);
}

//een bestand van de server, met voortgang in ontvangen bytes (over de lijn). Eerst de gzip-versie
//ernaast (<naam>.gz, gemaakt door `npm run models`), hier
//uitgepakt; is die er niet of kan de browser niet uitpakken, dan het bestand zelf. Van een bestand
//met `shuffled` staat er ook een herschikte versie (<naam>.shuf.gz, zie byte_shuffle.js), die
//kleiner is: die eerst. → { bytes, shuffled }: met shuffled moeten de bytes nog teruggezet worden
async function download(file, { fetchImpl, signal, onReceived }) {
    let response = null;
    let variant = null;
    if (typeof DecompressionStream === 'function') {
        for (const suffix of file.shuffled ? [SHUFFLED_SUFFIX, '.gz'] : ['.gz']) {
            try { response = await fetchImpl(`${file.url}${suffix}`, { signal }); }
            catch (error) { if (error?.name === 'AbortError') throw error; response = null; }
            if (response?.ok && response.body?.pipeThrough) { variant = suffix; break; }
        }
    }
    const packed = variant !== null;
    const shuffled = variant === SHUFFLED_SUFFIX;
    if (!packed) response = await fetchImpl(file.url, { signal });
    if (!response.ok) throw new Error(`${file.name} could not be downloaded (${response.status})`);

    if (!response.body?.getReader) return { bytes: new Uint8Array(await response.arrayBuffer()), shuffled };

    //de voortgang telt wat er binnenkomt, vóór het uitpakken
    let received = 0;
    const counting = new TransformStream({ transform(chunk, controller) { received += chunk.byteLength; onReceived?.(received); controller.enqueue(chunk); } });
    const stream = packed ? response.body.pipeThrough(counting).pipeThrough(new DecompressionStream('gzip')) : response.body;
    const reader = stream.getReader();
    const chunks = [];
    let length = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        length += value.byteLength;
        if (!packed) onReceived?.(length);
    }

    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { bytes, shuffled };
}

//een herschikt bestand terugzetten in een eigen worker (unshuffle.worker.js): op de pagina zelf is het
//een hik van 0,1 s (desktop) tot zo'n seconde (telefoon) voor de topografie. De buffer gaat naar de
//worker en komt niet terug: `bytes` is daarna leeg. Zonder Worker (Node, de tests) gewoon hier
export function unshuffleInWorker(bytes, { signal } = {}) {
    if (typeof Worker !== 'function') return Promise.resolve(unshuffle(bytes));

    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./unshuffle.worker.js', import.meta.url));
        const finish = (settle, value) => {
            worker.terminate();
            signal?.removeEventListener('abort', onAbort);
            settle(value);
        };
        const onAbort = () => finish(reject, new DOMException('cancelled', 'AbortError'));

        worker.onmessage = (event) => {
            if (event.data?.buffer) finish(resolve, new Uint8Array(event.data.buffer));
            else finish(reject, new Error(event.data?.error || 'unpacking failed'));
        };
        worker.onerror = (event) => finish(reject, new Error(event.message || 'unpacking failed'));
        signal?.addEventListener('abort', onAbort, { once: true });
        if (signal?.aborted) { onAbort(); return; }
        worker.postMessage({ buffer: bytes.buffer }, [bytes.buffer]);
    });
}

//bewaren voor de volgende keer; lukt dat niet (opslag vol), dan alleen in het geheugen van deze sessie
async function keep(file, bytes, store) {
    try {
        if (!store) throw new Error('no persistent storage');
        await store.put(file.url, new Response(bytes.slice(), {
            headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength) },
        }));
        //Safari in privémodus zegt ja en bewaart niets (iOS 17.5): zonder deze controle
        //komt elke batch opnieuw van de server
        if (!await store.match(file.url)) throw new Error('not retained');
    }
    catch {
        memory.set(file.url, bytes.slice());
    }
}

//→ { url: ArrayBuffer } om aan de worker te geven (de buffers zijn vers, dus overdraagbaar);
//onProgress({done, total, file, part, phase}) in bytes over de lijn (packedBytes), ook voor wat al lokaal stond;
//part is het onderdeel waar het bestand bij hoort ('runtime', 'topography', 'model', 'metadata');
//phase is 'unpacking' zolang een herschikt bestand na de download teruggezet wordt (`unshuffleImpl`).
//`wanted` (Set van url's) beperkt wat er teruggegeven wordt: de rest wordt wel opgehaald en bewaard,
//maar niet uit de opslag gelezen. `skip` (Set van url's): bestanden die de worker al vasthoudt, daar
//gebeurt niets mee
export async function loadFiles(files, { store = null, onProgress, signal, fetchImpl = globalThis.fetch, unshuffleImpl = unshuffleInWorker, wanted = null, skip = null } = {}) {
    const total = packedBytes(files);
    const inputs = {};
    let done = 0;

    for (const file of files) {
        throwIfAborted(signal);
        if (skip?.has(file.url)) {
            done += packedSize(file);
            onProgress?.({ done, total, file: file.name, part: file.part });
            continue;
        }
        const keepBytes = !wanted || wanted.has(file.url);
        let bytes = keepBytes ? await readStored(file.url, store) : (await hasStored(file.url, store) ? new Uint8Array(0) : null);

        if (!bytes) {
            //één tab tegelijk per bestand: wie het slot krijgt kijkt eerst of een andere tab het al bewaard heeft
            bytes = await withLock(fileLock(file.url), async () => {
                const stored = keepBytes ? await readStored(file.url, store) : (await hasStored(file.url, store) ? new Uint8Array(0) : null);
                if (stored) return stored;
                const { bytes: downloaded, shuffled } = await download(file, {
                    fetchImpl, signal,
                    onReceived: (received) => onProgress?.({ done: done + Math.min(received, packedSize(file) || received), total, file: file.name, part: file.part }),
                });
                let fresh = downloaded;
                if (shuffled) {
                    onProgress?.({ done: done + packedSize(file), total, file: file.name, part: file.part, phase: 'unpacking' });
                    fresh = await unshuffleImpl(downloaded, { signal });
                    throwIfAborted(signal);
                    //een afgekapt of verkeerd bestand hoort niet in de opslag te komen
                    if (file.bytes && fresh.byteLength !== file.bytes) throw new Error(`${file.name} could not be unpacked`);
                }
                await keep(file, fresh, store);
                return fresh;
            }, { signal });
        }

        if (keepBytes) inputs[file.url] = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
        done += packedSize(file);
        onProgress?.({ done, total, file: file.name, part: file.part });
    }

    return inputs;
}
