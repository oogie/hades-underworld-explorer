// Een instellingenbestand (gesleept op de pagina, of gekozen met de knop onder de parameters) in zijn
// werkblad zetten en meteen laten maken. Hoort het bij het andere werkblad, dan eerst daarheen. Wat niet
// kan (geen instellingenbestand, model onbekend of nog niet gedownload, creatie loopt, velden fout) komt
// in een dialoog. Elk werkblad meldt zijn importeur bij het laden (registerImporter, zie _layers.js en
// _slices.js); de pagina's staan allebei in de bundel, dus beide staan er altijd.

import { m, config } from '../stdimports.js';

import { alertDialog } from '../components/confirm_dialog.js';
import { readSettingsFile, SettingsFileError } from './settings_file.js';
import { reportError } from '../monitoring/errors.js';


const importers = new Map();   //kind → flow.importSettings(spec)
const PAGES = { layer: 'layers', slice: 'slices' };

const TITLES = { model: 'Model not available', download: 'Model not downloaded yet', busy: 'Creation still running', invalid: 'Check the settings' };

export function registerImporter(kind, importSettings) {
    importers.set(kind, importSettings);
}

//→ true als er een creatie gestart is. count: hoeveel bestanden er tegelijk kwamen (één is genoeg)
export async function importSettingsFile(file, count = 1) {
    let parsed;
    try {
        parsed = await readSettingsFile(file, count);
    }
    catch (error) {
        if (!(error instanceof SettingsFileError)) reportError(error, { phase: 'settings import' });
        await alertDialog({ title: 'Cannot load settings', message: error instanceof SettingsFileError ? error.message : 'The file could not be read.' });
        return false;
    }

    const { kind, spec } = parsed;
    const run = importers.get(kind);
    if (!run) return false;

    //naar het werkblad van deze soort als we er nog niet zijn; de route zelf scrolt naar boven (index.js)
    const target = `${config.basePath}/${PAGES[kind]}`;
    const current = (m.route.get() || '').replace(/\/+$/, '');
    if (current !== target) {
        m.route.set(target);
        await new Promise((resolve) => setTimeout(resolve, 0));
    }

    const result = await run(spec);
    if (result.status === 'created') return true;
    await alertDialog({ title: TITLES[result.status] || 'Cannot create', message: result.message });
    return false;
}
