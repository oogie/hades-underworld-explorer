// Technische fouten vertaald naar één zin in gewone taal. De oorspronkelijke tekst blijft als
// `details` beschikbaar, zodat de gebruiker hem kan melden en hij in de foutrapportage terug te vinden is.

const RULES = [
    { test: /AbortError|cancelled|aborted/i, text: 'Cancelled.', details: false },
    { test: /Worker is unavailable/i, text: 'This browser cannot run the compute engine: Web Workers are not available. Try another browser.' },
    { test: /UnsupportedError|This browser has no |does not encode/i, text: 'This browser lacks a feature that is needed for this. Try another browser.' },
    { test: /QuotaExceeded|quota|not enough space|storage.*full/i, text: 'The storage of this browser is full, so the result could not be saved. Delete creations from the history and try again.' },
    //Chrome kan het blob-bestand van IndexedDB niet op schijf zetten ("DataError: Failed to write blobs
    //(IOError)"): schijf (bijna) vol of beschadigde browserdata, geen QuotaExceededError
    { test: /Failed to write blobs|IOError|IO error|No space left/i, text: 'The result could not be saved in the storage of this browser. The disk may be full or the browser data damaged: free up disk space, delete creations from the history, or try another browser.' },
    { test: /IndexedDB|blocked by another tab|transaction aborted|InvalidStateError/i, text: 'The history of this browser could not be opened. Close other HADES tabs, or try another browser.' },
    { test: /fetch failed|Failed to fetch|NetworkError|Load failed|network|status (4|5)\d\d|HTTP (4|5)\d\d/i, text: 'The model data could not be downloaded. Check your internet connection and try again.' },
    { test: /out of memory|Cannot enlarge memory|allocation failed|memory access out of bounds|RangeError|OOM/i, text: 'The browser ran out of memory for this computation. Try a lower quality, fewer images or a smaller model.' },
    { test: /exceeds browser limit|limit is \d+|too many frames/i, text: 'This is more than the compute engine handles in one go. Use fewer images.' },
    { test: /WebAssembly|wasm|failed to start|did not load/i, text: 'The compute engine could not be started in this browser.' },
    { test: /no PostScript|no image|did not produce/i, text: 'The compute engine finished without producing an image. Try slightly different settings.' },
];

//naam en tekst van een fout in één string; een lege DOMException houdt zo toch zijn naam
export function errorText(error) {
    if (!error) return '';
    if (typeof error === 'string') return error.trim();
    const name = error.name && error.name !== 'Error' ? error.name : '';
    const message = String(error.message || '').trim();
    return message.includes(name) || !name ? message || String(error) : `${name}: ${message}`.replace(/: $/, '');
}

//→ { text, details }; details is leeg als de tekst zelf al alles zegt
export function friendlyError(error, fallback = 'Something went wrong while computing.') {
    const raw = errorText(error);
    const rule = RULES.find((r) => r.test.test(raw));

    if (!rule) return { text: fallback, details: raw };
    return { text: rule.text, details: rule.details === false ? '' : raw };
}
