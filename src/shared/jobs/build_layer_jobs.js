// spec → v2-jobs voor layers: één job per diepte. Het resultaat zijn "operaties"
// [{label, name, job}] zoals wasm_backend.run() ze wil.

import { toLayerFields, plotProjection } from '../geo/layerwindow.js';
import { layerFrameCount } from '../params/layer_params.js';
import { buildPlot, JobError, productOf } from './plot.js';


function fail(message) {
    throw new JobError(message);
}

//P of S van het model zelf, voor de automatische kleurschaal bij product `data`
function modelWave(entry, mode) {
    return entry?.capabilities?.[mode]?.waves?.[0] ?? entry?.tomoType ?? null;
}

function manifestEntry(manifest, modelId) {
    return manifest?.models?.find((entry) => entry.id === modelId || entry.demoManifest?.id === modelId) || null;
}

//één diepte, of een reeks gelijk verdeeld tussen de twee handvatten van de dieptebalk
export function layerDepths(spec) {
    const values = spec.depth?.values || [];

    const count = layerFrameCount(spec.params);
    if (count === 1) return [values[0]];

    const [min, max] = values;
    if (!(max > min)) fail('A depth series needs two different depths');

    const depths = [];
    for (let i = 0; i < count; i++) depths.push(Math.round(min + (max - min) * i / (count - 1)));

    return [...new Set(depths)];
}

//minstens zoveel monsters over de kleinste zijde van het venster; met de standaardstap van 1° houdt een
//venster van 0,8° maar 2×2 waarden over, te grof voor de kleurvulling
const MIN_SAMPLES = 20;

//de temperatuurconverter (convert_V_to_T.f) heeft vaste arrays van 1444 x 724 monsters; daarboven stopt hij
//zonder uitvoer en blijft de kaart wit. Voor de hele bol betekent dit minstens 0,25°
const CONVERTER_MAX = { x: 1444, y: 724 };

//in Hammer en Winkel-Tripel kleurt P de kaart per driehoekje van het raster in plaats van per contour:
//bij 1° is de PostScript van de hele bol ~7 MB (equirectangulair ~3 MB) en het aantal driehoekjes groeit
//kwadratisch met een fijnere stap (0,5°: ~27 MB). Fijner dan dit rekent de browser niet vlot door.
const PROJECTED_MIN_STEP = 0.5;

//de interpolatiestap (graden) van d3int: de ingestelde stap, maar nooit grover dan het venster verdraagt,
//bij temperatuur nooit fijner dan de converter aankan en in Hammer of Winkel-Tripel nooit fijner dan
//PROJECTED_MIN_STEP
export function interpolationStep(step, { x1, x2, y1, y2 }, product = null, projection = 'equirectangular') {
    const fit = Math.min(x2 - x1, y2 - y1) / MIN_SAMPLES;
    let fine = Math.max(0.01, Math.min(step, Math.ceil(fit * 100) / 100));
    if (projection !== 'equirectangular') fine = Math.max(fine, PROJECTED_MIN_STEP);
    if (product?.type !== 'temperature') return fine;
    const coarsest = Math.max((x2 - x1) / (CONVERTER_MAX.x - 1), (y2 - y1) / (CONVERTER_MAX.y - 1));
    return Math.max(fine, Math.ceil(coarsest * 100) / 100);
}

export function buildLayerJobs(spec, manifest) {
    const params = spec.params;

    if (!params.model) fail('Choose a model');
    if (!params.product) fail('Choose the plot data');

    const entry = manifestEntry(manifest, params.model);
    const range = entry?.depthRangeKm;
    const product = productOf(params.product);
    //equirectangulair is de standaard van het contract en gaat niet mee in de job
    const projection = plotProjection(params);
    const plot = {
        ...buildPlot(params, { mode: 'layer', product, voteRange: entry?.scientific?.voteRendering?.range ?? null, modelWave: modelWave(entry, 'layer') }),
        ...(projection === 'equirectangular' ? {} : { mapProjection: projection }),
    };
    const fields = toLayerFields(params, spec.geometry);
    const depths = layerDepths(spec);

    for (const depth of depths) {
        if (!Number.isFinite(depth) || depth < 0) fail('Choose a depth');
        if (range && (depth < range.min || depth > range.max))
            fail(`This model covers ${range.min} to ${range.max} km; ${depth} km is outside that range`);
    }

    const interpolation = interpolationStep(params.interpolation ?? 1, fields, product, projection);

    return depths.map((depth, index) => ({
        label: depths.length === 1 ? 'the layer' : `layer ${index + 1} of ${depths.length}`,
        name: depths.length === 1 ? `layer_${depth}km.ps` : `${String(index + 1).padStart(2, '0')}_layer_${depth}km.ps`,
        caption: `${depth} km`,
        job: {
            contractVersion: 2,
            mode: 'layer',
            modelId: params.model,
            model: { id: params.model },
            product,
            depth: { mode: 'single', km: depth },
            layer: { depth, ...fields, interpolation },
            plot,
        },
    }));
}
