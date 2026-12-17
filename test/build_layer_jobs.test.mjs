import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

import { buildLayerJobs, layerDepths, interpolationStep } from '../src/shared/jobs/build_layer_jobs.js';
import { buildPlot, JobError, productOf } from '../src/shared/jobs/plot.js';
import { defaultsOf } from '../src/shared/params/common.js';
import { layerParams } from '../src/shared/params/layer_params.js';
import { manifest, releaseDir, requireRelease } from './_backend.mjs';

const require = createRequire(import.meta.url);
const Contract = require(path.join(releaseDir, 'tomo_pipeline/contract.js'));
const resolver = requireRelease('tomo_browser/model_resolver.js').createResolver({ manifest, assetBaseUrl: '/hades/data/x' });

//dezelfde weg als de worker: model oplossen, normaliseren, kleurschaal, valideren
function validate(raw) {
    const resolved = resolver.resolveModelInput({ modelId: raw.modelId, mode: raw.mode, product: raw.product });
    const normalized = Contract.normalizeJob({ ...raw, model: { ...raw.model, ...resolved.model }, topography: resolved.topography });
    const job = Contract.resolveAutomaticColorScale(Contract.resolveModelDependentJob(normalized, resolved.model.d3intHeader));
    Contract.validateJob(job);
    return job;
}

function spec(overrides = {}, params = {}) {
    return {
        params: { ...defaultsOf(layerParams), model: 'UU-P07', product: 'P', ...params },
        depth: { values: [300] },
        geometry: { lat: 45, lng: 10, a: 20, b: 10, rotation: 15 },
        mapView: null,
        ...overrides,
    };
}

test('interpolationStep: de ingestelde stap, tenzij het venster daarvoor te klein is', () => {
    assert.equal(interpolationStep(1, { x1: -20, y1: -10, x2: 20, y2: 10 }), 1);
    assert.equal(interpolationStep(1, { x1: -0.4, y1: -0.4, x2: 0.4, y2: 0.4 }), 0.04);
    assert.equal(interpolationStep(0.5, { x1: -180, y1: -90, x2: 180, y2: 90 }), 0.5);
    const small = buildLayerJobs(spec({ geometry: { lat: 45, lng: 10, a: 0.4, b: 0.4, rotation: 0 } }), manifest);
    assert.equal(validate(small[0].job).layer.interpolation, 0.04);
});

test('interpolationStep: temperatuur nooit fijner dan de converter (1444 x 724) aankan', () => {
    const globe = { x1: -180, y1: -90, x2: 180, y2: 90 };
    const temperature = { type: 'temperature', wave: 'P' };
    assert.equal(interpolationStep(0.1, globe, temperature), 0.25);
    assert.equal(interpolationStep(0.1, globe, { type: 'data', wave: 'P' }), 0.1, 'zonder conversie mag het fijner');
    assert.equal(interpolationStep(0.1, { x1: -55, y1: -30, x2: 55, y2: 30 }, temperature), 0.1, 'een venster van 110 x 60 past bij 0,1');
    assert.equal(interpolationStep(0.1, { x1: -20, y1: -89, x2: 20, y2: 89 }, temperature), 0.25, 'de hoogte telt ook');
    const job = buildLayerJobs(spec({ params: { ...spec().params, mode: 'global', globalView: 'atlantic', product: 'Ptemp', interpolation: 0.1 } }), manifest)[0].job;
    assert.equal(job.layer.interpolation, 0.25);
});

test('de projectie van een globale plot gaat mee in de job; een venster blijft equirectangulair', () => {
    const global = (params) => buildLayerJobs(spec({ depth: { values: [100] } }, { mode: 'global', globalView: 'atlantic', ...params }), manifest)[0].job;

    assert.equal('mapProjection' in global({}).plot, false, 'de standaard gaat niet mee: de job is die van voorheen');
    assert.equal('mapProjection' in global({ globalProjection: 'equirectangular' }).plot, false);
    assert.equal(global({ globalProjection: 'hammer' }).plot.mapProjection, 'hammer');
    assert.equal(global({ globalProjection: 'winkel3', globalView: 'pacific' }).plot.mapProjection, 'winkel3');
    assert.equal('mapProjection' in global({ globalProjection: 'ha\nplot_quak=T' }).plot, false, 'een onbekende keuze (instellingenbestand) valt terug');

    const windowed = buildLayerJobs(spec({}, { globalProjection: 'hammer' }), manifest)[0].job;
    assert.equal('mapProjection' in windowed.plot, false, 'P tekent Hammer alleen voor de hele bol');

    //de stap: in Hammer en Winkel-Tripel niet fijner dan 0,5°
    assert.equal(global({ globalProjection: 'hammer', interpolation: 0.1 }).layer.interpolation, 0.5);
    assert.equal(global({ globalProjection: 'hammer', interpolation: 2 }).layer.interpolation, 2);
    assert.equal(global({ interpolation: 0.1 }).layer.interpolation, 0.1, 'equirectangulair mag fijner');
    assert.equal(global({ globalProjection: 'winkel3', product: 'Ptemp', interpolation: 0.1 }).layer.interpolation, 0.5);

    //de backend: een release die de projectie kent houdt hem vast, een oudere laat het veld vallen
    for (const projection of ['hammer', 'winkel3']) {
        const job = validate(global({ globalProjection: projection }));
        if (Contract.MAP_PROJECTION_CODES) {
            assert.equal(job.plot.mapProjection, projection);
            assert.match(Contract.presentationInitFile(job), new RegExp(`^MAP_PROJECTION=${Contract.MAP_PROJECTION_CODES[projection]}$`, 'm'));
        }
    }
    if (Contract.MAP_PROJECTION_CODES) assert.equal(validate(global({})).plot.mapProjection, 'equirectangular');
});

test('één diepte geeft één geldige job', () => {
    const ops = buildLayerJobs(spec(), manifest);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].name, 'layer_300km.ps');
    const job = validate(ops[0].job);
    assert.deepEqual(job.layer, { depth: 300, xazp: 10, yazp: 45, azp: 75, x1: -20, y1: -10, x2: 20, y2: 10, interpolation: 1 });
    assert.deepEqual(job.plot.colorScale, { mode: 'explicit', min: -1.5, max: 1.5 }, 'standaard ±1.5%');
    assert.equal(job.plot.legendOptions.visible, true);
    assert.equal(job.plot.mapGrid.visible, false);
});

test('globale preset komt overeen met de job-fixture van de compute engine', () => {
    const fixture = require('./fixtures/layer_p06_csloc_100km.json');
    const [op] = buildLayerJobs(spec({ depth: { values: [100] } }, { mode: 'global', globalView: 'atlantic', model: 'P06_CSloc' }), manifest);
    assert.deepEqual(op.job.layer, fixture.layer);
    validate(op.job);
});

test('reeks: gelijk verdeeld tussen de twee handvatten, in volgorde', () => {
    const s = spec({ depth: { values: [100, 700] } }, { depthCount: 4 });
    assert.deepEqual(layerDepths(s), [100, 300, 500, 700]);
    const ops = buildLayerJobs(s, manifest);
    assert.equal(ops.length, 4);
    assert.equal(ops[1].name, '02_layer_300km.ps');
    assert.equal(ops[3].caption, '700 km');
    ops.forEach((op) => validate(op.job));
});

test('vaste kleurgrenzen en kaartgrid komen in plot terecht', () => {
    const [op] = buildLayerJobs(spec({}, {
        colorScale: 'other', clim: { min: -2, max: 2 }, legend: 'none',
        mapGrid: 'lines', mapGridLabels: true, mapGridRotated: true, mapGridStep: 10, mapGridMinorStep: 5,
    }), manifest);
    const job = validate(op.job);
    assert.deepEqual(job.plot.colorScale, { mode: 'explicit', min: -2, max: 2 });
    assert.equal(job.plot.legendOptions.visible, false);
    assert.equal(job.plot.mapGrid.style, 'lines');
    assert.equal(job.plot.mapGrid.coordinateSystem, 'rotated');
    assert.equal(job.plot.mapGrid.majorStepDegrees, 10);
});

test('fouten in gewone taal: diepte buiten het model, omgekeerde kleurgrenzen, ontbrekend product', () => {
    assert.throws(() => buildLayerJobs(spec({ depth: { values: [800] } }, { model: 'EUR85A' }), manifest), /covers 0 to 670 km/);
    assert.throws(() => buildLayerJobs(spec({}, { colorScale: 'other', clim: { min: 2, max: -2 } }), manifest), JobError);
    assert.throws(() => buildLayerJobs(spec({}, { product: null }), manifest), /plot data/);
});

test('auto volgt de golfsoort van product of model, ook bij product data', () => {
    assert.equal(buildLayerJobs(spec({}, { colorScale: 'auto' }), manifest)[0].job.plot.colorScale.mode, 'autoP');
    assert.equal(buildLayerJobs(spec({}, { colorScale: 'auto', product: 'data' }), manifest)[0].job.plot.colorScale.mode, 'autoP');
    assert.equal(buildLayerJobs(spec({}, { colorScale: 'auto', model: 'TX2015', product: 'data' }), manifest)[0].job.plot.colorScale.mode, 'autoS');
    assert.equal(buildLayerJobs(spec({}, { colorScale: 'auto', model: 'TX2015', product: 'S' }), manifest)[0].job.plot.colorScale.mode, 'autoS');
});

test('buildPlot: temperatuur krijgt vaste grenzen, votemap eist gehele getallen binnen het bereik', () => {
    const params = { ...defaultsOf(layerParams), colorScale: 'auto' };
    assert.deepEqual(buildPlot(params, { mode: 'layer', product: { type: 'temperature', wave: 'P' } }).colorScale,
        { mode: 'explicit', min: -250, max: 250 });
    assert.deepEqual(buildPlot(params, { mode: 'layer', product: { type: 'votemap' }, voteRange: { min: 1, max: 14 } }).colorScale,
        { mode: 'explicit', min: 1, max: 14 });
    assert.deepEqual(buildPlot({ ...params, colorScale: 3 }, { mode: 'layer', product: { type: 'data', wave: 'P' } }).colorScale,
        { mode: 'explicit', min: -3, max: 3 }, 'een preset is ±n');
    assert.throws(() => buildPlot({ ...params, colorScale: 'other', clim: { min: 0.5, max: 3 } },
        { mode: 'layer', product: { type: 'votemap' }, voteRange: { min: 1, max: 14 } }), /whole numbers/);
});

test('productOf: P/S zijn data van die golfsoort, data volgt het model, temperatuur en votemap apart', () => {
    assert.deepEqual(productOf('P'), { type: 'data', wave: 'P' });
    assert.deepEqual(productOf('data'), { type: 'data' });
    assert.deepEqual(productOf('Stemp'), { type: 'temperature', wave: 'S' });
    assert.deepEqual(productOf('votemap'), { type: 'votemap' });
    assert.throws(() => productOf('x'), JobError);
});
