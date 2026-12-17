// Afstemming tussen tabs van dezelfde browser. De gedeelde opslag (IndexedDB, Cache API, localStorage)
// is de waarheid; dit meldt alleen dát er iets veranderd is, zodat elke tab zijn geheugenstate
// ververst (eventual consistency). Een tab die weer zichtbaar wordt ververst ook, als vangnet.
// Daarnaast Web Locks: de tab die een creatie maakt houdt er een slot op, en een download van één
// bestand loopt in hoogstens één tab tegelijk. Zonder BroadcastChannel of Web Locks (oude browser,
// node) werkt alles gewoon, alleen zonder afstemming.

const CHANNEL = 'hades';

export const TOPICS = {
    creations: 'creations-changed',   //een creatie aangemaakt, bijgewerkt of verwijderd
    models: 'models-changed',         //modeldata opgehaald of verwijderd
    settings: 'settings-changed',     //localStorage veranderd (door een andere tab)
    refresh: 'refresh',               //de tab is weer zichtbaar: alles nakijken
};

const handlers = new Set();
let channel = null;
let listening = false;

function dispatch(message) {
    for (const handler of handlers) {
        try { handler(message); } catch { /* een luisteraar mag de rest niet meenemen */ }
    }
}

function open() {
    if (channel || typeof BroadcastChannel === 'undefined') return channel;
    try {
        channel = new BroadcastChannel(CHANNEL);
        channel.onmessage = (event) => dispatch(event.data || {});
        channel.unref?.();   //node: het kanaal houdt het proces niet in leven
    }
    catch { channel = null; }
    return channel;
}

function listen() {
    if (listening || typeof document === 'undefined') return;
    listening = true;
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') dispatch({ topic: TOPICS.refresh }); });
    window.addEventListener('storage', (event) => { if (!event.key || event.key.startsWith('hades.')) dispatch({ topic: TOPICS.settings }); });
}

//aan de andere tabs melden; de eigen tab hoort het niet (die weet het al)
export function announce(topic, detail = {}) {
    try { open()?.postMessage({ topic, ...detail }); }
    catch { /* kanaal dicht of niet beschikbaar */ }
}

//→ afmeldfunctie
export function onSync(handler) {
    open();
    listen();
    handlers.add(handler);
    return () => handlers.delete(handler);
}

//gaat dit bericht over dit onderwerp? Een refresh gaat over alles
export function concerns(message, topic) {
    return message?.topic === topic || message?.topic === TOPICS.refresh;
}


//--- Web Locks

export const creationLock = (id) => `hades:creation:${id}`;
export const fileLock = (url) => `hades:file:${url}`;

function locks() {
    try { return globalThis.navigator?.locks || null; }
    catch { return null; }
}

//fn uitvoeren terwijl deze tab het slot houdt; wachten kan afgebroken worden met signal
export async function withLock(name, fn, { signal } = {}) {
    const api = locks();
    if (!api) return fn();
    return api.request(name, { signal }, () => fn());
}

//het slot vasthouden tot de teruggegeven functie aangeroepen wordt (eigenaarschap van een creatie)
export function holdLock(name) {
    const api = locks();
    if (!api) return () => {};

    let release = () => {};
    const held = new Promise((resolve) => { release = resolve; });
    api.request(name, () => held).catch(() => {});
    return release;
}

//de namen van alle sloten die nu vastgehouden worden (door welke tab ook), eventueel met voorvoegsel
export async function heldLocks(prefix = '') {
    const api = locks();
    if (!api?.query) return new Set();
    try {
        const { held = [] } = await api.query();
        return new Set(held.map((lock) => lock.name).filter((name) => name.startsWith(prefix)));
    }
    catch { return new Set(); }
}

export async function isHeld(name) {
    return (await heldLocks(name)).has(name);
}
