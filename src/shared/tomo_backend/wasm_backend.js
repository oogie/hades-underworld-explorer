import { create as createBackendClient }
    from '../../../backend/client.mjs';


function runtimeConfig(config) {
    return {
        returnPostscript: true,
        manifestUrl: config.manifestUrl,
        assetBaseUrl: config.dataBase,
        d3intScriptUrl: `${config.artifactBase}/d3int_browser.js`,
        pScriptUrl: `${config.artifactBase}/p_runtime_module.js`,
        temperatureConverterScriptUrl: `${config.artifactBase}/temperature_converter.js`,
        temperatureScaleUrl: `${config.artifactBase}/temperature_scaling_table.txt`,
        arcHelpersBaseUrl: `${config.runtimeBase}/arc_helpers/`,
    };
}

// Convert worker results into downloadable files.
function filesFrom(response, operations) {
    if (response.type === 'done') {
        if (!response.artifacts.length)
            throw new Error('The compute engine returned no PostScript image');

        return [{ name: operations[0].name, bytes: response.artifacts[0].bytes }];
    }

    const artifactsByFrame = new Map(response.artifacts.map((artifact) => [artifact.frame, artifact]));
    const files = [];
    const failures = [];

    for (const [index, frame] of (response.result.frames || []).entries()) {
        const operation = operations[index];
        if (frame.error) {
            failures.push(`${operation.label}: ${frame.error}`);
            continue;
        }
        const artifact = artifactsByFrame.get(index + 1);
        if (!artifact) {
            failures.push(`${operation.label}: no PostScript image received`);
            continue;
        }
        files.push({ name: operation.name, bytes: artifact.bytes });
    }

    return { files, failures };
}


//de data-only-antwoorden (backend.data): één frame komt als `data` naast het resultaat, een batch als
//frames[i].result.data; elk bestand krijgt de job mee zoals de worker hem uitgewerkt heeft
function dataFrom(response, operations) {
    const files = [];
    const failures = [];

    if (response.type === 'done') {
        if (!response.data) throw new Error('The compute engine returned no data');
        files.push({ name: operations[0].name, bytes: new Uint8Array(response.data), job: response.result?.job || operations[0].job });
        return { files, failures };
    }

    for (const [index, frame] of (response.result?.frames || []).entries()) {
        const operation = operations[index];
        if (frame.error) {
            failures.push(`${operation.label}: ${frame.error}`);
            continue;
        }
        if (!frame.result?.data) {
            failures.push(`${operation.label}: no data received`);
            continue;
        }
        files.push({ name: operation.name, bytes: new Uint8Array(frame.result.data), job: frame.result.job || operation.job });
    }

    return { files, failures };
}


//de modelbytes gaan als transferables mee: verplaatst in plaats van gekopieerd
function transferables(inputs) {
    return Object.values(inputs || {}).filter((value) => value instanceof ArrayBuffer);
}

// Manage one active worker request at a time. options.inputs: {url: ArrayBuffer} with the model
// files for this run, so the worker reads them instead of fetching (backend config.inputs). The
// engine files (config.runtimeFiles under artifactBase) travel the same way, once per worker: the
// client keeps its worker between runs and a new one (after a cancellation) needs them again.
export function createWasmBackend(config, dependencies = {}) {
    const createClient = dependencies.createClient || createBackendClient;
    const client = createClient({ workerUrl: config.workerUrl });
    const runtimeUrls = new Set((config.runtimeFiles || []).map((file) => `${String(config.artifactBase).replace(/\/+$/, '')}/${file.path}`));
    let active = null;
    let runtimeGeneration = 0;   //de worker (client.generation) die de engine-bestanden heeft
    let preparing = null;        //een lopende prepare(): run() wacht erop, de client kent één verzoek tegelijk
    //de databestanden (url's) die de worker van de laatste run vasthoudt (config.retain), en van welke worker;
    //een url is onveranderlijk (het release-id staat in het pad), dus wat hij heeft hoeft niet opnieuw mee
    let held = new Set();
    let heldGeneration = 0;

    const isRuntime = (url) => runtimeUrls.has(url);

    function needsRuntime() {
        return !client.hasWorker || client.generation !== runtimeGeneration;
    }

    function holds(url) {
        return client.hasWorker && client.generation === heldGeneration && held.has(url);
    }

    //inputs: {url: ArrayBuffer | null}, null voor een bestand dat de worker al heeft (holds). De engine-bestanden
    //gaan alleen mee als de worker ze nog niet heeft; `retain` noemt alle databestanden van deze run
    function prepareInputs(inputs) {
        if (!inputs) return { inputs: null, retain: null };
        const keep = {};
        for (const [url, bytes] of Object.entries(inputs)) {
            if (bytes === null || (isRuntime(url) && !needsRuntime())) continue;
            keep[url] = bytes;
        }
        return { inputs: Object.keys(keep).length ? keep : null, retain: Object.keys(inputs).filter((url) => !isRuntime(url)) };
    }

    async function request(type, workerConfig, { inputs, retain }, hooks = {}) {
        const handle = client.start(type, { ...workerConfig, ...(inputs ? { inputs } : {}), ...(retain ? { retain } : {}) }, { ...hooks, transfer: transferables(inputs) });
        if (inputs && Object.keys(inputs).some(isRuntime)) runtimeGeneration = client.generation;
        if (retain) { held = new Set(retain); heldGeneration = client.generation; }
        active = handle;
        try {
            return await handle.promise;
        } finally {
            if (active === handle) active = null;
        }
    }

    //één verzoek aan de worker: 'run' bij één job, 'run-batch' bij meer; `extra` komt bij de worker-config
    async function submit(operations, options, extra = {}) {
        if (!Array.isArray(operations) || operations.length === 0) {
            throw new Error('The compute engine expects at least one plot job');
        }
        if (preparing) await preparing.catch(() => {});
        const batch = operations.length > 1;
        const workerConfig = {
            ...runtimeConfig(config),
            ...extra,
            //het manifest gaat mee; anders fetcht de worker het bij elk frame opnieuw (uit de HTTP-cache, maar toch)
            ...(options.manifest ? { manifest: options.manifest } : {}),
            //een geïmporteerd model (session_transport.js); de worker kent het als config.sessionModel
            ...(options.sessionModel ? { sessionModel: options.sessionModel } : {}),
            ...(batch
                ? { jobs: operations.map(({ job }) => job) }
                : { job: operations[0].job }),
        };
        return request(batch ? 'run-batch' : 'run', workerConfig, prepareInputs(options.inputs), {
            signal: options.signal,
            onProgress: (message) => options.onProgress && options.onProgress(message.phase, message),
            onBatchProgress: (message) => options.onBatchProgress && options.onBatchProgress(message),
        });
    }

    return {
        needsRuntime,
        holds,

        //de worker alvast starten: scripts geladen en wasm gecompileerd, met de engine-bestanden uit `inputs`
        async prepare(inputs) {
            preparing = request('prepare', runtimeConfig(config), prepareInputs(inputs));
            try { await preparing; }
            finally { preparing = null; }
        },

        async run(operations, options = {}) {
            const response = await submit(operations, options);
            const converted = filesFrom(response, operations);
            return Array.isArray(converted)
                ? { files: converted, failures: [], result: response.result }
                : { ...converted, result: response.result };
        },

        //dezelfde jobs, maar alleen de waarden die P zou tekenen (worker config.dataOnly): per frame de
        //d3int-uitvoer als bytes plus de job zoals de worker hem uitgewerkt heeft (met de doorsnede-geometrie)
        async data(operations, options = {}) {
            const response = await submit(operations, options, { dataOnly: true });
            const converted = dataFrom(response, operations);
            return { ...converted, result: response.result };
        },

        terminate() {
            if (active) active.cancel('compute engine shut down');
            client.terminate();
            active = null;
        },
    };
}
