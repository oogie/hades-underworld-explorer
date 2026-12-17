// Het transportformaat van een geïmporteerd model naar de pipeline-worker (config.sessionModel; de
// worker kent het: backend/wasm-runtime/<releaseId>/tomo_browser/worker/inputs.js). `config` is
// config.wasmBackend (dataBase voor de topografie-url). Het model komt uit runtimeModel() in
// data/imported_models.js.

//het bestand hoort bij zijn gevalideerde metadata (zelfde grootte, zelfde id en paden)
function sessionModePayload(model, mode) {
    const file = model.files && model.files[mode];
    const descriptor = model.descriptors && model.descriptors[mode];
    const runtime = model.runtimeMetadata && model.runtimeMetadata[mode];

    if (!file || !runtime) return null;

    if (typeof file.arrayBuffer !== 'function' || typeof file.slice !== 'function' || !Number.isFinite(file.size)) {
        throw new Error(`Session model file for ${mode} is not readable`);
    }

    if (!descriptor || descriptor.sizeBytes !== file.size || file.size <= 0 || file.size > 512 * 1024 * 1024) {
        throw new Error(`Session model file for ${mode} does not match its validation`);
    }

    if (runtime.id !== model.id || runtime.mode !== mode ||
        typeof runtime.modelVirtualPath !== 'string' || !runtime.modelVirtualPath.startsWith(`/models/session/${model.id}/`) ||
        typeof runtime.metadataVirtualPath !== 'string' || runtime.metadataVirtualPath !== `/work/Tomo_plot/F.files_Web/f.${model.id}` ||
        typeof runtime.metadataText !== 'string' || runtime.metadataText.length > 4096 ||
        !Array.isArray(runtime.d3intHeader) || runtime.d3intHeader.length !== 2) {
        throw new Error(`Invalid session model metadata for ${mode}`);
    }

    return {
        file,
        modelVirtualPath: runtime.modelVirtualPath,
        metadataVirtualPath: runtime.metadataVirtualPath,
        metadataText: runtime.metadataText,
        d3intHeader: [...runtime.d3intHeader],
        depthRangeKm: { ...runtime.depthRangeKm },
        layerBounds: runtime.layerBounds ? { ...runtime.layerBounds } : null,
        capabilities: {
            products: [...runtime.capabilities.products],
            waves: [...runtime.capabilities.waves],
        },
        voteRendering: runtime.voteRendering ? structuredClone(runtime.voteRendering) : null,
        validationMs: runtime.validationMs,
    };
}


export function sessionTransportPayload(model, config) {
    if (!model) return null;

    if (!/^session-model-[1-9][0-9]*$/.test(model.id || '') || model.source !== 'session-upload') {
        throw new Error('Invalid session model');
    }

    if (model.classification === 'votemap' && !model.voteRangeConfirmed) {
        throw new Error('The vote range of the session model has not been confirmed');
    }

    const modes = Object.fromEntries(['slice', 'layer']
        .map((mode) => [mode, sessionModePayload(model, mode)])
        .filter(([, payload]) => Boolean(payload)));

    if (!Object.keys(modes).length)
        throw new Error('The session model has not been validated yet');

    return {
        id: model.id,
        label: String(model.label || 'imported model').slice(0, 120),
        source: 'session-upload',
        scientificStatus: 'unproven',
        classification: model.classification,
        modes,
        topography: {
            url: `${String(config.dataBase).replace(/\/+$/, '')}/P/data/topo4c.bin`,
            virtualPath: '/models/topo4c.bin',
        },
    };
}
