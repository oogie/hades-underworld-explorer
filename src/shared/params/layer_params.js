// Parameters van het Layers-werkblad. Diepte komt van de dieptebalk; het venster staat als
// coördinatengroep in het paneel en op de kaart. Mapping op het jobcontract: jobs/build_layer_jobs.js.

import { colorScaleDef, depthDef, paletteDef, legendDefs, mapGridDefs, mapDefs, modelDefs, qualityDef, videoDefs } from './common.js';
import { GLOBAL_VIEWS, GLOBAL_PROJECTIONS, windowToFields, fieldsToWindow } from '../geo/layerwindow.js';


const CENTRE_FIELDS = [
    { key: 'lat', label: 'Centre latitude', min: -89, max: 89, step: 0.5 },
    { key: 'lng', label: 'Centre longitude', min: -180, max: 180, step: 0.5 },
];
const SIZE_FIELDS = [
    { key: 'width', label: 'Width (°)', min: 0.5, max: 360, step: 1 },
    { key: 'height', label: 'Height (°)', min: 0.5, max: 178, step: 1 },
];
const ROTATION_FIELD = { key: 'rotation', label: 'Rotation (°)', min: -180, max: 180, step: 1 };

//hoeveel frames een creatie met deze params oplevert: het aantal lagen. Meer dan één is een reeks
//dieptes (twee handvatten op de dieptebalk); er is geen aparte keuze voor
export function layerFrameCount(params) {
    return Math.max(1, Math.round(Number(params.depthCount) || 1));
}

export function isDepthSeries(params) {
    return layerFrameCount(params) > 1;
}

export const layerParams = [
    { key: 'mode', label: 'View mode', type: 'choice', default: 'windowed',
        options: [{ value: 'windowed', label: 'windowed' }, { value: 'global', label: 'global' }] },
    //"free" krijgt op het knopje alleen zijn naam; de uitleg staat in de tooltip
    { key: 'globalView', label: 'Centered on', type: 'choice', default: 'atlantic', parent: 'mode',
        showIf: (v) => v.mode === 'global',
        options: GLOBAL_VIEWS.map(({ value, label }) => (value === 'free' ? { value, label: 'custom', title: label } : { value, label })) },
    //de projectie van de plot zelf (niet die van de invoerkaart: mapDefs in common.js)
    { key: 'globalProjection', label: 'Projection', type: 'choice', default: 'equirectangular', parent: 'mode',
        showIf: (v) => v.mode === 'global',
        options: GLOBAL_PROJECTIONS,
        help: 'The map projection of the plot. **equirectangular** draws longitude and latitude as a rectangle; **Hammer** is equal-area; **Winkel Tripel** is a compromise with little distortion of shapes and areas.' },

    //presets of een eigen aantal; depthCountOther onthoudt dat "other" openstaat
    { key: 'depthCount', label: 'Number of layers', type: 'choice', default: 1, otherKey: 'depthCountOther',
        options: [1, 10, 25, 80, 200].map((n) => ({ value: n, label: String(n) })).concat({ value: 'other', label: 'other' }),
        other: { key: 'depthCount', label: 'Number of layers', type: 'number', default: 1, min: 1, step: 1 } },
    ...modelDefs,
    colorScaleDef('layer'),

    qualityDef,
    ...videoDefs(isDepthSeries, 'layers'),

    //tweerichtings met de kaart: typen verplaatst het vak, slepen vult de velden
    { key: 'coordinates', label: 'Coordinates', type: 'coordinates',
        showIf: (v) => v.mode === 'windowed' || v.globalView === 'free',
        fields: (v) => (v.mode === 'windowed' ? [...CENTRE_FIELDS, ...SIZE_FIELDS, ROTATION_FIELD] : [...CENTRE_FIELDS, ROTATION_FIELD]),
        read: windowToFields,
        write: fieldsToWindow },

    //advanced in deze volgorde: output (videoDefs), depth, grid, legend, de rest
    depthDef({ seriesIf: isDepthSeries, advanced: true }),
    ...mapGridDefs(),
    ...legendDefs('layer'),
    paletteDef,

    { key: 'interpolation', label: 'Interpolation', type: 'number', default: 1, min: 0.3, max: 10, step: 0.1, advanced: true,
        help: 'The spacing, in degrees, of the grid on which the model is sampled to colour the map. A smaller step gives a finer image but takes longer to compute. For a small window the step is reduced automatically so the map keeps enough detail.' },
    ...mapDefs,
];
