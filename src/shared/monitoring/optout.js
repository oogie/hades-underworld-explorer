// De keuze op About om niets te delen: geen foutrapporten (Bugsink), geen bezoekersstatistiek
// (Plausible) en geen gebruikstelling (de telserver, niet in deze repo). Staat in localStorage, buiten
// de prefix van store/settings.js: "reset to defaults" op About mag deze keuze niet wissen.
// `plausible_ignore` is de sleutel waar het script van Plausible zelf naar kijkt; die loopt mee,
// zodat ook een al geladen script stopt.
// Zonder opslag (privémodus) geldt de keuze alleen voor deze tab, tot hij herladen wordt.

const KEY = 'hades-sharing-off';
const PLAUSIBLE_KEY = 'plausible_ignore';

let memory = false;             //als localStorage ontbreekt
const listeners = new Set();

export function isOptedOut() {
    try { return globalThis.localStorage.getItem(KEY) === 'true'; }
    catch { return memory; }
}

export function setOptedOut(off) {
    memory = Boolean(off);
    try {
        const storage = globalThis.localStorage;
        if (off) { storage.setItem(KEY, 'true'); storage.setItem(PLAUSIBLE_KEY, 'true'); }
        else { storage.removeItem(KEY); storage.removeItem(PLAUSIBLE_KEY); }
    }
    catch { /* geen opslag beschikbaar */ }
    notify();
}

//fn(off) bij elke wijziging, ook als een andere tab de keuze maakt (storage-event)
export function onOptOutChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}

function notify() {
    const off = isOptedOut();
    for (const fn of listeners) fn(off);
}

globalThis.addEventListener?.('storage', (event) => {
    if (event.key === KEY || event.key === null) notify();
});
