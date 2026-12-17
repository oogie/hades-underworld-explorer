// Een instellingenbestand lezen en keuren: de JSON die "download settings" maakt (downloads.js settingsJson),
// zodat het werkblad hem kan overnemen en meteen maken. Zonder DOM, zodat het onder Node te testen is; de
// dialogen en het navigeren staan in settings_import.js, het overnemen zelf in creation_flow.js importSettings.

export const KINDS = ['layer', 'slice'];

//ruim: een instellingenbestand is enkele kB; wat groter is, is iets anders
const MAX_BYTES = 5 * 1024 * 1024;

const NOT_SETTINGS = 'This is not a HADES settings file. Use a JSON file downloaded with "settings" from a layer or slice.';

//fouten in gewone taal, voor de dialoog
export class SettingsFileError extends Error {}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

//→ { kind, spec } of gooit een SettingsFileError
export function parseSettings(text) {
    let data;
    try { data = JSON.parse(text); }
    catch { throw new SettingsFileError('The file is not valid JSON.'); }

    if (!isObject(data) || data.app !== 'hades' || !KINDS.includes(data.kind) || !isObject(data.spec)) throw new SettingsFileError(NOT_SETTINGS);
    if (!isObject(data.spec.params)) throw new SettingsFileError('The settings file has no parameters.');

    return { kind: data.kind, spec: tidySpec(data.spec) };
}

//wat het werkblad overneemt: de params zoals ze zijn (het werkblad vult ontbrekende aan en keurt ze), de rest
//alleen in de vorm die het werkblad verwacht; anders houdt het werkblad zijn eigen waarde
function tidySpec(spec) {
    const out = { params: { ...spec.params } };

    const values = spec.depth?.values;
    if (Array.isArray(values) && values.length >= 1 && values.length <= 2 && values.every(Number.isFinite)) out.depth = { values: [...values] };

    if (isObject(spec.geometry)) out.geometry = spec.geometry;

    const view = spec.mapView;
    if (isObject(view) && Array.isArray(view.center) && view.center.length === 2 && view.center.every(Number.isFinite) && Number.isFinite(view.zoom)) {
        out.mapView = { center: [...view.center], zoom: view.zoom };
    }

    return out;
}

//een File (gesleept of gekozen): naam en grootte eerst, dan de inhoud. count: hoeveel er tegelijk kwamen
export async function readSettingsFile(file, count = 1) {
    if (count > 1) throw new SettingsFileError('Drop one settings file at a time.');
    if (!file) throw new SettingsFileError('No file was received.');

    const name = String(file.name || '');
    const json = /\.json$/i.test(name) || file.type === 'application/json';
    if (!json) throw new SettingsFileError(`"${name}" is not a settings file. ${NOT_SETTINGS}`);
    if (file.size > MAX_BYTES) throw new SettingsFileError(`"${name}" is too large to be a settings file.`);

    return parseSettings(await file.text());
}
