import assert from 'node:assert/strict';

import {createWasmBackend} from '../src/shared/tomo_backend/wasm_backend.js';


const config = {
    workerUrl: '/hades/wasm-runtime/tomo_browser_pipeline_worker.js',
    runtimeBase: '/hades/wasm-runtime',
    artifactBase: '/hades/wasm-artifacts',
    dataBase: '/hades/wasm-data',
    manifestUrl: '/hades/wasm-data/manifest.json',
    runtimeFiles: [{path: 'd3int_browser.wasm', sizeBytes: 3}],
};

//een client die, net als de echte, zijn worker tussen runs houdt; `drop()` speelt een cancel na
function fakeClient(response, calls) {
    return {
        generation: 0,
        hasWorker: false,
        start(type, workerConfig, hooks) {
            if (!this.hasWorker) { this.hasWorker = true; this.generation += 1; }
            const handle = {
                terminated: false,
                promise: Promise.resolve(response),
                terminate() { this.terminated = true; },
                cancel() {},
            };
            calls.push({type, workerConfig, hooks, handle});
            return handle;
        },
        terminate() { this.hasWorker = false; },
        drop() { this.hasWorker = false; },
    };
}

function backendWithResponse(response, calls, clients = []) {
    return createWasmBackend(config, {
        createClient(options) {
            assert.deepEqual(options, {workerUrl: config.workerUrl});
            const client = fakeClient(response, calls);
            clients.push(client);
            return client;
        },
    });
}

const operation = {label: 'de doorsnede', name: 'slice.ps', job: {mode: 'slice'}};
const calls = [];
const backend = backendWithResponse({
    type: 'done',
    result: {ok: true},
    artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37, 33])}],
}, calls);
const single = await backend.run([operation], {manifest: {models: []}});
assert.deepEqual(single.files, [{name: 'slice.ps', bytes: Uint8Array.from([37, 33])}]);
assert.deepEqual(single.failures, []);
assert.equal(calls[0].type, 'run');
assert.deepEqual(calls[0].workerConfig, {
    returnPostscript: true,
    manifestUrl: '/hades/wasm-data/manifest.json',
    assetBaseUrl: '/hades/wasm-data',
    d3intScriptUrl: '/hades/wasm-artifacts/d3int_browser.js',
    pScriptUrl: '/hades/wasm-artifacts/p_runtime_module.js',
    temperatureConverterScriptUrl: '/hades/wasm-artifacts/temperature_converter.js',
    temperatureScaleUrl: '/hades/wasm-artifacts/temperature_scaling_table.txt',
    arcHelpersBaseUrl: '/hades/wasm-runtime/arc_helpers/',
    manifest: {models: []},   //meegegeven, zodat de worker hem niet per frame fetcht
    job: {mode: 'slice'},
});
assert.equal(calls[0].handle.terminated, false, 'de worker blijft staan voor de volgende run');
assert.deepEqual(calls[0].hooks.transfer, [], 'zonder modelbytes wordt niets overgedragen');

//modelbytes gaan als config.inputs mee en worden overgedragen, niet gekopieerd
const modelBuffer = Uint8Array.of(1, 2, 3).buffer;
const inputCalls = [];
await backendWithResponse({type: 'done', result: {ok: true}, artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37])}]}, inputCalls)
    .run([operation], {inputs: {'/hades/wasm-data/m.bin': modelBuffer}});
assert.equal(inputCalls[0].workerConfig.inputs['/hades/wasm-data/m.bin'], modelBuffer);
assert.deepEqual(inputCalls[0].hooks.transfer, [modelBuffer]);

//de compute engine gaat één keer per worker mee: daarna laat de wrapper hem uit inputs weg; na een cancel
//(nieuwe worker) moet hij opnieuw, en prepare() levert hem vooraf
{
    const runtimeCalls = [];
    const clients = [];
    const engine = backendWithResponse({type: 'done', result: {ok: true}, artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37])}]}, runtimeCalls, clients);
    const wasm = () => Uint8Array.of(0, 97, 115).buffer;
    assert.equal(engine.needsRuntime(), true);
    await engine.run([operation], {inputs: {'/hades/wasm-data/m.bin': modelBuffer, '/hades/wasm-artifacts/d3int_browser.wasm': wasm()}});
    assert.deepEqual(Object.keys(runtimeCalls[0].workerConfig.inputs), ['/hades/wasm-data/m.bin', '/hades/wasm-artifacts/d3int_browser.wasm']);
    assert.equal(engine.needsRuntime(), false);
    await engine.run([operation], {inputs: {'/hades/wasm-data/m.bin': modelBuffer, '/hades/wasm-artifacts/d3int_browser.wasm': wasm()}});
    assert.deepEqual(Object.keys(runtimeCalls[1].workerConfig.inputs), ['/hades/wasm-data/m.bin'], 'de worker heeft de compute engine al');
    await engine.run([operation], {inputs: {'/hades/wasm-artifacts/d3int_browser.wasm': wasm()}});
    assert.equal(runtimeCalls[2].workerConfig.inputs, undefined, 'niets over: geen inputs');
    clients[0].drop();
    assert.equal(engine.needsRuntime(), true);
    await engine.prepare({'/hades/wasm-artifacts/d3int_browser.wasm': wasm()});
    assert.equal(runtimeCalls[3].type, 'prepare');
    assert.deepEqual(Object.keys(runtimeCalls[3].workerConfig.inputs), ['/hades/wasm-artifacts/d3int_browser.wasm']);
    assert.equal(runtimeCalls[3].workerConfig.pScriptUrl, '/hades/wasm-artifacts/p_runtime_module.js');
    assert.equal(runtimeCalls[3].hooks.transfer.length, 1);
    assert.equal(engine.needsRuntime(), false);
}

//de databestanden van een run blijven in de worker (config.retain) en gaan de volgende keer niet mee: de wrapper
//weet wat hij vasthoudt (holds) en de aanroeper geeft null door voor wat de worker al heeft; na een nieuwe
//worker (cancel) is alles weg
{
    const calls = [];
    const clients = [];
    const engine = backendWithResponse({type: 'done', result: {ok: true}, artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37])}]}, calls, clients);
    const model = '/hades/wasm-data/m.bin';
    const topo = '/hades/wasm-data/topo.bin';
    const wasm = '/hades/wasm-artifacts/d3int_browser.wasm';
    assert.equal(engine.holds(model), false, 'zonder worker houdt hij niets');
    await engine.run([operation], {inputs: {[model]: modelBuffer, [topo]: Uint8Array.of(1).buffer, [wasm]: Uint8Array.of(0).buffer}});
    assert.deepEqual(calls[0].workerConfig.retain, [model, topo], 'de databestanden van de run, zonder de compute engine');
    assert.equal(engine.holds(model), true);
    assert.equal(engine.holds(wasm), false, 'de compute engine is geen databestand');
    //volgende batch: de aanroeper leest niets en geeft null door; er gaan geen inputs mee, de lijst wel
    await engine.run([operation], {inputs: {[model]: null, [topo]: null}});
    assert.equal(calls[1].workerConfig.inputs, undefined, 'niets te sturen');
    assert.deepEqual(calls[1].workerConfig.retain, [model, topo]);
    assert.deepEqual(calls[1].hooks.transfer, []);
    //ander model: alleen dat gaat mee, de topografie blijft op de lijst
    const other = '/hades/wasm-data/o.bin';
    await engine.run([operation], {inputs: {[other]: Uint8Array.of(2).buffer, [topo]: null}});
    assert.deepEqual(Object.keys(calls[2].workerConfig.inputs), [other]);
    assert.deepEqual(calls[2].workerConfig.retain, [other, topo]);
    assert.equal(engine.holds(model), false, 'het vorige model staat niet meer op de lijst');
    assert.equal(engine.holds(topo), true);
    //nieuwe worker: alles opnieuw
    clients[0].drop();
    assert.equal(engine.holds(topo), false);
    await engine.prepare({[wasm]: Uint8Array.of(0).buffer});
    assert.deepEqual(calls[3].workerConfig.retain, [], 'prepare brengt geen data: de worker houdt niets');
    assert.equal(engine.holds(topo), false);
}

//een creatie tijdens het opwarmen (prepare) wacht tot die klaar is: de client kent één verzoek tegelijk
{
    const calls = [];
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const done = {type: 'done', result: {ok: true}, artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37])}]};
    const engine = createWasmBackend(config, {
        createClient: () => ({
            generation: 1,
            hasWorker: true,
            start(type) {
                calls.push(type);
                return {promise: type === 'prepare' ? pending.then(() => ({type: 'prepared'})) : Promise.resolve(done), terminate() {}, cancel() {}};
            },
            terminate() {},
        }),
    });
    const warm = engine.prepare(null);
    const run = engine.run([operation]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['prepare'], 'run wacht op de opwarmende worker');
    release();
    await warm;
    await run;
    assert.deepEqual(calls, ['prepare', 'run']);
}

const batchCalls = [];
const batchBackend = backendWithResponse({
    type: 'batch-done',
    result: {frames: [{result: {ok: true}}, {error: 'P failed'}, {result: {ok: true}}]},
    artifacts: [
        {frame: 1, bytes: Uint8Array.from([1])},
        {frame: 3, bytes: Uint8Array.from([3])},
    ],
}, batchCalls);
const operations = [
    {label: 'een', name: '01_slice.ps', job: {frame: 1}},
    {label: 'twee', name: '02_slice.ps', job: {frame: 2}},
    {label: 'drie', name: '03_slice.ps', job: {frame: 3}},
];
const batch = await batchBackend.run(operations);
assert.deepEqual(batch.files, [
    {name: '01_slice.ps', bytes: Uint8Array.from([1])},
    {name: '03_slice.ps', bytes: Uint8Array.from([3])},
]);
assert.deepEqual(batch.failures, ['twee: P failed']);
assert.equal(batchCalls[0].type, 'run-batch');
assert.deepEqual(batchCalls[0].workerConfig.jobs, [{frame: 1}, {frame: 2}, {frame: 3}]);

//een geïmporteerd model gaat als config.sessionModel mee (session_transport.js); zonder de optie staat hij er niet
{
    const calls = [];
    const engine = backendWithResponse({type: 'done', result: {ok: true}, artifacts: [{kind: 'postscript', bytes: Uint8Array.from([37])}]}, calls);
    const sessionModel = {id: 'session-model-7', source: 'session-upload', modes: {slice: {file: new Blob([Uint8Array.of(1)])}}};
    await engine.run([operation], {manifest: {models: []}, sessionModel});
    assert.equal(calls[0].workerConfig.sessionModel, sessionModel);
    assert.deepEqual(calls[0].workerConfig.manifest, {models: []}, 'het manifest blijft het zuivere release-manifest');
    assert.deepEqual(calls[0].hooks.transfer, [], 'de Blob gaat per structured clone mee, niet als transferable');
    await engine.run([operation], {manifest: {models: []}});
    assert.equal('sessionModel' in calls[1].workerConfig, false);
    await engine.run([operation, {...operation, name: 'b.ps'}], {sessionModel});
    assert.equal(calls[2].type, 'run-batch');
    assert.equal(calls[2].workerConfig.sessionModel, sessionModel, 'ook bij een batch');
}

console.log('Screen WASM backend wrapper ok');

//data(): dezelfde jobs met config.dataOnly; één frame komt als `data` naast het resultaat, een batch per frame
//in result.frames[i].result.data, elk met de job zoals de worker hem uitgewerkt heeft
{
    const calls = [];
    const job = {mode: 'slice', slice: {x1: 1, y1: 2, azimuth: 3, distance: 4}};
    const engine = backendWithResponse({type: 'done', result: {ok: true, job}, data: Uint8Array.from([51, 32]), artifacts: []}, calls);
    const single = await engine.data([{label: 'de doorsnede', name: '0', job: {mode: 'slice'}}], {manifest: {models: []}});
    assert.equal(calls[0].type, 'run');
    assert.equal(calls[0].workerConfig.dataOnly, true);
    assert.deepEqual(calls[0].workerConfig.job, {mode: 'slice'});
    assert.deepEqual(single.files, [{name: '0', bytes: Uint8Array.from([51, 32]), job}]);
    assert.deepEqual(single.failures, []);

    const batchCalls = [];
    const batch = backendWithResponse({
        type: 'batch-done',
        result: {frames: [
            {index: 1, result: {ok: true, job, data: Uint8Array.from([55])}},
            {index: 2, error: 'd3int failed'},
            {index: 3, result: {ok: true, job}},
        ]},
        artifacts: [],
    }, batchCalls);
    const ops = [0, 1, 2].map((i) => ({label: `frame ${i + 1}`, name: String(i), job: {mode: 'layer'}}));
    const many = await batch.data(ops);
    assert.equal(batchCalls[0].type, 'run-batch');
    assert.equal(batchCalls[0].workerConfig.dataOnly, true);
    assert.deepEqual(batchCalls[0].workerConfig.jobs, [{mode: 'layer'}, {mode: 'layer'}, {mode: 'layer'}]);
    assert.deepEqual(many.files, [{name: '0', bytes: Uint8Array.from([55]), job}]);
    assert.deepEqual(many.failures, ['frame 2: d3int failed', 'frame 3: no data received']);

    await assert.rejects(backendWithResponse({type: 'done', result: {ok: true}, artifacts: []}, []).data(ops.slice(0, 1)), /returned no data/);
}
