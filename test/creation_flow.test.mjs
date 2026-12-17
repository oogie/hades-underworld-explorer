import test from 'node:test';
import assert from 'node:assert/strict';

//de flow trekt via stdimports de webpack-defines en Mithril mee; onder Node stubben we die
for (const k of ['__APP_VERSION__', '__BASE_PATH__', '__DEV_BUILD__', '__MONITORING__', '__BUGSINK_DSN__', '___FONT_AWESOME___', '__PLAUSIBLE_DOMAIN__', '__PLAUSIBLE_SCRIPT__',
    '__WASM_ARTIFACT_BASE__', '__WASM_DATA_BASE__', '__WASM_DATASET_RELEASE_ID__', '__WASM_MANIFEST_URL__', '__WASM_RELEASE_ID__', '__WASM_RUNTIME_BASE__']) {
    globalThis[k] ??= 'test';
}
globalThis.__WASM_RUNTIME_FILES__ = [];
globalThis.__WASM_DATA_PACKED__ = {};
globalThis.__WASM_DATA_SHUFFLED__ = [];
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);

const { createWorkbenchState, forgetModels } = await import('../src/shared/workbench/workbench_state.js');
const { manifest } = await import('./_backend.mjs');
const { catalog } = await import('../src/shared/tomo_backend/catalog_state.js');
const { modelDefs } = await import('../src/shared/params/common.js');
const { createCreationFlow } = await import('../src/shared/workbench/creation_flow.js');
const { setAdapter, memoryAdapter } = await import('../src/shared/store/db.js');
const { getCreation, listCreations, saveCreation, newCreation } = await import('../src/shared/store/creations.js');
const { JobError } = await import('../src/shared/jobs/plot.js');
const { listNotices, dismissNotice } = await import('../src/shared/jobs/creation_notices.js');
const { resetSharedBackend } = await import('../src/shared/tomo_backend/backend_instance.js');


const ops = (n) => Array.from({ length: n }, (_, i) => ({ label: `l${i}`, name: `${i}.ps`, caption: `${i} km`, job: { i } }));

//met `gate` wacht het rekenwerk tot de test hem opent (een creatie die "loopt")
function fakeBackend(gate = null) {
    return {
        async run(batch, { onBatchProgress, signal }) {
            if (gate) await gate;
            onBatchProgress?.({ index: 1, total: batch.length, phase: 'done' });
            if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
            return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array([1, 2, 3]) })), failures: [] };
        },
    };
}

const fakeConverter = {
    async convert({ postscript }) { return { output: new Uint8Array(postscript.byteLength + 1) }; },
};

//een kaal werkblad: geen parameterdefinities, dus altijd geldig; de flow krijgt nepbackend en -converter
function workbench({ buildJobs = () => ops(2), kind = 'layer', gate = null, createBackend = () => fakeBackend(gate) } = {}) {
    const state = createWorkbenchState({ kind, defs: [] });
    state.reset();
    state.ui.result = null;
    state.ui.resultKey = null;
    state.ui.historyVersion = 0;
    const flow = createCreationFlow(state, { buildJobs, createBackend, converter: fakeConverter, inputs: async () => null });
    return { state, flow };
}

//schone opslag, meldingen en rekenworker (die is er één voor alle werkbladen)
function setup(options = {}) {
    setAdapter(memoryAdapter());
    resetSharedBackend();
    for (const notice of listNotices()) dismissNotice(notice.id);
    return workbench(options);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));


test('create: een JobError uit de jobopbouw wordt de melding, zonder te starten', async () => {
    const { state, flow } = setup({ buildJobs: () => { throw new JobError('Pick a model first.'); } });
    await flow.create();
    assert.equal(state.ui.createError, 'Pick a model first.');
    assert.equal(state.ui.busy, false);
    assert.equal((await listCreations()).length, 0);
});

test('create: maakt, toont het resultaat en ververst de history', async () => {
    const { state, flow } = setup();
    const done = flow.create();
    assert.equal(state.ui.busy, true);
    assert.equal(state.ui.tab, 'result');
    await done;

    assert.equal(state.ui.busy, false);
    assert.equal(state.ui.abort, null);
    assert.equal(state.ui.result?.status, 'done');
    assert.equal(state.ui.result.frames.length, 2);
    assert.ok(state.ui.historyVersion >= 2, 'bij opslaan en bij afronden');
    assert.equal((await listCreations()).length, 1);
    assert.equal(state.matchesResult(), true);
    assert.equal(state.ui.running, null);
    assert.equal(listNotices().length, 1, 'de melding onderaan het scherm');
    assert.equal(listNotices()[0].creation.id, state.ui.result.id);
});

test('create na een mislukte creatie met dezelfde instellingen vervangt die (restart)', async () => {
    const { state, flow } = setup();
    const failed = newCreation({ kind: 'layer', spec: structuredClone(state.spec), jobs: [] });
    failed.status = 'error';
    failed.error = 'boom';
    await saveCreation(failed);
    state.setResult(failed);
    assert.equal(state.restartId(), failed.id);

    await flow.create();
    assert.ok(!(await getCreation(failed.id)), 'de mislukte is weg');
    const list = await listCreations();
    assert.equal(list.length, 1);
    assert.equal(list[0].status, 'done');
});

test('restore: zet de creatie in de viewer; nog eens maakt de selectie leeg', async () => {
    const { state, flow } = setup();
    await flow.create();
    const creation = state.ui.result;
    state.setResult(null);
    state.ui.tab = 'position';
    state.ui.frame = 1;

    flow.restore(creation);
    assert.equal(state.ui.result?.id, creation.id);
    assert.equal(state.ui.tab, 'result');
    assert.equal(state.ui.frame, 0);

    flow.restore(creation);
    assert.equal(state.ui.result, null);
});

test('restore terwijl er een creatie loopt: de andere komt in beeld, de lopende gaat door en meldt zich', async () => {
    let open;
    const { state, flow } = setup({ gate: new Promise((resolve) => { open = resolve; }) });
    const earlier = newCreation({ kind: 'layer', spec: structuredClone(state.spec), jobs: [] });
    earlier.status = 'done';
    await saveCreation(earlier);

    const done = flow.create();
    while (!state.ui.running) await settle();
    const running = state.ui.running;
    assert.equal(state.ui.result?.id, running.id, 'de lopende staat eerst in de viewer');

    flow.restore(running);
    assert.equal(state.ui.result?.id, running.id, 'de lopende zelf is niet weg te klikken');
    flow.restore(earlier);
    assert.equal(state.ui.result?.id, earlier.id, 'een andere kaart komt wel in beeld');

    open();
    await done;
    assert.equal(state.ui.busy, false);
    assert.equal(state.ui.running, null);
    assert.equal(running.status, 'done');
    assert.equal(state.ui.result?.id, earlier.id, 'de klaar gekomen creatie dringt zich niet op');
    assert.equal(listNotices().at(-1)?.creation.id, running.id, 'maar meldt zich wel');
});

//een werkblad "in beeld": reveal.js kijkt naar document en window
function withWorkbenchInView(run) {
    const saved = { document: globalThis.document, window: globalThis.window };
    globalThis.document = { visibilityState: 'visible', querySelector: () => ({ getBoundingClientRect: () => ({ top: 10, bottom: 400 }) }) };
    globalThis.window = { innerHeight: 800 };
    return run().finally(() => Object.assign(globalThis, saved));
}

test('werkblad in beeld: geen melding als de klaar gekomen creatie zelf in de viewer staat', () => withWorkbenchInView(async () => {
    const { flow } = setup();
    await flow.create();
    assert.equal(listNotices().length, 0);
}));

test('werkblad in beeld met een andere creatie in de viewer: de klaar gekomen creatie meldt zich wel', () => withWorkbenchInView(async () => {
    let open;
    const { state, flow } = setup({ gate: new Promise((resolve) => { open = resolve; }) });
    const earlier = newCreation({ kind: 'layer', spec: structuredClone(state.spec), jobs: [] });
    earlier.status = 'done';
    await saveCreation(earlier);

    const done = flow.create();
    while (!state.ui.running) await settle();
    const running = state.ui.running;
    flow.restore(earlier);
    open();
    await done;
    assert.equal(state.ui.result?.id, earlier.id);
    assert.equal(listNotices().length, 1);
    assert.equal(listNotices()[0].creation.id, running.id);
}));

test('een afgebroken creatie meldt zich niet', async () => {
    let open;
    const { state, flow } = setup({ gate: new Promise((resolve) => { open = resolve; }) });
    const done = flow.create();
    while (!state.ui.running) await settle();
    flow.cancel();
    open();
    await done;
    assert.equal(state.ui.result?.status, 'cancelled');
    assert.equal(listNotices().length, 0);
});

test('remove: haalt de creatie uit de opslag en uit de viewer', async () => {
    const { state, flow } = setup();
    await flow.create();
    const creation = state.ui.result;
    const version = state.ui.historyVersion;

    await flow.remove(creation);
    assert.ok(!(await getCreation(creation.id)));
    assert.equal(state.ui.result, null);
    assert.equal(state.ui.historyVersion, version + 1);
});

test('state.show: instellingen terug, resultaat in de viewer bij het eerste frame', async () => {
    const { state, flow } = setup();
    await flow.create();
    const creation = state.ui.result;
    state.setResult(null);
    state.ui.frame = 3;
    state.ui.createError = 'old';
    state.ui.tab = 'position';

    state.show(creation);
    assert.equal(state.ui.result?.id, creation.id);
    assert.equal(state.ui.frame, 0);
    assert.equal(state.ui.tab, 'result');
    assert.equal(state.ui.createError, '');
});

test('state.markDrawn: "new …" uit tot de vorm of de kaartstand verandert; parameters tellen niet', () => {
    const { state } = setup();
    state.update({ geometry: { lat: 1, lng: 2 }, mapView: { center: [20, 10], zoom: 2 } });
    assert.equal(state.isDrawn(), false);
    state.markDrawn();
    assert.equal(state.isDrawn(), true);

    state.update({ params: { ...state.spec.params, x: 1 } });
    assert.equal(state.isDrawn(), true, 'parameters laten de knop uit');
    state.update({ mapView: { center: [20.0001, 10], zoom: 2.001 } }, { redraw: false });
    assert.equal(state.isDrawn(), true, 'een fractie verschil in de kaartstand telt niet');

    state.update({ mapView: { center: [21, 10], zoom: 2 } }, { redraw: false });
    assert.equal(state.isDrawn(), false, 'de kaart bewoog');
    assert.equal(state.ui.drawnKey, null);

    state.markDrawn();
    state.update({ geometry: { lat: 1, lng: 3 } });
    assert.equal(state.isDrawn(), false, 'de vorm veranderde');
});


test('één rekenworker: zolang Layers een creatie heeft lopen kan Slices er geen starten, daarna wel', async () => {
    let made = 0;
    let open;
    const gate = new Promise((resolve) => { open = resolve; });
    const layers = setup({ gate, createBackend: () => { made += 1; return fakeBackend(gate); } });
    const slices = workbench({ kind: 'slice', buildJobs: () => ops(1), createBackend: () => { made += 1; return fakeBackend(); } });

    const running = layers.flow.create();
    assert.equal(layers.flow.blockedBy(), null, 'de eigen creatie blokkeert niet');
    assert.equal(slices.flow.blockedBy(), 'layer');
    await slices.flow.create();
    assert.equal(slices.state.ui.busy, false, 'niet gestart');
    assert.equal((await listCreations('slice')).length, 0);

    open();
    await running;
    assert.equal(slices.flow.blockedBy(), null);
    await slices.flow.create();
    assert.equal(slices.state.ui.result?.status, 'done');
    assert.equal(made, 1, 'beide werkbladen gebruiken dezelfde backend');
});

test('één rekenworker: een cancel geeft hem vrij voor het andere werkblad', async () => {
    const gate = new Promise(() => {});   //gaat nooit open
    const layers = setup({ gate });
    const slices = workbench({ kind: 'slice', buildJobs: () => ops(1) });

    const running = layers.flow.create();
    assert.equal(slices.flow.blockedBy(), 'layer');
    layers.flow.cancel();
    await running;
    assert.equal(layers.state.ui.result?.status, 'cancelled');
    assert.equal(slices.flow.blockedBy(), null);
});

test('forgetModels: een verwijderd model maakt plaats voor de default, of voor wat er nog staat', async () => {
    setAdapter(memoryAdapter());
    catalog.manifest = manifest;
    const state = createWorkbenchState({ kind: 'layer', defs: modelDefs });
    state.reset();
    const other = catalog.models('layer').find((m) => m.value !== 'UU-P07').value;

    state.ensureParams((params) => catalog.selectModel(params, other, 'layer'));
    assert.equal(state.spec.params.model, other);
    forgetModels((id) => id === 'UU-P07');
    assert.equal(state.spec.params.model, other, 'een ander model verwijderd: niets verandert');

    forgetModels((id) => id === other, () => ['UU-P07', other]);
    assert.equal(state.spec.params.model, 'UU-P07', 'de default staat er nog: terug naar de default');
    assert.ok(state.spec.params.product, 'het product volgt mee');

    const third = catalog.models('layer').map((m) => m.value).find((id) => id !== 'UU-P07' && id !== other);
    forgetModels((id) => id === 'UU-P07', () => [third]);
    assert.equal(state.spec.params.model, third, 'de default zelf weg: het eerste model dat er nog staat');

    forgetModels(() => true);
    assert.equal(state.spec.params.model, 'UU-P07', 'alles weg: de default');
    catalog.manifest = null;
});


//importSettings: een instellingenbestand overnemen en meteen maken (settings_file.js keurt het bestand zelf)
test('importSettings: neemt de spec over en maakt meteen', async () => {
    const { state, flow } = setup();
    catalog.manifest = manifest;
    const model = catalog.models('layer')[0].value;
    const result = await flow.importSettings({ params: { model }, depth: { values: [650] }, geometry: { lat: 10, lng: 20, a: 30, b: 15, rotation: 0 } });
    assert.equal(result.status, 'created');
    assert.equal(state.spec.params.model, model);
    assert.deepEqual(state.spec.depth.values, [650]);
    assert.equal(state.spec.geometry.lat, 10);
    assert.equal(state.ui.result?.status, 'done');
    catalog.manifest = null;
});

test('importSettings: een onbekend model wordt geweigerd zonder iets over te nemen', async () => {
    const { state, flow } = setup();
    catalog.manifest = manifest;
    const before = structuredClone(state.spec);
    const result = await flow.importSettings({ params: { model: 'NOPE-99' }, depth: { values: [650] } });
    assert.equal(result.status, 'model');
    assert.match(result.message, /NOPE-99/);
    assert.deepEqual(state.spec, before);
    assert.equal((await listCreations()).length, 0);
    catalog.manifest = null;
});

test('importSettings: terwijl er een creatie loopt wordt wel overgenomen, niet gemaakt', async () => {
    let open;
    const { state, flow } = setup({ gate: new Promise((resolve) => { open = resolve; }) });
    const running = flow.create();
    while (!state.ui.running) await settle();
    const result = await flow.importSettings({ params: {}, depth: { values: [123] } });
    assert.equal(result.status, 'busy');
    assert.deepEqual(state.spec.depth.values, [123]);
    open();
    await running;
    assert.equal((await listCreations()).length, 1);
});


//--- geïmporteerde modellen: de job-builders zien ze via catalog.view(), de worker krijgt ze als sessionModel
const { importedModels } = await import('../src/shared/data/imported_models_state.js');
const { inspectD3intFile } = await import('../src/shared/tomo_backend/d3int_inspector.js');
const { gridFixture } = await import('./_d3int_fixtures.mjs');

//een geïmporteerd P-model in deze "browser" (zonder Cache API: alleen in het geheugen van de sessie)
async function importModel(label = 'own P') {
    delete globalThis.caches;
    const file = gridFixture([361, 181, 3, 1, 1, -180, -90, 0, 0, 90, 1, 1], [10, 20, 30]);
    return importedModels.add({
        label, classification: 'P', separateLayer: false, voteRangeConfirmed: false,
        files: { slice: file, layer: null }, descriptors: { slice: await inspectD3intFile(file), layer: null },
    });
}

//een backend die onthoudt wat hij per run meekreeg
function recordingBackend(runs) {
    return {
        async run(batch, options) {
            runs.push(options);
            options.onBatchProgress?.({ index: 1, total: batch.length, phase: 'done' });
            return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array([1]) })), failures: [] };
        },
    };
}

test('create met een geïmporteerd model: buildJobs ziet het item, de worker krijgt sessionModel, de creatie het label', async () => {
    const runs = [];
    const seenManifests = [];
    const { state, flow } = setup({ createBackend: () => recordingBackend(runs), buildJobs: (spec, manifest) => { seenManifests.push(manifest); return ops(1); } });
    catalog.manifest = manifest;
    importedModels.forgetAll();
    const record = await importModel();
    state.update({ params: { ...state.spec.params, model: record.id } });

    await flow.create();
    assert.equal(state.ui.createError, '');
    assert.equal(state.ui.result?.status, 'done');
    assert.equal(seenManifests[0].models.some((entry) => entry.id === record.id && entry.imported), true, 'de job-builder krijgt catalog.view()');
    assert.equal(catalog.manifest.models.some((entry) => entry.id === record.id), false, 'het manifest zelf blijft zuiver');
    assert.equal(runs[0].manifest, catalog.manifest);
    assert.equal(runs[0].sessionModel?.id, record.id);
    assert.equal(runs[0].sessionModel.modes.slice.file.size, record.files.slice.bytes);
    assert.equal(state.ui.result.label, 'imported model: own P');
    assert.equal((await listCreations())[0].label, 'imported model: own P');

    //een catalogusmodel: geen sessionModel, geen label
    state.update({ params: { ...state.spec.params, model: catalog.models('layer').find((m) => !m.imported).value } });
    await flow.create();
    assert.equal('sessionModel' in runs[1], false);
    assert.equal(state.ui.result.label, '');

    await importedModels.remove(record.id);
    catalog.manifest = null;
});

test('create: het bestand van het geïmporteerde model is weg → melding, niets gestart, werkblad weer vrij', async () => {
    const runs = [];
    const error = Object.assign(new Error('gone'), { code: 'model-missing' });
    const state = createWorkbenchState({ kind: 'layer', defs: [] });
    state.reset();
    state.ui.result = null;
    setAdapter(memoryAdapter());
    resetSharedBackend();
    const flow = createCreationFlow(state, { buildJobs: () => ops(1), createBackend: () => recordingBackend(runs), converter: fakeConverter, inputs: async () => null, transport: async () => { throw error; } });
    catalog.manifest = manifest;
    importedModels.forgetAll();
    const record = await importModel();
    state.update({ params: { ...state.spec.params, model: record.id } });

    await flow.create();
    assert.equal(state.ui.createError, 'The imported model is no longer in this browser. Import it again on the Models page.');
    assert.equal(state.ui.busy, false);
    assert.equal(flow.blockedBy(), null);
    assert.equal(runs.length, 0);
    assert.equal((await listCreations()).length, 0);

    //daarna gewoon weer te gebruiken door het andere werkblad
    const slices = workbench({ kind: 'slice', buildJobs: () => ops(1) });
    assert.equal(slices.flow.blockedBy(), null);

    await importedModels.remove(record.id);
    catalog.manifest = null;
});

test('create: instellingen met een geïmporteerd model dat er niet (meer) is → melding zonder te starten', async () => {
    const runs = [];
    const { state, flow } = setup({ createBackend: () => recordingBackend(runs) });
    catalog.manifest = manifest;
    importedModels.forgetAll();
    state.update({ params: { ...state.spec.params, model: 'session-model-1700000000000' } });

    await flow.create();
    assert.match(state.ui.createError, /imported model of these settings is no longer in this browser/);
    assert.equal(state.ui.busy, false);
    assert.equal(runs.length, 0);
    catalog.manifest = null;
});

test('importSettings: een instellingenbestand met een geïmporteerd model dat hier niet staat', async () => {
    const { state, flow } = setup();
    catalog.manifest = manifest;
    importedModels.forgetAll();
    const before = structuredClone(state.spec);
    const result = await flow.importSettings({ params: { model: 'session-model-1700000000000' }, depth: { values: [650] } });
    assert.equal(result.status, 'model');
    assert.match(result.message, /uses an imported model that is not in this browser/);
    assert.deepEqual(state.spec, before);

    //staat hij er wel, dan wordt hij overgenomen (zonder Cache API ontbreken hier de compute engine en de topografie,
    //dus 'download' in plaats van 'created'; dat is de gewone onderdelen-controle, niet het model)
    const record = await importModel('mine');
    const made = await flow.importSettings({ params: { model: record.id }, depth: { values: [20] } });
    assert.notEqual(made.status, 'model');
    assert.equal(state.spec.params.model, record.id);
    assert.deepEqual(state.spec.depth.values, [20]);
    await importedModels.remove(record.id);
    catalog.manifest = null;
});

test('create: de opslag weigert een blob halverwege → creatie op error, de al weggeschreven blobs worden opgeruimd', async () => {
    const { state, flow } = setup();
    //memoryAdapter die vanaf de derde blob faalt zoals Chrome bij een volle schijf
    const inner = memoryAdapter();
    let blobPuts = 0;
    setAdapter({
        ...inner,
        put: (store, doc) => {
            if (store === 'blobs' && ++blobPuts >= 3) return Promise.reject(new DOMException('Failed to write blobs (IOError)', 'DataError'));
            return inner.put(store, doc);
        },
    });

    await flow.create();
    const creation = state.ui.result;
    assert.equal(creation.status, 'error');
    assert.match(creation.error, /Failed to write blobs/);
    assert.deepEqual(creation.frames, []);
    assert.equal(blobPuts, 3, 'frame 0 (PostScript en thumbnail) stond er al');
    assert.deepEqual(await inner.all('blobs'), [], 'geen wezen in de opslag');
    assert.equal((await getCreation(creation.id)).status, 'error');
});
