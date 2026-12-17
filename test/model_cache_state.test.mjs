import test from 'node:test';
import assert from 'node:assert/strict';

//de state trekt via stdimports de webpack-defines en Mithril mee; onder Node stubben we die
for (const k of ['__APP_VERSION__', '__BASE_PATH__', '__DEV_BUILD__', '__MONITORING__', '__BUGSINK_DSN__', '___FONT_AWESOME___', '__PLAUSIBLE_DOMAIN__', '__PLAUSIBLE_SCRIPT__',
    '__WASM_ARTIFACT_BASE__', '__WASM_DATA_BASE__', '__WASM_DATASET_RELEASE_ID__', '__WASM_MANIFEST_URL__', '__WASM_RELEASE_ID__', '__WASM_RUNTIME_BASE__']) {
    globalThis[k] ??= 'test';
}
globalThis.__WASM_RUNTIME_FILES__ = [{ path: 'd3int_browser.wasm', sizeBytes: 3 }];
globalThis.__WASM_DATA_PACKED__ = {};
globalThis.__WASM_DATA_SHUFFLED__ = [];
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);

const { manifest } = await import('./_backend.mjs');
const { catalog } = await import('../src/shared/tomo_backend/catalog_state.js');
const { modelCache, TOPOGRAPHY, RUNTIME } = await import('../src/shared/data/model_cache_state.js');

//een Cache-API-achtige opslag in geheugen, als globalThis.caches
function installStore(initial) {
    const items = new Map(Object.entries(initial).map(([url, bytes]) => [url, Uint8Array.from(bytes)]));
    const store = {
        async match(url) { return items.has(url) ? new Response(items.get(url).slice()) : undefined; },
        async put(url, response) { items.set(url, new Uint8Array(await response.arrayBuffer())); },
        async delete(url) { return items.delete(url); },
    };
    globalThis.caches = { open: async () => store };
    return items;
}

test('load: de topografie en de compute engine gaan mee naar de worker, ook als ze al in de opslag staan', async () => {
    catalog.manifest = manifest;
    const url = (name) => modelCache.files('UU-P07').concat(modelCache.files(TOPOGRAPHY), modelCache.files(RUNTIME)).find((f) => f.name === name).url;
    const items = installStore({ [url('P07.bin')]: [2], [url('f.UU-P07')]: [3], [url('topo4c.bin')]: [4], [url('d3int_browser.wasm')]: [5] });
    const fetched = [];
    globalThis.fetch = async (u) => { fetched.push(u); throw new Error(`unexpected download of ${u}`); };

    //alles staat er al: de items komen op 'ready'
    for (const id of [RUNTIME, TOPOGRAPHY, 'UU-P07']) await modelCache.load(id, null);
    assert.equal(modelCache.get(TOPOGRAPHY).status, 'ready');

    //een slice: model, metadata én topografie, zonder de compute engine die de worker al heeft
    const slice = await modelCache.load('UU-P07', 'slice');
    assert.deepEqual(Object.keys(slice).sort(), [url('P07.bin'), url('f.UU-P07'), url('topo4c.bin')].sort());
    assert.deepEqual([...new Uint8Array(slice[url('topo4c.bin')])], [4]);

    //een layer heeft geen topografie nodig; met `runtime` gaat de compute engine mee
    const layer = await modelCache.load('UU-P07', 'layer', { runtime: true });
    assert.deepEqual(Object.keys(layer).sort(), [url('P07.bin'), url('f.UU-P07'), url('d3int_browser.wasm')].sort());

    assert.deepEqual(fetched, [], 'niets is van de server gehaald');
    assert.equal(items.size, 4);

    //wat de worker nog vasthoudt wordt niet gelezen en komt als null terug, zodat het op zijn lijst blijft
    const held = new Set([url('P07.bin'), url('f.UU-P07')]);
    const next = await modelCache.load('UU-P07', 'slice', { held: (u) => held.has(u) });
    assert.deepEqual(Object.keys(next).sort(), [url('P07.bin'), url('f.UU-P07'), url('topo4c.bin')].sort());
    assert.equal(next[url('P07.bin')], null);
    assert.equal(next[url('f.UU-P07')], null);
    assert.deepEqual([...new Uint8Array(next[url('topo4c.bin')])], [4]);
});

//--- geïmporteerde modellen: altijd 'ready', geen eigen bestanden, load haalt alleen de onderdelen
const { setAdapter, memoryAdapter } = await import('../src/shared/store/db.js');
const { importedModels } = await import('../src/shared/data/imported_models_state.js');
const { inspectD3intFile } = await import('../src/shared/tomo_backend/d3int_inspector.js');
const { gridFixture } = await import('./_d3int_fixtures.mjs');

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('geïmporteerd model: in catalog.models met imported, ready zonder download, load geeft alleen de topografie', async () => {
    setAdapter(memoryAdapter());
    //één catalogusmodel (voor de url van de topografie), waarvan niets in de opslag staat
    catalog.manifest = { ...manifest, models: manifest.models.filter((entry) => entry.id === 'UU-P07') };
    importedModels.forgetAll();
    const url = (name) => modelCache.files('UU-P07').concat(modelCache.files(TOPOGRAPHY), modelCache.files(RUNTIME)).find((f) => f.name === name).url;
    const items = installStore({ [url('topo4c.bin')]: [4], [url('d3int_browser.wasm')]: [5] });
    globalThis.fetch = async (u) => { throw new Error(`unexpected download of ${u}`); };

    const file = gridFixture([361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1], [10, 20, 30]);
    const record = await importedModels.add({
        label: 'own P', classification: 'P', separateLayer: false, voteRangeConfirmed: false,
        files: { slice: file, layer: null }, descriptors: { slice: await inspectD3intFile(file), layer: null },
    });
    assert.equal(record.persistent, true);
    assert.ok(items.has(`imported/${record.id}/model.bin`), 'de bytes staan in de modelopslag');
    assert.equal(catalog.isImported(record.id), true);

    const layerModels = catalog.models('layer');
    assert.deepEqual(layerModels.map((m) => [m.value, m.imported]), [['UU-P07', false], [record.id, true]]);
    assert.equal(catalog.depthRange(record.id).max, 30);
    assert.equal(catalog.view().models.length, 2);
    assert.equal(catalog.manifest.models.length, 1, 'het manifest zelf blijft zuiver');

    //ready zonder bestanden; de catalogusmodellen en onderdelen worden gecontroleerd
    modelCache.forgetAll();
    const own = modelCache.get(record.id);
    assert.equal(own.status, 'ready');
    assert.equal(own.imported, true);
    assert.equal(own.persistent, true);
    assert.equal(own.bytes, file.size);
    assert.deepEqual(modelCache.files(record.id), []);
    for (const id of [RUNTIME, TOPOGRAPHY, 'UU-P07']) modelCache.get(id);
    await settle();
    assert.equal(modelCache.get('UU-P07').status, 'missing');
    assert.equal(modelCache.readiness('layer'), 'ready', 'alleen het geïmporteerde model plus de onderdelen');
    assert.equal(modelCache.withAvailability(layerModels).map((m) => m.group)[0], 'available');
    assert.equal(modelCache.withAvailability(layerModels)[0].value, record.id);
    assert.equal(modelCache.downloadState(record.id), null, 'niets te downloaden');

    //een slice: alleen de topografie, met `runtime` ook de compute engine; een layer niets
    const slice = await modelCache.load(record.id, 'slice');
    assert.deepEqual(Object.keys(slice), [url('topo4c.bin')]);
    assert.deepEqual([...new Uint8Array(slice[url('topo4c.bin')])], [4]);
    const withRuntime = await modelCache.load(record.id, 'slice', { runtime: true });
    assert.deepEqual(Object.keys(withRuntime).sort(), [url('d3int_browser.wasm'), url('topo4c.bin')].sort());
    assert.deepEqual(Object.keys(await modelCache.load(record.id, 'layer')), []);
    const held = await modelCache.load(record.id, 'slice', { held: (u) => u === url('topo4c.bin') });
    assert.equal(held[url('topo4c.bin')], null);
    assert.equal(items.size, 3, 'niets bijgekomen');

    //het transport naar de worker, met de Blob uit de opslag
    const payload = await importedModels.transport(record.id);
    assert.equal(payload.modes.slice.file.size, file.size);
    assert.equal(payload.label, 'own P');

    //verwijderen via modelCache.remove: record en bytes weg, uit de catalogus
    await modelCache.remove(record.id);
    assert.equal(catalog.isImported(record.id), false);
    assert.equal(items.has(`imported/${record.id}/model.bin`), false);
    assert.deepEqual(catalog.models('layer').map((m) => m.value), ['UU-P07']);
    assert.equal(modelCache.readiness('layer'), 'none');
});

test('zonder Cache API blijft een geïmporteerd model voor deze sessie: persistent false, toch ready', async () => {
    setAdapter(memoryAdapter());
    importedModels.forgetAll();
    delete globalThis.caches;
    const file = gridFixture([361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1], [10, 20, 30]);
    const record = await importedModels.add({
        label: 'session only', classification: 'S', separateLayer: false, voteRangeConfirmed: false,
        files: { slice: file, layer: null }, descriptors: { slice: await inspectD3intFile(file), layer: null },
    });
    assert.equal(record.persistent, false);
    assert.equal(modelCache.get(record.id).status, 'ready');
    assert.equal(modelCache.get(record.id).persistent, false);
    assert.equal((await importedModels.transport(record.id)).modes.layer.file.size, file.size);
    await importedModels.remove(record.id);
    assert.deepEqual(importedModels.list, []);
});
