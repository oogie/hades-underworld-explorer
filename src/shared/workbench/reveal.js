// Het werkblad weer in beeld: een andere creatie kiezen terwijl het podium boven het scherm staat (history,
// "view result") scrollt naar boven, zodat het resultaat zichtbaar wordt.

export function revealWorkbench() {
    if (typeof document === 'undefined') return;   //onder Node (tests) is er geen pagina
    const stage = document.querySelector('.workbench .stage');
    if (!stage || stage.getBoundingClientRect().top >= 0) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
}

//staat het werkblad van deze soort (layer/slice) nu op het scherm? Dan hoeft een "klaar"-melding niet:
//de gebruiker ziet het resultaat al verschijnen
export function workbenchInView(kind) {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden') return false;
    const stage = document.querySelector(`.workbench[data-kind="${kind}"] .stage`);
    if (!stage) return false;
    const rect = stage.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
}
