// Opslag van geïmporteerde modellen: bytes in een nagemaakte Cache API, records op de geheugenadapter,
// zonder Cache API alleen in geheugen, en de weg naar de worker (runtimeModel + sessionTransportPayload).
import test from 'node:test';
import assert from 'node:assert/strict';

import { setAdapter, memoryAdapter, db } from '../src/shared/store/db.js';
import { inspectD3intFile } from '../src/shared/tomo_backend/d3int_inspector.js';
import { sessionTransportPayload } from '../src/shared/tomo_backend/session_transport.js';
import { IMPORTED_ID, IMPORTED_STORE, newImportedId, newImportedRecord, listImported, putImported, removeImported, clearImported, blobFor, runtimeModel, labelFromFilename, descriptorFor }
    from '../src/shared/data/imported_models.js';
import { asciiFixture, binaryFixture } from './_d3int_fixtures.mjs';

//een Cache-API-achtige opslag in geheugen; `retain: false` doet als Safari in privémodus (ja zeggen, niets bewaren)
function fakeStore({ retain = true } = {}) {
    const items = new Map();
    return {
        items,
        async match(url) { return items.has(url) ? new Response(items.get(url).slice()) : undefined; },
        async put(url, response) { if (retain) items.set(url, new Uint8Array(await response.arrayBuffer())); },
        async delete(url) { return items.delete(url); },
    };
}

async function fixtureInput({ label = 'My model', classification = 'P', separateLayer = false, voteRangeConfirmed = false, binary = false } = {}) {
    const slice = binary ? binaryFixture({ name: 'My_model.bin' }) : asciiFixture({ name: 'My_model.asc' });
    const layer = separateLayer ? binaryFixture({ name: 'layer.bin' }) : null;
    return {
        label, classification, separateLayer, voteRangeConfirmed,
        files: { slice, layer },
        descriptors: { slice: await inspectD3intFile(slice), layer: layer ? await inspectD3intFile(layer) : null },
    };
}

test('id-vorm en label uit de bestandsnaam', () => {
    const first = newImportedId(1000);
    const second = newImportedId(1000);
    assert.match(first, IMPORTED_ID);
    assert.notEqual(first, second, 'dezelfde milliseconde geeft toch een ander id');
    assert.equal(labelFromFilename('C:\\models\\REVEAL_p.asc'), 'REVEAL_p');
    assert.equal(labelFromFilename('x/my model.bin'), 'my model');
});

test('newImportedRecord: velden, urls, controle op de validatie', async () => {
    const input = await fixtureInput({ label: '  spaced   label\n ' });
    const record = newImportedRecord(input, 1700000000000);
    assert.equal(record.id, 'session-model-1700000000000');
    assert.equal(record.label, 'spaced label');
    assert.equal(record.classification, 'P');
    assert.equal(record.separateLayer, false);
    assert.deepEqual(record.files, { slice: { url: `imported/${record.id}/model.bin`, bytes: input.files.slice.size, name: 'My_model.asc' }, layer: null });
    assert.equal(record.descriptors.layer, null);
    assert.equal(descriptorFor(record, 'layer'), record.descriptors.slice, 'layer valt terug op slice');
    assert.equal(record.importedAt, 1700000000000);
    assert.equal(record.persistent, false);

    assert.equal(newImportedRecord({ ...input, label: '' }).label, 'My_model', 'zonder label de bestandsnaam');
    assert.throws(() => newImportedRecord({ ...input, classification: 'Ptemp' }), /P, S or vote map/);
    assert.throws(() => newImportedRecord({ ...input, descriptors: { slice: { ...input.descriptors.slice, sizeBytes: 1 } } }), /does not match its validation/);
    assert.throws(() => newImportedRecord({ ...input, separateLayer: true }), /layer file has not been validated/);

    const separate = newImportedRecord(await fixtureInput({ separateLayer: true }));
    assert.equal(separate.files.layer.url, `imported/${separate.id}/layer.bin`);
    assert.equal(separate.files.layer.name, 'layer.bin');
});

test('opslaan, lezen en verwijderen met Cache API: persistent, Blob met de juiste grootte', async () => {
    setAdapter(memoryAdapter());
    const store = fakeStore();
    const input = await fixtureInput({ binary: true });
    const record = newImportedRecord(input);

    const stored = await putImported(record, input.files, { store });
    assert.equal(stored.persistent, true);
    assert.equal(store.items.size, 1);
    assert.ok(store.items.has(record.files.slice.url));
    assert.deepEqual((await db().all(IMPORTED_STORE)).map((r) => r.id), [record.id]);

    const list = await listImported();
    assert.equal(list.length, 1);
    assert.equal(list[0].persistent, true);

    const blob = await blobFor(stored, 'slice', { store });
    assert.equal(blob.size, input.descriptors.slice.sizeBytes);
    assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), new Uint8Array(await input.files.slice.arrayBuffer()));
    const layerBlob = await blobFor(stored, 'layer', { store });
    assert.equal(layerBlob.size, blob.size, 'layer valt terug op het slice-bestand');

    await removeImported(record.id, { store });
    assert.equal(store.items.size, 0);
    assert.deepEqual(await listImported(), []);
    await assert.rejects(blobFor(stored, 'slice', { store }), (error) => error.code === 'model-missing');
});

test('apart layerbestand: twee urls, twee descriptors', async () => {
    setAdapter(memoryAdapter());
    const store = fakeStore();
    const input = await fixtureInput({ separateLayer: true });
    const stored = await putImported(newImportedRecord(input), input.files, { store });
    assert.equal(store.items.size, 2);
    assert.equal((await blobFor(stored, 'layer', { store })).size, input.files.layer.size);
    assert.equal((await blobFor(stored, 'slice', { store })).size, input.files.slice.size);
    await removeImported(stored.id, { store });
    assert.equal(store.items.size, 0);
});

test('zonder Cache API (of een opslag die niets bewaart): persistent false, alleen in geheugen, toch bruikbaar', async () => {
    setAdapter(memoryAdapter());
    const input = await fixtureInput();

    const none = await putImported(newImportedRecord(input), input.files, { store: null });
    assert.equal(none.persistent, false);
    assert.deepEqual(await db().all(IMPORTED_STORE), [], 'geen record in de database zonder bytes');
    assert.deepEqual((await listImported()).map((r) => r.id), [none.id]);
    assert.equal((await blobFor(none, 'slice', { store: null })).size, input.files.slice.size);

    const leaky = fakeStore({ retain: false });
    const notRetained = await putImported(newImportedRecord(await fixtureInput()), input.files, { store: leaky });
    assert.equal(notRetained.persistent, false);
    assert.equal((await blobFor(notRetained, 'slice', { store: leaky })).size, input.files.slice.size);

    await removeImported(none.id, { store: null });
    await removeImported(notRetained.id, { store: leaky });
    assert.deepEqual(await listImported(), []);

    //clearImported: records weg, ook die van het geheugen
    await putImported(newImportedRecord(await fixtureInput()), input.files, { store: null });
    await putImported(newImportedRecord(await fixtureInput()), input.files, { store: fakeStore() });
    assert.equal((await listImported()).length, 2);
    await clearImported();
    assert.deepEqual(await listImported(), []);
});

test('runtimeModel + sessionTransportPayload geven een geldige payload voor de worker', async () => {
    setAdapter(memoryAdapter());
    const store = fakeStore();
    const input = await fixtureInput({ binary: true, label: 'REVEAL test' });
    const stored = await putImported(newImportedRecord(input), input.files, { store });

    const model = await runtimeModel(stored, { store });
    assert.equal(model.source, 'session-upload');
    assert.equal(model.scientificStatus, 'unproven');
    assert.equal(model.files.layer, model.files.slice);
    assert.equal(model.runtimeMetadata.slice.mode, 'slice');
    assert.equal(model.runtimeMetadata.layer.mode, 'layer');

    const payload = sessionTransportPayload(model, { dataBase: '/hades/wasm-data/' });
    assert.match(payload.id, /^session-model-[1-9][0-9]*$/);
    assert.equal(payload.label, 'REVEAL test');
    assert.equal(payload.classification, 'P');
    assert.equal(payload.modes.slice.file.size, input.descriptors.slice.sizeBytes);
    assert.equal(payload.modes.layer.file.size, input.descriptors.slice.sizeBytes);
    assert.equal(payload.modes.slice.metadataVirtualPath, `/work/Tomo_plot/F.files_Web/f.${stored.id}`);
    assert.equal(payload.modes.slice.modelVirtualPath, `/models/session/${stored.id}/model.d3int`);
    assert.equal(payload.modes.layer.modelVirtualPath, `/models/session/${stored.id}/model.d3int`);
    assert.equal(payload.modes.slice.d3intHeader.length, 2);
    assert.ok(payload.modes.slice.d3intHeader.every((line) => typeof line === 'string'));
    assert.equal(payload.modes.slice.d3intHeader[0], '2 2 2 1 1 -1 -1 0 0 90 1 1');
    assert.match(payload.modes.slice.metadataText, /^TOMO_TYPE=P$/m);
    assert.equal(payload.topography.url, '/hades/wasm-data/P/data/topo4c.bin');
    assert.deepEqual(payload.modes.slice.capabilities, { products: ['data'], waves: ['P'] });

    //een votemap zonder bevestigd bereik komt niet door het transport
    const votes = await fixtureInput({ classification: 'votemap' });
    const voteRecord = await putImported(newImportedRecord(votes), votes.files, { store });
    await assert.rejects(runtimeModel(voteRecord, { store }).then((m) => sessionTransportPayload(m, { dataBase: '/d' })), /vote range/);
});
