// Metadata van een geïmporteerd model: headertekst, f.<id>, votebins, layer-footprint.
import test from 'node:test';
import assert from 'node:assert/strict';

import { validateD3intHeader } from '../src/shared/tomo_backend/d3int_inspector.js';
import { createSessionRuntimeMetadata, deriveVoteRendering, deriveLayerFootprint, updateSessionRuntimeMetadata }
    from '../src/shared/tomo_backend/imported_model_metadata.js';

function descriptor(values, depths, format = 'binary') {
    return { ...validateD3intHeader(values, depths, format), sizeBytes: 1234, dataStats: { min: 0, max: 7, integer: true, nonZeroMin: 1, nonZeroMax: 7 } };
}

function model(classification, sliceDescriptor, options = {}) {
    return {
        id: options.id || 'session-model-7',
        label: options.label || 'user label',
        classification,
        separateLayer: Boolean(options.separateLayer),
        files: { slice: { name: options.filename || 'uploaded.bin' }, layer: { name: options.layerFilename || 'layer.bin' } },
        descriptors: { slice: sliceDescriptor, layer: options.layerDescriptor || sliceDescriptor },
        runtimeMetadata: { slice: null, layer: null },
    };
}

const globalDescriptor = descriptor([721, 361, 2, 0.5, 0.5, -180, -90, 0, 0, 90, 1, 1], [10, 20]);
const withStats = (stats) => ({ ...globalDescriptor, dataStats: stats });

test('runtime-metadata per soort: paden, f.<id>-tekst, bereik, capabilities', () => {
    for (const classification of ['P', 'S', 'votemap']) {
        const runtime = createSessionRuntimeMetadata(model(classification, globalDescriptor), 'slice');
        assert.equal(runtime.id, 'session-model-7');
        assert.equal(runtime.source, 'session-upload');
        assert.equal(runtime.scientificStatus, 'unproven');
        assert.equal(runtime.modelVirtualPath, '/models/session/session-model-7/model.d3int');
        assert.equal(runtime.metadataVirtualPath, '/work/Tomo_plot/F.files_Web/f.session-model-7');
        assert.match(runtime.metadataText, new RegExp(`^TOMO_TYPE=${classification}$`, 'm'));
        assert.match(runtime.metadataText, /^DIR=\/models\/session\/session-model-7$/m);
        assert.match(runtime.metadataText, /^FILE1=\$DIR\/model\.d3int$/m);
        assert.match(runtime.metadataText, /^MAP=\$P\/data\/world1c_gmt$/m);
        assert.match(runtime.metadataText, /^EVENTS= -d \$P\/data\/events_AK135_geocentric_2000$/m);
        assert.deepEqual(runtime.depthRangeKm, { min: 10, max: 20 });
        assert.equal(runtime.footprint.kind, 'global');
        assert.equal(runtime.layerBounds, null);
    }
    assert.deepEqual(createSessionRuntimeMetadata(model('P', globalDescriptor), 'slice').capabilities, { products: ['data'], waves: ['P'] });
    assert.deepEqual(createSessionRuntimeMetadata(model('S', globalDescriptor), 'slice').capabilities, { products: ['data'], waves: ['S'] });
    assert.deepEqual(createSessionRuntimeMetadata(model('votemap', globalDescriptor), 'slice').capabilities, { products: ['votemap'], waves: [] });
    assert.deepEqual(globalDescriptor.d3intHeader, createSessionRuntimeMetadata(model('P', globalDescriptor), 'slice').d3intHeader);

    const separate = model('S', globalDescriptor, { separateLayer: true });
    const layerRuntime = createSessionRuntimeMetadata(separate, 'layer');
    assert.equal(layerRuntime.modelVirtualPath, '/models/session/session-model-7/layer.d3int');
    assert.match(layerRuntime.metadataText, /^FILE1=\$DIR\/layer\.d3int$/m);
});

test('votebins uit de statistiek', () => {
    const voteRuntime = createSessionRuntimeMetadata(model('votemap', globalDescriptor), 'slice');
    assert.deepEqual(voteRuntime.voteRendering.range, { min: 1, max: 7 });
    assert.equal(voteRuntime.voteRendering.palette.id, 'colour7_rainbow');
    assert.deepEqual(voteRuntime.voteRendering.bins.at(-1), { value: 7, label: 'vote 7' });

    assert.deepEqual(deriveVoteRendering(withStats({ min: 0, max: 14, integer: true, nonZeroMin: 1, nonZeroMax: 14 })).range, { min: 1, max: 14 });
    const subset = deriveVoteRendering(withStats({ min: 0, max: 5, integer: true, nonZeroMin: 3, nonZeroMax: 5 }));
    assert.deepEqual(subset.range, { min: 3, max: 5 });
    assert.deepEqual(subset.bins.map(({ label }) => label), ['vote 3', 'vote 4', 'vote 5']);
    assert.throws(() => deriveVoteRendering(withStats({ min: 0, max: 7.5, integer: false, nonZeroMin: 1, nonZeroMax: 7.5 })), /whole-number categories/);
    assert.throws(() => deriveVoteRendering(withStats({ min: -1, max: 7, integer: true, nonZeroMin: -1, nonZeroMax: 7 })), /negative categories/);
    assert.throws(() => deriveVoteRendering(withStats({ min: 0, max: 15, integer: true, nonZeroMin: 1, nonZeroMax: 15 })), /at most category 14/);
    assert.throws(() => deriveVoteRendering(withStats({ min: 0, max: 0, integer: true, nonZeroMin: null, nonZeroMax: null })), /no non-zero categories/);
});

test('labels en bestandsnamen komen nooit in het f.<id>-bestand', () => {
    const hostile = model('P', globalDescriptor, { label: 'MODEL\nEVENTS=/tmp/attack', filename: "x'; FILE1=/etc/passwd" });
    const runtime = createSessionRuntimeMetadata(hostile, 'slice');
    assert.equal(runtime.metadataText.includes(hostile.label), false);
    assert.equal(runtime.metadataText.includes(hostile.files.slice.name), false);
    assert.equal(runtime.metadataText.includes('/etc/passwd'), false);
    assert.equal(runtime.metadataText.includes('/tmp/attack'), false);
});

test('layer-footprint: conventioneel regionaal, gedraaid regionaal, datumgrens', () => {
    const conventional = descriptor([241, 121, 2, 0.5, 0.5, -160, 10, 0, 0, 90, 1, 1], [10, 20]);
    assert.deepEqual(deriveLayerFootprint(conventional).layerBounds, { x1: -160, y1: 10, x2: -40, y2: 70 });

    //EUR85A: regionaal in een gedraaid stelsel; het venster volgt uit de bolrand, niet uit het model-id
    const rotated = descriptor([52, 20, 9, 1, 1, -24, -10.5, 30, 40, 110, 0, 1], [0, 35, 70, 120, 170, 230, 290, 350, 410, 670], 'ascii');
    const footprint = deriveLayerFootprint(rotated);
    assert.equal(footprint.kind, 'regional');
    assert.ok(footprint.layerBounds.x2 > footprint.layerBounds.x1);
    assert.ok(footprint.layerBounds.y2 > footprint.layerBounds.y1);
    assert.ok(footprint.layerBounds.x1 >= footprint.geographicEnvelope.x1);
    assert.ok(footprint.layerBounds.x2 <= footprint.geographicEnvelope.x2);
    assert.ok(footprint.layerBounds.y1 >= footprint.geographicEnvelope.y1);
    assert.ok(footprint.layerBounds.y2 <= footprint.geographicEnvelope.y2);

    const dateline = descriptor([41, 21, 2, 1, 1, 160, -10, 0, 0, 90, 1, 1], [10, 20]);
    assert.equal(deriveLayerFootprint(dateline).kind, 'dateline-crossing');
    assert.equal(deriveLayerFootprint(dateline).layerBounds, null);
});

test('foute invoer en de levenscyclus van runtimeMetadata', () => {
    assert.throws(() => createSessionRuntimeMetadata(model('X', globalDescriptor), 'slice'), /P, S or votemap/);
    assert.throws(() => createSessionRuntimeMetadata(model('P', globalDescriptor, { id: '../unsafe' }), 'slice'), /invalid internal model id/);
    assert.throws(() => createSessionRuntimeMetadata({ ...model('P', globalDescriptor), descriptors: { slice: null } }, 'slice'), /descriptor is missing/);
    assert.throws(() => createSessionRuntimeMetadata(model('P', globalDescriptor), 'volume'), /unknown mode/);

    const lifecycle = model('P', globalDescriptor);
    const generated = updateSessionRuntimeMetadata(lifecycle);
    assert.equal(generated.slice.mode, 'slice');
    assert.equal(generated.layer.mode, 'layer');
    assert.equal(lifecycle.runtimeMetadata.slice.scientificStatus, 'unproven');
    const incomplete = model('', globalDescriptor);
    updateSessionRuntimeMetadata(incomplete);
    assert.deepEqual(incomplete.runtimeMetadata, { slice: null, layer: null });
});
