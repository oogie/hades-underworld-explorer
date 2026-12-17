import assert from 'node:assert/strict';

import { loadModelCatalog, modelsFor, preferredProduct, productsFor, followProduct }
    from '../src/shared/tomo_backend/model_catalog.js';

import { manifest } from './_backend.mjs';

const sliceModels = modelsFor(manifest, 'slice');

assert.equal(sliceModels.length, 30);
assert.equal(sliceModels.some((model) => model.value === 'SIGL-P11'), false);
assert.equal(sliceModels[0].scientific.year, 2026);
assert.doesNotMatch(sliceModels[0].label, /Utrecht|—/, 'alleen de modelnaam, zonder groep en jaar');
assert.equal(sliceModels[0].label, 'UU-P26_Beta');

for (let index = 1; index < sliceModels.length; index++) {
    assert.ok(sliceModels[index - 1].scientific.year >= sliceModels[index].scientific.year,
        'models must be ordered newest publication first');
}

for (const id of ['EUR85A', 'EUR89A', 'EUR89B']) {
    assert.equal(sliceModels.some((model) => model.value === id), true);
}

const txP = sliceModels.find((model) => model.catalogId === 'TX2019slab_P');
const txS = sliceModels.find((model) => model.catalogId === 'TX2019slab_S');

assert.equal(txP.value, 'TX2019_P');
assert.equal(txS.value, 'TX2019_S');
assert.match(txP.label, /TX2019slab_P$/);
assert.match(txS.label, /TX2019slab_S$/);
assert.equal(sliceModels.some((model) => model.value === 'TX2019slab_P'), false);
assert.equal(sliceModels.some((model) => model.value === 'TX2019slab_S'), false);

const pProducts = productsFor(manifest, 'UU-P07', 'slice');

assert.deepEqual(pProducts.map(({ value }) => value), ['P', 'Ptemp'], 'snelheid voorop, zonder de alias data');
assert.deepEqual(pProducts.map(({ label }) => label), ['velocity', 'temperature'], 'korte namen op de knopjes');
assert.match(pProducts.find(({ value }) => value === 'P').title, /P-wave velocity anomaly \(%\)/);
assert.match(pProducts.find(({ value }) => value === 'Ptemp').title, /temperature anomaly/i);

const sProducts = productsFor(manifest, 'TX2015', 'layer');
assert.deepEqual(sProducts.map(({ value }) => value), ['S', 'Stemp']);
assert.deepEqual(manifest.productDefinitions.Ptemp.suggestedColorScale, { min: -250, max: 250 });
assert.deepEqual(productsFor(manifest, 'TX2019_P', 'slice').map(({ value }) => value), ['P', 'Ptemp']);
assert.deepEqual(productsFor(manifest, 'TX2019_S', 'slice').map(({ value }) => value), ['S', 'Stemp']);

//van model wisselen houdt de soort vast: temperature blijft temperature
assert.equal(followProduct(sProducts, 'Ptemp', manifest.productDefinitions), 'Stemp');
assert.equal(followProduct(sProducts, 'P', manifest.productDefinitions), 'S');
assert.equal(followProduct(pProducts, 'Ptemp', manifest.productDefinitions), 'Ptemp');
assert.equal(followProduct(pProducts, 'votemap', manifest.productDefinitions), 'P', 'geen soortgenoot: de snelheid');
assert.equal(followProduct(pProducts, null, manifest.productDefinitions), 'P');

const loaded = await loadModelCatalog({ manifestUrl: '/data/manifest.json' }, async (url, options) => {
    assert.equal(url, '/data/manifest.json');
    assert.equal(options, undefined);
    return { ok: true, json: async () => manifest };
});

assert.equal(loaded, manifest);

console.log('Screen model catalog ok');

//de voorkeur: de snelheid, anders votemap
assert.equal(preferredProduct(productsFor(manifest, 'UU-P07', 'layer')), 'P');
assert.equal(preferredProduct(productsFor(manifest, 'TX2015', 'layer')), 'S');
assert.equal(preferredProduct([{ value: 'votemap' }]), 'votemap');
const votes = productsFor(manifest, 'P_Votes', 'layer').find((p) => p.value === 'votemap');
assert.ok(votes && votes.voteRange && Number.isInteger(votes.voteRange.min) && votes.voteRange.max > votes.voteRange.min, 'votemap geeft zijn stembereik mee');
assert.equal(preferredProduct([]), '');

//--- geïmporteerde modellen in de samengevoegde catalogus (imported_catalog.js)
const { importedCatalogEntry } = await import('../src/shared/tomo_backend/imported_catalog.js');
const { newImportedRecord } = await import('../src/shared/data/imported_models.js');
const { inspectD3intFile } = await import('../src/shared/tomo_backend/d3int_inspector.js');
const { gridFixture } = await import('./_d3int_fixtures.mjs');
const { MODEL_GROUPS, modelGroupOf, compareModels } = await import('../src/shared/tomo_backend/model_catalog.js');

const ownFile = gridFixture([361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1], [10, 20, 30]);
const ownRecord = newImportedRecord({
    label: 'my own', classification: 'S', separateLayer: false, voteRangeConfirmed: false,
    files: { slice: ownFile, layer: null }, descriptors: { slice: await inspectD3intFile(ownFile), layer: null },
});
const ownEntry = importedCatalogEntry(ownRecord);
const merged = { ...manifest, models: [ownEntry, ...manifest.models] };
const mergedLayer = modelsFor(merged, 'layer');

assert.equal(mergedLayer.length, modelsFor(manifest, 'layer').length + 1);
assert.deepEqual(mergedLayer.at(-1), { value: ownRecord.id, label: 'my own', scientific: ownEntry.scientific, catalogId: ownRecord.id, imported: true }, 'achteraan, met imported: true');
assert.ok(mergedLayer.slice(0, -1).every((option) => option.imported === false));
assert.deepEqual(productsFor(merged, ownRecord.id, 'layer').map(({ value }) => value), ['S']);
assert.equal(MODEL_GROUPS.length, 4);
assert.equal(modelGroupOf({ scientificStatus: 'imported' }).key, 'imported');
assert.equal(compareModels(ownEntry, manifest.models[0]), 1, 'geïmporteerd na elk catalogusmodel');
assert.equal(compareModels(manifest.models[0], ownEntry), -1);
