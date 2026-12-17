// Voorkeuren over creaties heen (localStorage) en de werkbladstate per soort (sessionStorage),
// zodat alles blijft staan bij navigeren weg en terug. Beide als JSON, met try/catch: in
// privémodus kan opslag ontbreken en dan werkt de app gewoon zonder.

const PREFIX = 'hades.';

function read(storage, key, fallback) {
    try {
        const raw = storage.getItem(PREFIX + key);
        return raw === null ? fallback : JSON.parse(raw);
    }
    catch { return fallback; }
}

function write(storage, key, value) {
    try { storage.setItem(PREFIX + key, JSON.stringify(value)); }
    catch { /* geen opslag beschikbaar */ }
}

function clear(storage) {
    try {
        const keys = [];
        for (let i = 0; i < storage.length; i += 1) if (storage.key(i).startsWith(PREFIX)) keys.push(storage.key(i));
        for (const key of keys) storage.removeItem(key);
    }
    catch { /* geen opslag beschikbaar */ }
}

export const settings = {
    get: (key, fallback) => read(globalThis.localStorage, key, fallback),
    set: (key, value) => write(globalThis.localStorage, key, value),
    clear: () => clear(globalThis.localStorage),
};

export const session = {
    get: (key, fallback) => read(globalThis.sessionStorage, key, fallback),
    set: (key, value) => write(globalThis.sessionStorage, key, value),
    clear: () => clear(globalThis.sessionStorage),
};
