// Het catalogusitem van een geïmporteerd model: manifest-vorm, producten, dieptebereik, layerBounds.
import test from 'node:test';
import assert from 'node:assert/strict';

import { inspectD3intFile } from '../src/shared/tomo_backend/d3int_inspector.js';
import { importedCatalogEntry } from '../src/shared/tomo_backend/imported_catalog.js';
import { productsFor, modelsFor, modelGroupOf, MODEL_GROUPS } from '../src/shared/tomo_backend/model_catalog.js';
import { newImportedRecord } from '../src/shared/data/imported_models.js';
import { gridFixture } from './_d3int_fixtures.mjs';
import { manifest } from './_backend.mjs';

const REGIONAL = [70, 30, 5, 1, 1, -25, 30, 0, 0, 90, 1, 1];
const GLOBAL = [361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1];

async function record(headerValues, depthValues, options = {}) {
    const slice = gridFixture(headerValues, depthValues, { max: options.max ?? 7 });
    const input = {
        label: options.label || 'test model', classification: options.classification || 'P', separateLayer: false,
        voteRangeConfirmed: Boolean(options.voteRangeConfirmed),
        files: { slice, layer: null }, descriptors: { slice: await inspectD3intFile(slice), layer: null },
    };
    return { ...newImportedRecord(input, options.now || 1700000000000), persistent: options.persistent ?? true };
}

test('itemvorm: id, label, imported, scientific, capabilities, runtimeInputs, grid', async () => {
    const entry = importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400]));
    assert.equal(entry.id, 'session-model-1700000000000');
    assert.equal(entry.label, 'test model');
    assert.equal(entry.imported, true);
    assert.equal(entry.tomoType, 'P');
    assert.deepEqual(entry.scientific, { wave: 'P', scientificStatus: 'imported', citation: 'imported by you', year: null, referenceUrls: [], voteRendering: null });
    assert.deepEqual(entry.capabilities, { slice: { products: ['data'], waves: ['P'] }, layer: { products: ['data'], waves: ['P'] } });
    assert.deepEqual(entry.runtimeInputs, {
        slice: { model: { virtualPath: `/models/session/${entry.id}/model.d3int` }, metadata: { virtualPath: `/work/Tomo_plot/F.files_Web/f.${entry.id}` } },
        layer: { model: { virtualPath: `/models/session/${entry.id}/model.d3int` }, metadata: { virtualPath: `/work/Tomo_plot/F.files_Web/f.${entry.id}` } },
    });
    assert.deepEqual(entry.depthRangeKm, { min: 0, max: 400 });
    assert.deepEqual(entry.grid, { nx: 70, ny: 30, nz: 5, dx: 1, dy: 1, global: false });
    assert.ok(entry.sizeBytes > 0);
    assert.equal(entry.importedAt, 1700000000000);
    assert.equal(entry.persistent, true);
    assert.equal(modelGroupOf(entry.scientific).key, 'imported');
    assert.equal(MODEL_GROUPS.at(-1).key, 'imported');
    assert.equal(MODEL_GROUPS.at(-1).open, true);
});

test('products voor P, S en votemap via productsFor; het item past in modelsFor', async () => {
    const p = importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400], { classification: 'P' }));
    const s = importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400], { classification: 'S' }));
    const votes = importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400], { classification: 'votemap', voteRangeConfirmed: true }));
    const merged = { ...manifest, models: [...manifest.models, p, s, votes] };

    assert.deepEqual(productsFor(merged, p.id, 'slice').map((x) => x.value), ['P'], 'alleen de snelheid, geen temperatuur');
    assert.deepEqual(productsFor(merged, s.id, 'layer').map((x) => x.value), ['S']);
    const voteProducts = productsFor(merged, votes.id, 'layer');
    assert.deepEqual(voteProducts.map((x) => x.value), ['votemap']);
    assert.deepEqual(voteProducts[0].voteRange, { min: 1, max: 7 });
    assert.equal(votes.scientific.voteRendering.palette.id, 'colour7_rainbow');
    assert.equal(votes.tomoType, 'votes');

    const options = modelsFor(merged, 'layer');
    const own = options.filter((option) => option.imported);
    assert.equal(own.length, 3, 'alle drie staan in de lijst');
    assert.deepEqual(options.slice(-3).map((o) => o.value), own.map((o) => o.value), 'geïmporteerde modellen achteraan');
    assert.ok(options.slice(0, -3).every((option) => option.imported === false));
});

test('layerBounds regionaal, null en global bij een wereldraster; depthRange', async () => {
    const regional = importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400]));
    assert.deepEqual(regional.layerBounds, { x1: -25, y1: 30, x2: 44, y2: 59 });

    const global = importedCatalogEntry(await record(GLOBAL, [10, 20, 30]));
    assert.equal(global.layerBounds, null);
    assert.equal(global.grid.global, true);
    assert.deepEqual(global.depthRangeKm, { min: 10, max: 30 });
});

test('een votemap zonder bevestigd bereik en een kapot record geven null', async () => {
    assert.equal(importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400], { classification: 'votemap' })), null);
    assert.ok(importedCatalogEntry(await record(REGIONAL, [0, 100, 200, 300, 400], { classification: 'votemap', voteRangeConfirmed: true })));
    const broken = await record(REGIONAL, [0, 100, 200, 300, 400]);
    broken.descriptors.slice = null;
    assert.equal(importedCatalogEntry(broken), null);
    assert.equal(importedCatalogEntry(null), null);
    assert.equal(importedCatalogEntry({ ...broken, classification: 'Ptemp' }), null);
});

test('geïmporteerde modellen onderling: nieuwste eerst', async () => {
    const older = importedCatalogEntry(await record(GLOBAL, [10, 20, 30], { now: 1000, label: 'older' }));
    const newer = importedCatalogEntry(await record(GLOBAL, [10, 20, 30], { now: 2000, label: 'newer' }));
    const options = modelsFor({ ...manifest, models: [older, newer] }, 'slice');
    assert.deepEqual(options.map((o) => o.label), ['newer', 'older']);
});
