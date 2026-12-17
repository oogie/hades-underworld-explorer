// Parameters van het Slices-werkblad. Het dieptebereik komt van de dieptebalk, het pad van de
// kaart; beide staan ook als velden in het paneel. Mapping op het jobcontract: jobs/build_slice_jobs.js.

import { colorScaleDef, depthDef, paletteDef, hasMap, legendDefs, mapGridDefs, mapDefs, modelDefs, qualityDef, videoDefs } from './common.js';
import { sliceFields, sliceToFields, fieldsToSlice, sliceDerived, slicePathText } from '../geo/slicepath.js';


//hoeveel frames een creatie met deze params oplevert (een reeks profielen, of één)
export function sliceFrameCount(params) {
    return params.pathType !== 'simple' ? Math.max(1, Math.round(Number(params.profileCount) || 1)) : 1;
}

export const sliceParams = [
    //single en line staan er altijd; de overige padtypen komen onder "advanced" tevoorschijn (def.more,
    //parameter_panel.js). De waarde blijft het padtype zelf, ook voor een van die drie.
    { key: 'pathType', label: 'Slicing mode', type: 'choice', default: 'simple',
        options: [
            { value: 'simple', label: 'single', icon: 'profile' },
            { value: 'line', label: 'line', icon: 'profiles' },
        ],
        more: {
            label: 'advanced…',
            options: [
                { value: 'curve', label: 'curve', icon: 'curve' },
                //een reeks die om één punt draait (tomo_path_slice -prot), geo/slicerotate.js
                { value: 'rotate', label: 'rotate', icon: 'rotate' },
                //een reeks loodrecht op een pad met vrij veel punten (tomo_path_slice -pfile -perp), geo/slicetrack.js
                { value: 'path', label: 'path', icon: 'path' },
            ],
        } },
    //presets of een eigen aantal; profileCountOther onthoudt dat "other" openstaat
    { key: 'profileCount', label: 'Profile count', type: 'choice', default: 10, otherKey: 'profileCountOther', parent: 'pathType',
        options: [10, 25, 80, 200].map((n) => ({ value: n, label: String(n) })).concat({ value: 'other', label: 'other' }),
        other: { key: 'profileCount', label: 'Profile count', type: 'number', default: 10, min: 2, step: 1 },
        showIf: (v) => v.pathType !== 'simple' },
    { key: 'linkedLength', label: 'Profile lengths', type: 'choice', default: true, parent: 'pathType',
        options: [{ value: true, label: 'always equal' }, { value: false, label: 'independently chosen' }],
        //alleen bij een reeks tussen twee profielen A en B; een draaireeks heeft één lengte
        showIf: (v) => v.pathType === 'line' || v.pathType === 'curve' },
    //waar het draaipunt van een draaireeks op elke doorsnede ligt: aan het begin (tomo_slice -a met
    //-ext 0 L) of halverwege (-ext L/2 L/2)
    { key: 'rotatePivot', label: 'Pivot at', type: 'choice', default: 'middle', parent: 'pathType',
        options: [{ value: 'middle', label: 'profile middle' }, { value: 'start', label: 'profile start' }],
        showIf: (v) => v.pathType === 'rotate' },
    //waar het pad op elke doorsnede ligt: halverwege (tomo_slice -ext L/2 L/2) of aan het begin (-ext 0 L)
    { key: 'pathAnchor', label: 'Path at', type: 'choice', default: 'middle', parent: 'pathType',
        options: [{ value: 'middle', label: 'profile middle' }, { value: 'start', label: 'profile start' }],
        showIf: (v) => v.pathType === 'path' },
    //hoe een doorsnede vastligt (bij een reeks: de twee eindprofielen A en B): twee eindpunten
    //(tomo_slice -p), of een beginpunt met azimut en lengte (tomo_slice -a); alleen die laatste kan
    //langer dan 179°, tot een hele omloop
    { key: 'sliceInput', label: 'Define profile by', type: 'choice', default: 'points', parent: 'pathType',
        options: [{ value: 'points', label: 'start & end' }, { value: 'azimuth', label: 'start & azimuth' }],
        //een draaireeks heeft maar één vorm (draaipunt + azimut + lengte), een pad ook (zijn punten)
        showIf: (v) => v.pathType !== 'rotate' && v.pathType !== 'path' },

    ...modelDefs,
    colorScaleDef('slice'),

    qualityDef,
    ...videoDefs((v) => sliceFrameCount(v) > 1, 'profiles'),

    //tweerichtings met de kaart: typen verplaatst de doorsnede, slepen vult de velden
    { key: 'coordinates', label: 'Coordinates', type: 'coordinates',
        fields: sliceFields, read: sliceToFields, write: fieldsToSlice, derived: sliceDerived,
        //bij het padtype 'path': de padpunten als tekst, ook uit een bestand te laden
        text: slicePathText },

    //plot.map.visible en plot.legendOptions.visible in één keuze; het kaartgrid kan alleen aan als de kaart zichtbaar is
    { key: 'imageElements', label: 'Extra image elements', type: 'choice', default: 'map+legend',
        options: [
            { value: 'map+legend', label: 'map + legend', icon: 'imageMapLegend' },
            { value: 'map', label: 'map', icon: 'imageMap' },
            { value: 'legend', label: 'legend', icon: 'imageLegend' },
            { value: 'none', label: 'none', icon: 'imageNone' },
        ] },

    //advanced in deze volgorde: output (videoDefs), depth, grid, legend, de rest
    depthDef({ label: 'Depth range (km)', advanced: true }),
    ...mapGridDefs().map((def) => ({ ...def, showIf: (v) => hasMap(v) && (!def.showIf || def.showIf(v)) })),
    ...legendDefs('slice'),
    paletteDef,

    //de kaart kleurt zeebodem en land naar diepte en hoogte; min en max zijn de uiteinden van die kleurschaal (BMIN/BMAX in P)
    { key: 'bathymetry', label: 'Bathymetry range (m)', type: 'range', default: { min: -4000, max: 2000 }, step: 100, advanced: true,
        fields: [{ key: 'min', label: 'min' }, { key: 'max', label: 'max' }],
        bounds: () => ({ min: -12000, max: 9000, message: 'Between -12000 and 9000 m' }),
        showIf: hasMap,
        help: 'The map shows the depth of the sea floor and the height of the land in colour. These are the ends of that colour scale: the deepest sea floor in metres below sea level (negative) and the highest land in metres above sea level. Anything beyond them gets the end colour.' },
    ...mapDefs,
];
