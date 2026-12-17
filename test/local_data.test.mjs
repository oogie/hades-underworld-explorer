// Wat er lokaal staat (About) en het wissen ervan, op de geheugenadapter met een nagemaakte Cache API.
import test from 'node:test';
import assert from 'node:assert/strict';

import { setAdapter, memoryAdapter, db } from '../src/shared/store/db.js';
import { newCreation, saveCreation, listCreations } from '../src/shared/store/creations.js';
import { putBlob } from '../src/shared/store/blobs.js';
import { modelFiles } from '../src/shared/data/model_cache.js';
import { localDataSummary, clearModels, clearCreations } from '../src/shared/store/local_data.js';
import { newImportedRecord, putImported, clearImported } from '../src/shared/data/imported_models.js';
import { inspectD3intFile } from '../src/shared/tomo_backend/d3int_inspector.js';
import { gridFixture } from './_d3int_fixtures.mjs';
import { manifest } from './_backend.mjs';

const BASE = '/hades/data/data-x';

function fakeStore(urls) {
    const items = new Set(urls);
    return { async match(url) { return items.has(url) ? new Response('x') : undefined; } };
}

test('localDataSummary: modellen waarvan iets in de opslag staat, creaties per soort', async () => {
    setAdapter(memoryAdapter());
    const spec = { params: { model: 'UU-P07' } };
    await saveCreation(newCreation({ kind: 'layer', spec }));
    await saveCreation(newCreation({ kind: 'layer', spec }));
    await saveCreation(newCreation({ kind: 'slice', spec }));

    //UU-P07 compleet, van GLAD-M25 alleen het eerste bestand
    const uuFiles = modelFiles(manifest, 'UU-P07', BASE);
    const gladFirst = modelFiles(manifest, 'GLAD-M25', BASE)[0];
    const urls = [...uuFiles.map((f) => f.url), gladFirst.url];
    const expectedBytes = uuFiles.reduce((sum, f) => sum + f.bytes, 0) + gladFirst.bytes;

    const summary = await localDataSummary(manifest, BASE, { store: fakeStore(urls) });
    assert.deepEqual(summary, { models: 2, modelBytes: expectedBytes, layers: 2, layerBytes: 0, slices: 1, sliceBytes: 0 });
    assert.ok(expectedBytes > 0);
    assert.equal((await localDataSummary(manifest, BASE, { store: null })).models, 0);
    assert.equal((await localDataSummary(null, BASE, { store: null })).models, 0);

    //een geïmporteerd model telt altijd mee, met zijn bestandsgrootte
    const own = gridFixture([361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1], [10, 20, 30]);
    const record = newImportedRecord({
        label: 'own', classification: 'P', separateLayer: false, voteRangeConfirmed: false,
        files: { slice: own, layer: null }, descriptors: { slice: await inspectD3intFile(own), layer: null },
    });
    await putImported(record, { slice: own }, { store: { async put() {}, async match() { return new Response('x'); }, async delete() {} } });
    const withOwn = await localDataSummary(manifest, BASE, { store: fakeStore(urls) });
    assert.equal(withOwn.models, 3);
    assert.equal(withOwn.modelBytes, expectedBytes + own.size);
    await clearImported();
});

test('clearCreations per soort neemt de blobs mee, clearModels wist de modelopslag', async () => {
    setAdapter(memoryAdapter());
    const layer = newCreation({ kind: 'layer', spec: {} });
    layer.frames = [{ index: 0, psBlobId: 'ps-l', thumbBlobId: 'th-l' }];
    const slice = newCreation({ kind: 'slice', spec: {} });
    slice.frames = [{ index: 0, psBlobId: 'ps-s', thumbBlobId: 'th-s' }];
    await saveCreation(layer);
    await saveCreation(slice);
    for (const id of ['ps-l', 'th-l', 'ps-s', 'th-s']) await putBlob(new TextEncoder().encode('x'), 'application/postscript', id);

    const before = await localDataSummary(null, BASE);
    assert.equal(before.layerBytes, 2, 'ps + thumb van de layer');
    assert.equal(before.sliceBytes, 2);

    await clearCreations('layer');
    assert.deepEqual((await listCreations()).map((c) => c.kind), ['slice']);
    assert.deepEqual((await db().all('blobs')).map((b) => b.id).sort(), ['ps-s', 'th-s']);

    await clearCreations();
    assert.deepEqual(await listCreations(), []);
    assert.deepEqual(await db().all('blobs'), []);

    const deleted = [];
    await clearModels({ cachesImpl: { delete: async (name) => { deleted.push(name); return true; } } });
    assert.deepEqual(deleted, ['hades-models']);
});
