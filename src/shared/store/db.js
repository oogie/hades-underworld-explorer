// Dun laagje over IndexedDB met promises, met een geheugenvariant voor tests en voor browsers
// zonder IndexedDB. Eén database `hades` met drie stores:
//
//   creations   { id, kind, created, ... }   index op kind en created
//   blobs       { id, type, bytes }          PostScript, thumbnails en films als ArrayBuffer, apart om
//                                            creaties licht te houden (blobs.js)
//   imported_models  { id, label, ... }      beschrijving van een geïmporteerd model; de bytes staan in de
//                                            Cache API (data/imported_models.js)
//
// De rest van de app praat via creations.js en blobs.js, niet rechtstreeks met deze module.

const DB_NAME = 'hades';
//versie 2: blobs als ArrayBuffer in plaats van Blob; data van versie 1 gaat weg
//versie 3: store imported_models erbij; bestaande data blijft
const DB_VERSION = 3;

export const STORES = {
    creations: { keyPath: 'id', indexes: ['kind', 'created'] },
    blobs: { keyPath: 'id', indexes: [] },
    imported_models: { keyPath: 'id', indexes: [] },
};


function request(req) {
    return new Promise((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

//Een andere tab (nieuwere versie van de app) wil de database upgraden: wij sluiten onze verbinding,
//anders blokkeren we hem, en werken daarna niet meer tot de pagina herladen is. De UI toont dat via
//onOutdated (reload_notice.js).
let outdated = false;
const outdatedHandlers = new Set();

export function isOutdated() {
    return outdated;
}

export function onOutdated(handler) {
    outdatedHandlers.add(handler);
    return () => outdatedHandlers.delete(handler);
}

function markOutdated() {
    outdated = true;
    for (const handler of outdatedHandlers) handler();
}

export function indexedDbAdapter(factory = globalThis.indexedDB) {
    let dbPromise = null;

    function open() {
        if (dbPromise) return dbPromise;
        if (outdated) return Promise.reject(new Error('This tab uses an older version of HADES; reload the page'));

        const promise = new Promise((resolve, reject) => {
            const req = factory.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = (event) => {
                const db = req.result;
                if (event.oldVersion && event.oldVersion < 2) {
                    for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
                }
                for (const [name, def] of Object.entries(STORES)) {
                    if (db.objectStoreNames.contains(name)) continue;
                    const store = db.createObjectStore(name, { keyPath: def.keyPath });
                    for (const index of def.indexes) store.createIndex(index, index);
                }
            };
            req.onsuccess = () => {
                const db = req.result;
                db.onversionchange = () => { db.close(); dbPromise = null; markOutdated(); };
                //WebKit (iOS) sluit de verbinding zelf bij achtergrond of geheugendruk: de volgende aanroep opent opnieuw
                db.onclose = () => { if (dbPromise === promise) dbPromise = null; };
                resolve(db);
            };
            req.onerror = () => reject(req.error);
            //geblokkeerd door een oude tab die zijn verbinding nog sluit (onversionchange): dan wachten we gewoon
            req.onblocked = () => {};
        });

        dbPromise = promise;
        return promise;
    }

    async function tx(store, mode, run, retry = true) {
        const db = await open();
        let transaction;
        try {
            transaction = db.transaction(store, mode);
        } catch (error) {
            //"The database connection is closing": gesloten zonder close-event (iOS); eenmaal opnieuw openen
            if (retry && error?.name === 'InvalidStateError') { dbPromise = null; return tx(store, mode, run, false); }
            throw error;
        }
        const result = await run(transaction.objectStore(store));
        await new Promise((resolve, reject) => {
            transaction.oncomplete = resolve;
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error || new Error('transaction aborted'));
        });
        return result;
    }

    return {
        get: (store, id) => tx(store, 'readonly', (s) => request(s.get(id))),
        put: (store, doc) => tx(store, 'readwrite', (s) => request(s.put(doc))).then(() => doc),
        remove: (store, id) => tx(store, 'readwrite', (s) => request(s.delete(id))),
        //alle ids in één transactie: duizenden losse transacties (een film van 1000 frames) duren seconden
        removeMany: (store, ids) => tx(store, 'readwrite', (s) => { for (const id of ids) s.delete(id); }),
        all: (store) => tx(store, 'readonly', (s) => request(s.getAll())),
        clear: (store) => tx(store, 'readwrite', (s) => request(s.clear())),
    };
}

//Zelfde interface, alles in geheugen. Voor tests en als terugvaloptie.
export function memoryAdapter() {
    const data = Object.fromEntries(Object.keys(STORES).map((name) => [name, new Map()]));
    const clone = (doc) => (doc === undefined ? undefined : structuredClone(doc));

    return {
        get: async (store, id) => clone(data[store].get(id)),
        put: async (store, doc) => { data[store].set(doc[STORES[store].keyPath], clone(doc)); return doc; },
        remove: async (store, id) => { data[store].delete(id); },
        removeMany: async (store, ids) => { for (const id of ids) data[store].delete(id); },
        all: async (store) => [...data[store].values()].map(clone),
        clear: async (store) => { data[store].clear(); },
    };
}

export function supportsIndexedDb() {
    try { return typeof indexedDB !== 'undefined' && indexedDB !== null; }
    catch { return false; }
}

//De adapter die de app gebruikt; tests wisselen hem met setAdapter.
let adapter = null;

export function db() {
    if (!adapter) adapter = supportsIndexedDb() ? indexedDbAdapter() : memoryAdapter();
    return adapter;
}

export function setAdapter(next) {
    adapter = next;
}

//Hoeveel ruimte de browser ons geeft; null als de browser het niet zegt.
export async function storageEstimate() {
    if (!globalThis.navigator?.storage?.estimate) return null;
    const { usage, quota } = await navigator.storage.estimate();
    return { usage, quota };
}
