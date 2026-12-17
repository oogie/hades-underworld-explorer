// Foutrapportage naar Bugsink (Sentry-compatibel) via @sentry/browser: onafgevangen fouten en
// afgewezen promises gaan automatisch, mislukte creaties via reportError(). Alleen in de
// productiebuild, zonder persoonsgegevens; de DSN staat in config.monitoring. Heeft de gebruiker op
// About het delen uitgezet (optout.js), dan gaat er niets: geen fouten en ook geen sessieberichten.

import * as Sentry from '@sentry/browser';
import { errorText } from '../helpers/friendly_error.js';
import { isOptedOut } from './optout.js';


let active = false;
let config = null;

//de situatie van de gebruiker, geen fout van ons: de app meldt het hem zelf. Een volle browseropslag, en
//geen verbinding met de server (Safari "Load failed", Chrome "Failed to fetch", Firefox); een 404/500 komt wél door
const STORAGE_FULL = /QuotaExceeded|quota/i;
const NO_CONNECTION = /Load failed|Failed to fetch|NetworkError when attempting/i;
//code van een browserextensie in de pagina: WebKit ("Invalid call to runtime.sendMessage(). Tab not found.",
//DuckDuckGo op iOS) en Chrome; die promises hebben geen frame uit onze bundel
const EXTENSION = /extension:\/\/|Invalid call to \w+\.\w+\(\)|runtime\.sendMessage|Extension context invalidated|Receiving end does not exist/;

//wat nooit naar Bugsink gaat (ook niet via reportError); een geblokkeerde tegel hoort er ook bij
export const IGNORED = [/ResizeObserver loop/, /Loading chunk .* failed/, EXTENSION, STORAGE_FULL, NO_CONNECTION];
export const isIgnored = (error) => IGNORED.some((pattern) => pattern.test(errorText(error)));

//ook aan te roepen als de keuze op About verandert: uitzetten legt een gestarte client stil
//(`enabled` in de opties: de client verstuurt dan niets meer), aanzetten start hem of zet hem weer aan
export function initErrorReporting(appConfig = config) {
    config = appConfig;
    const { enabled, dsn } = config?.monitoring || {};
    if (!enabled || !dsn) return;

    const off = isOptedOut();
    if (active || off) {
        const client = Sentry.getClient();
        if (client) client.getOptions().enabled = !off;
        return;
    }

    Sentry.init({
        dsn,
        release: `hades@${config.version}`,
        environment: 'production',
        sendDefaultPii: false,
        tracesSampleRate: 0,
        ignoreErrors: IGNORED,
        beforeSend(event) {
            //geen URL's met querystrings van de gebruiker en geen IP (Bugsink vult die anders zelf aan)
            if (event.request?.url) event.request.url = event.request.url.split('?')[0];
            if (event.user) delete event.user;
            return event;
        },
    });

    active = true;
}

//error: Error; context: kleine platte extra's (soort creatie, aantal jobs); nooit spec of data
export function reportError(error, context = {}) {
    if (!active || isOptedOut() || isIgnored(error)) return;
    Sentry.captureException(error instanceof Error ? error : new Error(String(error)), { extra: context });
}
