// spec → v2-jobs voor slices: één job per doorsnede. Bij een reeks levert geo/sliceline.js de
// tussenliggende profielen; de runner knipt de lijst in batches van zestien. Een doorsnede met twee
// eindpunten wordt een pointToPoint-job, een doorsnede als punt + azimut + lengte
// (geo/sliceazimuth.js, ook in een reeks, een draaireeks, geo/slicerotate.js, en een reeks langs een pad,
// geo/slicetrack.js) een greatCircle-job.
// Het resultaat zijn "operaties" [{label, name, caption, job}] zoals wasm_backend.run() ze wil.

import { profilesOf, modeOf, isAzimuthMode, isRotateMode, isPathMode } from '../geo/slicepath.js';
import { general } from '../helpers/general.js';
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

//het dieptebereik van de twee handvatten als `range` van het contract; de backend controleert
//dezelfde modelgrenzen, maar dan met een technische melding
export function sliceDepth(spec, range) {
    const [min, max] = (spec.depth?.values || []).map(Number);

    if (!Number.isFinite(min) || !Number.isFinite(max)) fail('Choose a depth range');
    if (!(max > min)) fail('The depth range needs two different depths');
    if (range && (min < range.min || max > range.max))
        fail(`This model covers ${range.min} to ${range.max} km; choose a depth range within that`);

    return { mode: 'range', minKm: min, maxKm: max };
}

const point = (p) => [p.lng, p.lat].map((value) => Number(value.toFixed(4)));

export function buildSliceJobs(spec, manifest) {
    const params = spec.params;

    if (!params.model) fail('Choose a model');
    if (!params.product) fail('Choose the plot data');

    const entry = manifestEntry(manifest, params.model);
    const product = productOf(params.product);
    const plot = buildPlot(params, { mode: 'slice', product, voteRange: entry?.scientific?.voteRendering?.range ?? null, modelWave: modelWave(entry, 'slice') });
    const depth = sliceDepth(spec, entry?.depthRangeKm);
    const base = { contractVersion: 2, mode: 'slice', modelId: params.model, model: { id: params.model }, product };

    //profilesOf trekt de geometrie binnen de grenzen (slicepath.sanitizeSliceGeometry); de backend controleert elke job nog eens
    const profiles = profilesOf(spec.geometry, params);
    const total = profiles.length;
    if (!total && isPathMode(modeOf(params))) fail('Draw a path on the map first');
    if (!total && (isAzimuthMode(modeOf(params)) || isRotateMode(modeOf(params)))) fail('Draw a profile on the map first');

    return profiles.map((profile, index) => ({
        label: total === 1 ? 'the profile' : `profile ${index + 1} of ${total}`,
        name: total === 1 ? 'slice.ps' : `${String(index + 1).padStart(2, '0')}_slice.ps`,
        caption: caption(profile),
        job: { ...base, geometry: geometryOf(profile), depth, plot },
    }));
}

//een doorsnede als punt + azimut + lengte ({point, azimuth, length}) of met twee eindpunten ({p1, p2})
function caption(profile) {
    if (profile.point) return `${general.formatLatLng(profile.point)}, azimuth ${profile.azimuth.toFixed(1)}°, length ${profile.length.toFixed(1)}°`;
    return `${general.formatLatLng(profile.p1)} → ${general.formatLatLng(profile.p2)}`;
}

function geometryOf(profile) {
    if (profile.point) {
        return {
            type: 'greatCircle',
            start: point(profile.point),
            //afgerond kan een azimut net onder 360 op 360 uitkomen; dat is dezelfde richting als 0
            azimuth: Number(profile.azimuth.toFixed(4)) % 360,
            extent: { backwardDegrees: 0, forwardDegrees: Number(profile.length.toFixed(4)) },
        };
    }
    return {
        type: 'pointToPoint',
        start: point(profile.p1),
        end: point(profile.p2),
        extent: { backwardDegrees: 0, forwardDegrees: 0 },
    };
}
