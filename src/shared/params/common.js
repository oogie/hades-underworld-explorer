// Declaratieve parameterdefinities voor de werkbladen. Eén definitie is:
//
//   { key, label, type: 'select' | 'choice' | 'number' | 'boolean' | 'range' | 'coordinates' | 'depth' | 'model',
//     options: [{value, label, icon}] | source: 'models' | 'products',   (select, choice; choice: knopjes naast elkaar,
//                                  icon: naam uit components/icons.js ICONS, optional). Een choice mag ook een
//                                  functie options(values) hebben: de knopjes hangen van andere waarden af
//     normalize(values): values,  (optional) zet de waarde recht als andere waarden veranderd zijn (bijv. een
//                                  choice waarvan de opties wisselden); workbench_state.update() roept het aan
//     onOther(values, options): patch,  (choice, optional) wat er in de params komt zodra "other" gekozen wordt,
//                                bijv. de grenzen die bij de vorige keuze hoorden; options zijn de paneelopties (catalogus)
//     other: def,                (choice) veld dat onder de knopjes verschijnt als de laatste optie gekozen is;
//                                een gewone definitie met eigen key en default (components/input_choice.js).
//                                Met dezelfde key als de choice zijn de knopjes presets van die ene parameter
//                                en is het veld de vrije invoer; otherKey (verplicht) is dan een verborgen
//                                boolean die onthoudt dat "other" gekozen is, ook als de waarde een preset is
//     default, min, max, step,                                     (number)
//     fields: [numberdefinities]                                   (row: getalvelden met eigen key naast elkaar op
//                                                                   één rij; de rij zelf heeft geen waarde)
//     fields: [{key, label}], unit(values), step | step(values),   (range: één rij getalvelden, waarde {key: number};
//     bounds(values, context): {min, max, message} | null, integer(values)   validatie eist max > min, binnen bounds (message of de modeltekst), en bij
//                                                                   integer gehele getallen; context: {products} uit
//                                                                   de catalogus, zie workbench_state.js)
//     fields(values), read(bound, values), write(fields, bound, values), derived(bound, values)
//                                (coordinates: leest en schrijft spec.geometry; depth: spec.depth.values;
//                                 beide gerenderd door workbench/bound_fields.js)
//                                (model: de gedownloade modellen als knopjes, met "download other…"; workbench/model_choice.js)
//     advanced: true,            staat ingeklapt onder "Advanced parameters" (coordinates staat altijd onder
//                                "Manual coordinate input", ook inklapbaar)
//     parent: 'key',             hoort onder dat veld: ingesprongen achter een rode lijn, en als de groep
//                                verschijnt vliegen de velden gestaffeld in (workbench/parameter_panel.js)
//     showIf(values): bool,      alleen tonen als andere waarden dat vragen
//     lockKey: 'key',            (number, choice) slotknop naast het veld; typen of kiezen zet values[lockKey] op
//                                true, ontgrendelen zet bij een preset-choice ook otherKey uit
//     help }
//
// Wat de backend niet kent staat hier niet in.

import { DEPTH_RANGE } from '../depth_range.js';
import { MAP_PROJECTIONS, MAP_CENTRES, MAP_POLES, centrable } from '../geo/projections.js';
import { PALETTES } from '../postscript/palette.js';


export function defaultsOf(defs) {
    return Object.fromEntries(withOthers(defs).filter((def) => !isBound(def)).map((def) => [def.key, def.default]));
}

//de definities plus de "other"-velden van choice-definities, die alleen tellen als die optie gekozen is,
//en de verborgen vlag van een preset-choice
function withOthers(defs) {
    return defs.flatMap((def) => {
        if (def.type === 'row') return def.fields.map((field) => ({ ...field, showIf: (v) => isVisible(def, v) && isVisible(field, v) }));
        if (!def.other) return [def];
        const other = { ...def.other, showIf: (v) => isVisible(def, v) && isOtherChosen(def, v) };
        return isPresetChoice(def)
            ? [def, other, { key: def.otherKey, label: `${def.label} (other)`, type: 'boolean', default: false, showIf: () => false }]
            : [def, other];
    });
}

//de knopjes zijn presets van dezelfde parameter als het other-veld
export function isPresetChoice(def) {
    return Boolean(def.other) && def.other.key === def.key;
}

//de opties van een select of choice, ook als ze van andere waarden afhangen
export function optionsOf(def, values) {
    return (typeof def.options === 'function' ? def.options(values) : def.options) || [];
}

//is "other" (de laatste optie) gekozen? Bij een preset-choice: de vlag staat, of de waarde is geen preset
export function isOtherChosen(def, values) {
    const options = optionsOf(def, values);
    const last = options[options.length - 1];
    if (!last) return false;
    if (!isPresetChoice(def)) return values[def.key] === last.value;
    return Boolean(values[def.otherKey]) || !options.slice(0, -1).some((o) => o.value === values[def.key]);
}

//het label waaronder een fout in het paneel staat: een other-veld en de vlag van een preset-choice staan onder
//het label van hun choice
export function labelOf(defs, key) {
    const def = defs.find((d) => d.key === key || d.other?.key === key || d.otherKey === key || (d.type === 'row' && d.fields.some((f) => f.key === key)));
    return def ? def.label : key;
}

//gebonden velden hebben geen eigen waarde in params
export function isBound(def) {
    return def.type === 'coordinates' || def.type === 'depth';
}

//dieptes van de dieptebalk als invulvelden: één diepte, of van/tot als seriesIf(values) waar is
export function depthDef({ label = 'Depth (km)', seriesIf = () => true, advanced = false } = {}) {
    const field = (key, name) => ({ key, label: name, step: 1, min: DEPTH_RANGE.min, max: DEPTH_RANGE.max, decimals: 0 });
    const clamp = (km) => Math.round(Math.min(DEPTH_RANGE.max, Math.max(DEPTH_RANGE.min, km)));

    return {
        key: 'depth', label, type: 'depth', advanced,
        fields: (values) => (seriesIf(values) ? [field('from', 'from'), field('to', 'to')] : [field('depth', 'depth')]),
        read: (values) => (values.length > 1 ? { from: values[0], to: values[1] } : { depth: values[0] }),
        write: (fields, values) => {
            if (values.length > 1) {
                const pair = [fields.from ?? values[0], fields.to ?? values[1]].map(clamp);
                return pair.sort((a, b) => a - b);
            }
            return [clamp(fields.depth ?? values[0])];
        },
    };
}

export function isVisible(def, values) {
    return def.showIf ? Boolean(def.showIf(values)) : true;
}

//velden die een keuze verlangen mogen niet leeg zijn; getallen binnen hun grenzen. context: wat buiten de params
//nodig is om te keuren (de productlijst van de catalogus, voor het stembereik van een votemap)
export function validate(defs, values, context = {}) {
    const errors = {};

    for (const def of withOthers(defs)) {
        if (!isVisible(def, values)) continue;
        const value = values[def.key];

        if (def.type === 'number') {
            if (typeof value !== 'number' || !Number.isFinite(value)) errors[def.key] = 'Enter a number';
            else if (def.min !== undefined && value < def.min) errors[def.key] = `At least ${def.min}`;
            else if (def.max !== undefined && value > def.max) errors[def.key] = `At most ${def.max}`;
        }
        else if ((def.type === 'select' || def.type === 'choice' || def.type === 'model') && (value === null || value === undefined || value === '')) {
            errors[def.key] = 'Choose an option';
        }
        else if (def.type === 'range') {
            const parts = def.fields.map((field) => value?.[field.key]);
            const bounds = def.bounds ? def.bounds(values, context) : null;
            const integer = def.integer ? def.integer(values) : false;
            if (!parts.every((part) => typeof part === 'number' && Number.isFinite(part))) errors[def.key] = 'Enter both numbers';
            else if (!(parts[1] > parts[0])) errors[def.key] = 'The maximum must be greater than the minimum';
            else if (integer && !parts.every(Number.isInteger)) errors[def.key] = 'Enter whole numbers';
            else if (bounds && (parts[0] < bounds.min || parts[1] > bounds.max)) errors[def.key] = bounds.message || `This model covers ${bounds.min} to ${bounds.max}`;
        }
    }

    return errors;
}

//de kleurschaal: presets per eenheid van het product (de product-id's zijn contract, zie jobs/plot.js productOf), of
//eigen grenzen onder "other". Layers kennen auto; slices niet (contract), behalve votemaps, waar "all votes" het
//bereik van het model is. Wisselt het product van eenheid, dan zet normalize de keuze en de grenzen terug
export function unitOf(product) {
    const id = String(product ?? '');
    if (id === 'Ptemp' || id === 'Stemp') return 'K';
    if (id === 'votemap') return 'votes';
    return '%';
}

export function colorScaleOptions(mode, unit) {
    const other = { value: 'other', label: 'other' };
    if (unit === 'votes') return [{ value: 'auto', label: 'all votes' }, other];
    if (unit === 'K') return [{ value: 150, label: '±150K' }, { value: 250, label: '±250K', default: true }, other];
    return [
        ...(mode === 'layer' ? [{ value: 'auto', label: 'auto' }] : []),
        { value: 1.5, label: '±1.5%', default: true }, { value: 3, label: '±3%' }, other,
    ];
}

function voteRangeOf(values, { products = [] } = {}) {
    return products.find((p) => p.value === values.product)?.voteRange || null;
}

export function colorScaleDef(mode) {
    const options = (v) => colorScaleOptions(mode, unitOf(v.product));
    return {
        key: 'colorScale', label: 'Colour scale', type: 'choice', default: 1.5, options, parent: 'product',
        other: { key: 'clim', label: 'Colour limits', type: 'range', default: { min: -1.5, max: 1.5 },
            fields: [{ key: 'min', label: 'min' }, { key: 'max', label: 'max' }], unit: (v) => unitOf(v.product),
            step: (v) => (unitOf(v.product) === 'votes' ? 1 : 0.1),
            //votemaps: gehele stemmen binnen het bereik van het model (de catalogus geeft het mee op het product)
            integer: (v) => unitOf(v.product) === 'votes',
            bounds: (v, context) => (unitOf(v.product) === 'votes' ? voteRangeOf(v, context) : null) },
        //"other" begint met de grenzen van de vorige keuze: ±n van een preset, het stembereik van het model bij
        //"all votes", en bij auto de aanbevolen ±1.5%
        onOther: (v, panelOptions = {}) => {
            if (typeof v.colorScale === 'number') return { clim: { min: -v.colorScale, max: v.colorScale } };
            if (unitOf(v.product) === 'votes') { const range = voteRangeOf(v, panelOptions); return range ? { clim: { ...range } } : {}; }
            return { clim: { min: -1.5, max: 1.5 } };
        },
        normalize: (v) => {
            const list = options(v);
            if (list.some((o) => o.value === v.colorScale)) return v;
            const preset = list.find((o) => o.default) || list[0];
            const n = typeof preset.value === 'number' ? preset.value : list.map((o) => o.value).find((x) => typeof x === 'number');
            return { ...v, colorScale: preset.value, ...(n ? { clim: { min: -n, max: n } } : {}) };
        },
    };
}

//welke elementen in het plaatje staan: layers hebben een legenda-keuze, slices één keuze voor kaart én
//legenda (imageElements: 'map+legend' | 'map' | 'legend' | 'none')
export function hasLegend(mode, v) {
    return mode === 'slice' ? v.imageElements === 'map+legend' || v.imageElements === 'legend' : v.legend !== 'none';
}

export function hasMap(v) {
    return v.imageElements === 'map+legend' || v.imageElements === 'map';
}

//gedeeld door layers en slices: legenda-afmetingen uit plot.legendOptions (de aan/uit-keuze staat bij layers
//hier, bij slices in imageElements)
export function legendDefs(mode) {
    const shown = (v) => hasLegend(mode, v);
    return [
        ...(mode === 'layer' ? [
            { key: 'legend', label: 'Extra image elements', type: 'choice', default: 'normal',
                options: [{ value: 'normal', label: 'legend', icon: 'layerLegend' }, { value: 'none', label: 'none', icon: 'layerNoLegend' }] },
        ] : []),
        //de maten op één rij; de lengte alleen bij slices (bij layers bepaalt P hem)
        { key: 'legendSizes', label: 'Legend sizes (cm)', type: 'row', advanced: true, showIf: shown, fields: [
            ...(mode === 'slice' ? [{ key: 'legendLength', label: 'length', type: 'number', default: 5, min: 1, max: 20, step: 0.5 }] : []),
            { key: 'legendHeight', label: 'height', type: 'number', default: 0.6, min: 0.1, max: 5, step: 0.1 },
            { key: 'legendSeparation', label: 'spacing', type: 'number', default: 0.3, min: 0, max: 5, step: 0.1 },
            { key: 'legendLabelSize', label: 'label', type: 'number', default: 0.25, min: 0.1, max: 1, step: 0.05 },
        ] },
    ];
}

export function mapGridDefs() {
    return [
        { key: 'mapGrid', label: 'Map grid', type: 'choice', default: 'none', advanced: true,
            options: [{ value: 'none', label: 'none' }, { value: 'crosses', label: 'crosses' }, { value: 'lines', label: 'lines' }] },
        //de overige velden hangen onder Map grid (parent) en verschijnen bij crosses of lines
        { key: 'mapGridSteps', label: 'Grid spacing (°)', type: 'row', advanced: true, parent: 'mapGrid', showIf: (v) => v.mapGrid !== 'none', fields: [
            { key: 'mapGridStep', label: 'major', type: 'number', default: 4, min: 0.5, max: 90, step: 0.5 },
            { key: 'mapGridMinorStep', label: 'minor', type: 'number', default: 2, min: 0.1, max: 90, step: 0.1 },
        ] },
        //booleans als knopjes; de waarde blijft true/false (true: het raster volgt de gedraaide coördinaten van de plot)
        { key: 'mapGridRotated', label: 'Grid alignment', type: 'choice', default: false, advanced: true, parent: 'mapGrid',
            options: [{ value: true, label: 'image aligned' }, { value: false, label: 'globally aligned' }], showIf: (v) => v.mapGrid !== 'none' },
        { key: 'mapGridLabels', label: 'Grid labels', type: 'choice', default: false, advanced: true, parent: 'mapGrid',
            options: [{ value: true, label: 'grid labels' }, { value: false, label: 'no labels' }], showIf: (v) => v.mapGrid !== 'none' },
        { key: 'mapGridLabelSize', label: 'Grid label size (cm)', type: 'number', default: 0.2, min: 0.05, max: 1, step: 0.05, advanced: true, parent: 'mapGrid',
            showIf: (v) => v.mapGrid !== 'none' && v.mapGridLabels },
    ];
}

//de projectie van de werkbladkaart en, bij de wereldkaarten (geo/projections.js centrable), de middenmeridiaan (workbench/
//map_projections.js): geen backend-parameters, en geen deel van "dezelfde instellingen"
//(workbench_state.js specKey), want de plot verandert er niet van
export const mapDefs = [
    { key: 'mapProjection', label: 'Input map projection', type: 'choice', default: 'mercator', advanced: true, options: MAP_PROJECTIONS },
    { key: 'mapCentre', label: 'Map centre', type: 'choice', default: 0, advanced: true, parent: 'mapProjection', options: MAP_CENTRES,
        showIf: (v) => centrable(v.mapProjection) },
    { key: 'mapPole', label: 'Pole', type: 'choice', default: 90, advanced: true, parent: 'mapProjection', options: MAP_POLES,
        showIf: (v) => v.mapProjection === 'polar' },
];

//de kleuren van de data in het plaatje: geen backend-parameter, de PostScript van P krijgt ze achteraf
//(postscript/palette.js)
//Een vote map houdt zijn eigen bruin-groen-blauwe kleuren (geen divergerende schaal), dus daar
//blijft alleen classic over, en normalize zet een gekozen vik/roma terug naar classic
export const paletteDef = {
    key: 'palette', label: 'Colour palette', type: 'choice', default: 'classic', advanced: true,
    options: (v) => (unitOf(v.product) === 'votes' ? [{ value: 'classic', label: 'classic (brown-blue)' }] : PALETTES),
    help: 'The colours of the velocity or temperature data and their legend. **classic** is the red-white-blue scale of the Atlas of the Underworld; **vik** and **roma** are the perceptually uniform, colour-vision-friendly scales of Fabio Crameri. Vote maps keep their own colours.',
    normalize: (v) => (unitOf(v.product) === 'votes' && v.palette !== 'classic' ? { ...v, palette: 'classic' } : v),
};

//image quality is geen backend-parameter maar een converteroptie: één PostScript, meerdere dpi.
//Presets of een eigen dpi; qualityOther onthoudt dat "other" openstaat
export const qualityDef = {
    key: 'quality', label: 'Image quality', type: 'choice', default: 150, otherKey: 'qualityOther',
    options: [
        { value: 72, label: '72dpi' },
        { value: 150, label: '150dpi' },
        { value: 300, label: '300dpi' },
        { value: 'other', label: 'other' },
    ],
    other: { key: 'quality', label: 'Image quality (dpi)', type: 'number', default: 150, min: 36, step: 1 },
};

//de beeldsnelheid zelf: de presets zijn de waarden van defaultFps, of een eigen getal onder "other" (fpsOther
//onthoudt dat "other" openstaat); het downloadmenu gebruikt hetzelfde veld (zonder slot) voor een nieuwe mp4
export const fpsDef = {
    key: 'fps', label: 'Video speed (frames per second)', type: 'choice', default: 2, otherKey: 'fpsOther',
    options: [
        { value: 2, label: '2fps' },
        { value: 5, label: '5fps' },
        { value: 10, label: '10fps' },
        { value: 30, label: '30fps' },
        { value: 'other', label: 'other' },
    ],
    other: { key: 'fps', label: 'Video speed (frames per second)', type: 'number', default: 2, min: 1, max: 30, step: 1 },
};

//een reeks frames wordt standaard een film; de beeldsnelheid volgt het aantal frames (defaultFps)
//tot de gebruiker hem zelf zet, dan gaat het slot dicht (fpsLocked, geen eigen veld)
//what: wat de frames zijn in de uitleg ('layers' of 'profiles')
export function videoDefs(seriesIf, what) {
    return [
        { key: 'output', label: 'Output', type: 'choice', default: 'video', advanced: true, showIf: seriesIf,
            options: [{ value: 'video', label: 'video (mp4)' }, { value: 'images', label: 'separate images' }] },
        { ...fpsDef, advanced: true, parent: 'output', lockKey: 'fpsLocked', showIf: (v) => seriesIf(v) && v.output === 'video',
            help: `Follows the number of ${what} until you set it yourself` },
        { key: 'fpsLocked', label: 'Video speed locked', type: 'boolean', default: false, showIf: () => false },
    ];
}

//tot 20 frames 2 fps, tot 50 5, tot 150 10, daarboven 30 (allemaal presets van fpsDef)
export function defaultFps(frames) {
    return frames <= 20 ? 2 : frames <= 50 ? 5 : frames <= 150 ? 10 : 30;
}

//de beeldsnelheid volgt het aantal frames zolang het slot open is: dan een preset, en "other" niet open
export function followFps(params, frames) {
    if (params.fpsLocked) return params;
    const fps = defaultFps(frames);
    return fps === params.fps && !params.fpsOther ? params : { ...params, fps, fpsOther: false };
}

export function isVideo(params, frames) {
    return frames > 1 && params.output !== 'images';
}

//de tekst op de create-knop
export function createLabel(params, frames, { restart = false } = {}) {
    const what = frames <= 1 ? 'image' : isVideo(params, frames) ? 'video' : 'images';
    return restart ? `restart creating ${what}` : `create ${what}`;
}

//boven de beeldkwaliteit: het model en de plot data (die het model volgt: P, S of votemap);
//de kleurschaal hangt onder plot data (colorScaleDef, parent) en moet dus na deze twee in de lijst staan
export const modelDefs = [
    { key: 'model', label: 'Model', type: 'model', source: 'models', default: 'UU-P07' },
    { key: 'product', label: 'Plot data', type: 'choice', source: 'products', default: null,
        //regeleinden blijven staan en **tekst** wordt vet (help_tip.js)
        help: 'Options depend on the model.\n'
            + '**velocity**: wave speed compared to the average Earth, in %. P waves push and pull like sound, S waves shake sideways like a string.\n'
            + '**temperature**: that speed difference as an estimated temperature difference, in kelvin.\n'
            + '**vote map**: how many models agree, for the vote-map models.' },
];
