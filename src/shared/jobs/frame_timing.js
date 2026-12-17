// Verwachte duur per fase van een frame en per conversie, uit eerdere creaties met dezelfde
// instellingen (localStorage): zo loopt de voortgangsbalk vanaf de tweede creatie op de maat van deze
// browser en dit model. creation_progress.js gebruikt de tabel en levert na afloop wat gemeten is.

import { settings } from '../store/settings.js';


const KEY = 'frameTiming';

//→ { expect: {fase: ms} | null, remember(learned) }
export function frameTiming(kind, params = {}) {
    const key = [kind, params.model, params.product, params.quality].join('|');

    return {
        expect: settings.get(KEY, {})[key] || null,

        remember(learned) {
            if (!learned || !Object.keys(learned).length) return;
            const table = settings.get(KEY, {});
            //gemiddeld met de vorige meting, zodat één trage keer niet alles verschuift
            const previous = table[key] || {};
            table[key] = Object.fromEntries(Object.entries(learned).map(([phase, ms]) => [phase, Math.round(previous[phase] ? (previous[phase] + ms) / 2 : ms)]));
            settings.set(KEY, table);
        },
    };
}
