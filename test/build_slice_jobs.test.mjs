import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';

import { buildSliceJobs, sliceDepth } from '../src/shared/jobs/build_slice_jobs.js';
import { JobError } from '../src/shared/jobs/plot.js';
import { defaultsOf } from '../src/shared/params/common.js';
import { sliceParams } from '../src/shared/params/slice_params.js';
import { sanitizeSliceGeometry } from '../src/shared/geo/slicepath.js';
import { straightControls } from '../src/shared/geo/sliceline.js';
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

//een volledig geplaatste geometrie boven de Egeïsche Zee
function aegean() {
    const a = { p1: { lat: 38.5, lng: 20 }, p2: { lat: 34, lng: 26.5 } };
    const b = { p1: { lat: 36, lng: 29 }, p2: { lat: 32, lng: 34 } };
    return sanitizeSliceGeometry({ simple: a, line: { a, b }, curve: { a, b, ...straightControls({ a, b }) } });
}

function spec(overrides = {}, params = {}) {
    return {
        params: { ...defaultsOf(sliceParams), model: 'UU-P07', product: 'P', ...params },
        depth: { values: [0, 800] },
        geometry: aegean(),
        mapView: null,
        ...overrides,
    };
}

test('één doorsnede geeft één geldige pointToPoint-job met vaste kleurgrenzen', () => {
    const ops = buildSliceJobs(spec(), manifest);
    assert.equal(ops.length, 1);
    assert.equal(ops[0].name, 'slice.ps');
    assert.equal(ops[0].caption, '38.50°N 20.00°E → 34.00°N 26.50°E');
    const job = validate(ops[0].job);
    assert.deepEqual(job.geometry.start, [20, 38.5]);
    assert.deepEqual(job.geometry.end, [26.5, 34]);
    assert.deepEqual(job.depth, { mode: 'range', minKm: 0, maxKm: 800 });
    assert.deepEqual(job.plot.colorScale, { mode: 'explicit', min: -1.5, max: 1.5 });
    assert.equal(job.plot.map.visible, true);
    assert.deepEqual(job.plot.bathymetry, { minMeters: -4000, maxMeters: 2000 });
    assert.equal(job.plot.legendOptions.length, 5);
});

test('reeks: één job per profiel, eerste en laatste zijn A en B', () => {
    const s = spec({}, { pathType: 'curve', profileCount: 6 });
    const ops = buildSliceJobs(s, manifest);
    assert.equal(ops.length, 6);
    assert.equal(ops[1].name, '02_slice.ps');
    assert.equal(ops[5].label, 'profile 6 of 6');
    assert.deepEqual(ops[0].job.geometry.start, [20, 38.5]);
    assert.deepEqual(ops[5].job.geometry.end, [34, 32]);
    ops.forEach((op) => validate(op.job));
});

test('geen kaart in het plaatje en grid uit', () => {
    const [op] = buildSliceJobs(spec({}, { imageElements: 'none' }), manifest);
    const job = validate(op.job);
    assert.equal(job.plot.map.visible, false);
    assert.equal(job.plot.legendOptions.visible, false);
});

test('fouten in gewone taal: dieptebereik, modelgrenzen, kleurgrenzen, ontbrekend product', () => {
    assert.throws(() => sliceDepth({ depth: { values: [800, 800] } }), /two different depths/);
    assert.throws(() => buildSliceJobs(spec({ depth: { values: [0, 800] } }, { model: 'P_Votes', product: 'votemap', colorScale: 'other', clim: { min: 1, max: 7 } }), manifest), /covers 50 to 2850 km/);
    assert.throws(() => buildSliceJobs(spec({}, { model: 'P_Votes', product: 'votemap' }), manifest), /whole numbers from 1 to 7/);
    assert.throws(() => buildSliceJobs(spec({}, { colorScale: 'other', clim: { min: 2, max: -2 } }), manifest), JobError);
    assert.throws(() => buildSliceJobs(spec({}, { product: null }), manifest), /plot data/);
});


// De enkele doorsnede als punt + azimut + lengte: één greatCircle-job, ook langer dan 180°

function azimuthSpec(length, azimuth = 45) {
    return spec({ geometry: { ...aegean(), azimuth: { point: { lat: 10, lng: 20 }, azimuth, length } } }, { sliceInput: 'azimuth' });
}

for (const length of [90, 180, 270, 360]) {
    test(`punt + azimut + lengte ${length}°: een geldige greatCircle-job met die lengte en richting`, () => {
        const ops = buildSliceJobs(azimuthSpec(length), manifest);
        assert.equal(ops.length, 1);
        assert.equal(ops[0].name, 'slice.ps');
        assert.equal(ops[0].caption, `10.00°N 20.00°E, azimuth 45.0°, length ${length}.0°`);
        assert.deepEqual(ops[0].job.geometry, { type: 'greatCircle', start: [20, 10], azimuth: 45, extent: { backwardDegrees: 0, forwardDegrees: length } });

        //de backend lost het op tot wat d3int en P krijgen: zelfde begin en richting, de volle lengte
        const job = validate(ops[0].job);
        assert.deepEqual(job.resolvedGeometry.start, [20, 10]);
        assert.equal(job.slice.x1, 20);
        assert.equal(job.slice.y1, 10);
        assert.ok(Math.abs(job.slice.azimuth - 45) < 1e-9);
        assert.ok(Math.abs(job.slice.distance - length) < 1e-9);
    });
}

test('punt + azimut + lengte: waarden buiten de grenzen komen niet in de job; zonder plaatsing een gewone melding', () => {
    const wild = spec({ geometry: { azimuth: { point: { lat: 120, lng: 400 }, azimuth: 725, length: 9999 } } }, { sliceInput: 'azimuth' });
    const geometry = buildSliceJobs(wild, manifest)[0].job.geometry;
    assert.deepEqual(geometry, { type: 'greatCircle', start: [40, 89], azimuth: 5, extent: { backwardDegrees: 0, forwardDegrees: 360 } });
    validate(buildSliceJobs(wild, manifest)[0].job);

    assert.throws(() => buildSliceJobs(spec({ geometry: null }, { sliceInput: 'azimuth' }), manifest), JobError);
    //ook een reeks in deze vorm die nog niet geplaatst is
    assert.throws(() => buildSliceJobs(spec({}, { pathType: 'line', profileCount: 3, sliceInput: 'azimuth' }), manifest), /Draw a profile/);
});

// Reeksen met profielen als punt + azimut + lengte: één greatCircle-job per profiel

for (const pathType of ['line', 'curve']) {
    test(`reeks (${pathType}) als punt + azimut + lengte: één geldige greatCircle-job per profiel, tot 360°`, () => {
        const a = { point: { lat: 10, lng: 20 }, azimuth: 45, length: 200 };
        const b = { point: { lat: 5, lng: 40 }, azimuth: 60, length: 360 };
        const geometry = { ...aegean(), lineAzimuth: { a, b }, curveAzimuth: { a, b } };
        const ops = buildSliceJobs(spec({ geometry }, { pathType, profileCount: 5, sliceInput: 'azimuth' }), manifest);

        assert.equal(ops.length, 5);
        assert.equal(ops[1].name, '02_slice.ps');
        assert.equal(ops[4].label, 'profile 5 of 5');
        assert.equal(ops[0].caption, '10.00°N 20.00°E, azimuth 45.0°, length 200.0°');
        assert.deepEqual(ops[0].job.geometry, { type: 'greatCircle', start: [20, 10], azimuth: 45, extent: { backwardDegrees: 0, forwardDegrees: 200 } });
        assert.deepEqual(ops[4].job.geometry, { type: 'greatCircle', start: [40, 5], azimuth: 60, extent: { backwardDegrees: 0, forwardDegrees: 360 } });
        assert.deepEqual(ops.map((op) => op.job.geometry.extent.forwardDegrees), [200, 240, 280, 320, 360]);

        ops.forEach((op) => {
            const job = validate(op.job);
            assert.ok(Math.abs(job.slice.distance - op.job.geometry.extent.forwardDegrees) < 1e-9);
            assert.ok(Math.abs(job.slice.azimuth - op.job.geometry.azimuth) < 1e-9);
        });
    });
}


// De draaireeks (rotate): elke doorsnede een greatCircle-job door het draaipunt
test('rotate: een reeks geldige greatCircle-jobs om het draaipunt, aan het begin of in het midden', () => {
    const rotate = { point: { lat: 36, lng: 25 }, azimuth: 30, length: 40, sweep: 90 };
    const s = (extra) => spec({ geometry: { ...aegean(), rotate } }, { pathType: 'rotate', profileCount: 10, ...extra });

    const ops = buildSliceJobs(s({ rotatePivot: 'start' }), manifest);
    assert.equal(ops.length, 10);
    assert.equal(ops[0].name, '01_slice.ps');
    assert.equal(ops[9].label, 'profile 10 of 10');
    assert.deepEqual(ops[0].job.geometry, { type: 'greatCircle', start: [25, 36], azimuth: 30, extent: { backwardDegrees: 0, forwardDegrees: 40 } });
    assert.deepEqual(ops[9].job.geometry, { type: 'greatCircle', start: [25, 36], azimuth: 120, extent: { backwardDegrees: 0, forwardDegrees: 40 } });
    for (const op of ops) assert.ok(Math.abs(validate(op.job).slice.distance - 40) < 1e-9);

    //in het midden: het begin ligt 20° terug, de lengte blijft; de backend rekent hetzelfde uit met een lengte achteruit
    //(het midden is de standaard)
    const middle = buildSliceJobs(s(), manifest);
    assert.equal(middle.length, 10);
    const job = validate(middle[0].job);
    assert.ok(Math.abs(job.slice.distance - 40) < 1e-9);
    const twoSided = validate({ ...ops[0].job, geometry: { ...ops[0].job.geometry, extent: { backwardDegrees: 20, forwardDegrees: 20 } } });
    assert.ok(Math.abs(job.slice.x1 - twoSided.slice.x1) < 1e-3 && Math.abs(job.slice.y1 - twoSided.slice.y1) < 1e-3);
    assert.ok(Math.abs(job.slice.azimuth - twoSided.slice.azimuth) < 1e-3);

    //zonder plaatsing een gewone melding
    assert.throws(() => buildSliceJobs(spec({ geometry: aegean() }, { pathType: 'rotate' }), manifest), JobError);
});


// De reeks langs een pad (path): elke doorsnede een greatCircle-job loodrecht op het pad
test('path: een reeks geldige greatCircle-jobs loodrecht op het pad, met het pad in het midden of aan het begin', () => {
    //langs de Hellenic trench, naar het oosten
    const path = { points: [{ lat: 38, lng: 20 }, { lat: 35.7, lng: 22 }, { lat: 34, lng: 24 }, { lat: 34, lng: 27 }, { lat: 35, lng: 29.5 }], length: 12, flipped: false };
    const s = (extra) => spec({ geometry: { ...aegean(), path } }, { pathType: 'path', profileCount: 8, ...extra });

    const ops = buildSliceJobs(s({ pathAnchor: 'start' }), manifest);
    assert.equal(ops.length, 8);
    assert.equal(ops[0].name, '01_slice.ps');
    assert.equal(ops[7].label, 'profile 8 of 8');
    assert.deepEqual(ops[0].job.geometry.start, [20, 38], 'de eerste begint op het eerste padpunt');
    assert.deepEqual(ops[7].job.geometry.start, [29.5, 35], 'de laatste op het laatste');
    for (const op of ops) {
        assert.equal(op.job.geometry.type, 'greatCircle');
        assert.deepEqual(op.job.geometry.extent, { backwardDegrees: 0, forwardDegrees: 12 });
        assert.ok(Math.abs(validate(op.job).slice.distance - 12) < 1e-9);
    }

    //in het midden (de standaard): dezelfde lijn als 6° achteruit en 6° vooruit vanaf het padpunt
    const middle = buildSliceJobs(s(), manifest);
    const job = validate(middle[3].job);
    const twoSided = validate({ ...ops[3].job, geometry: { ...ops[3].job.geometry, extent: { backwardDegrees: 6, forwardDegrees: 6 } } });
    assert.ok(Math.abs(job.slice.x1 - twoSided.slice.x1) < 1e-3 && Math.abs(job.slice.y1 - twoSided.slice.y1) < 1e-3);
    assert.ok(Math.abs(job.slice.azimuth - twoSided.slice.azimuth) < 1e-3);

    //zonder plaatsing een gewone melding
    assert.throws(() => buildSliceJobs(spec({ geometry: aegean() }, { pathType: 'path' }), manifest), /Draw a path/);
});
