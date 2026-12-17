// De state buiten de UI (catalogus, modelopslag) kent Mithril niet: ze meldt hier dat er iets veranderd
// is, en de app hangt daar bij het opstarten m.redraw aan (app_hades/index.js). Onder Node luistert niemand.

const listeners = new Set();

export function changed() {
    for (const listener of listeners) listener();
}

//→ afmeldfunctie
export function onChanged(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
