//Bezoekersstatistiek met Plausible (zonder cookies) en de gebruikstelling naar de eigen telserver.
//Beide alleen in de productiebuild en niet als de gebruiker op About het delen heeft uitgezet
//(optout.js).
//
//Plausible: het script wordt hier geladen en niet als tag in index.html, zodat er na een opt-out
//ook geen verzoek naar plausible.io gaat. De wachtrij hieronder is het inline deel van de snippet
//die Plausible voorschrijft (de CSP staat geen inline scripts toe); het script handelt hem bij het
//laden af. Paginawissels van de router (pushState) telt het script zelf.
//
//Gebruikstelling: één melding per geslaagde creatie naar de telserver (zelfde origin, /api; niet in deze repo):
//soort, aantal plaatjes, model en modus. Nooit de instellingen, coördinaten of het resultaat, en van
//een geïmporteerd model alleen dát het geïmporteerd is.
import { isOptedOut } from './optout.js';

let config = null;
let scriptLoaded = false;

//ook aan te roepen als de gebruiker het delen weer aanzet: het script laadt hoogstens één keer
export function initAnalytics(appConfig = config) {
    config = appConfig;
    if (!config?.monitoring.enabled || isOptedOut() || scriptLoaded) return;

    const plausible = window.plausible = window.plausible || function () { (plausible.q = plausible.q || []).push(arguments); };
    plausible.init = plausible.init || function (i) { plausible.o = i || {}; };
    plausible.init();

    if (!config.analytics.script) return;
    const script = document.createElement('script');
    script.async = true;
    script.src = config.analytics.script;
    document.head.appendChild(script);
    scriptLoaded = true;
}

//wat er over een creatie gemeld wordt; de vorm moet gelijk lopen met parseEvent in de telserver
export function creationEvent(creation, { imported = false } = {}) {
    const params = creation?.spec?.params || {};
    return {
        kind: creation.kind,
        frames: creation.video?.frames || creation.frames?.length || 0,
        model: imported ? 'imported' : String(params.model ?? ''),
        //layers: view mode (windowed/global); slices: slicing mode (simple/line/curve)
        mode: String((creation.kind === 'layer' ? params.mode : params.pathType) ?? ''),
    };
}

//een geslaagde creatie melden: versturen en vergeten. Niemand wacht op het antwoord; mislukt de
//melding (offline, server weg, foutcode), dan merkt de gebruiker er niets van en gaat er geen foutrapport uit
export function trackCreation(creation, options) {
    if (!config?.monitoring.enabled || isOptedOut() || creation?.status !== 'done') return;
    try {
        //keepalive: de melding gaat ook nog weg als de gebruiker net de pagina verlaat
        fetch(config.analytics.creationUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(creationEvent(creation, options)),
            keepalive: true,
            credentials: 'omit',
        }).catch(() => {});
    }
    catch { /* geen fetch: dan geen telling */ }
}
