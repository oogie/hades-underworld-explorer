// De data-export (downloads.js, formaat CSV) rekent de waarden achter een creatie opnieuw met de
// rekenworker: dezelfde jobs als bij het maken, zonder P (wasm_backend.data). Hier de aansluiting op de
// app: de gedeelde backend (één voor alles, backend_instance.js), het model uit de opslag van de browser
// (model_cache_state.js) of het geïmporteerde model (session_transport), en de claim zodat de werkbladen
// geen creatie starten zolang de export loopt. Het omzetten naar CSV staat in jobs/data_export.js.

import { config } from '../config.js';
import { catalog } from '../tomo_backend/catalog_state.js';
import { createWasmBackend } from '../tomo_backend/wasm_backend.js';
import { sharedBackend, claimBackend, backendClaimedBy, EXPORT_CLAIM } from '../tomo_backend/backend_instance.js';
import { modelCache } from '../data/model_cache_state.js';
import { importedModels } from '../data/imported_models_state.js';
import { runOperations } from '../jobs/runner.js';
import { csvOf } from '../jobs/data_export.js';


const IMPORTED_ID = /^session-model-/;

function modelLabel(creation, modelId) {
    if (creation.label) return creation.label.replace(/^imported model: /, '');
    const option = catalog.models?.(creation.kind)?.find((o) => o.value === modelId);
    return option ? `${option.label} (${modelId})` : String(modelId ?? '');
}

//indexes: de frames (creation.frames[].index) waarvan de data gevraagd is → [{index, text}] in die volgorde;
//onProgress(text). Gooit als de engine bezet is of het model niet (meer) in deze browser staat
export async function exportCreationData(creation, indexes, { onProgress, signal } = {}) {
    const jobs = creation.jobs || [];
    if (!jobs.length) throw new Error('This creation was made before the data export existed; make it again to export its values');

    const operations = indexes.map((index) => {
        const job = jobs[index];
        if (!job) throw new Error(`Frame ${index + 1} has no job to compute`);
        return { label: `frame ${index + 1}`, name: String(index), job };
    });

    const modelId = creation.spec?.params?.model;
    const imported = catalog.isImported(modelId);
    if (IMPORTED_ID.test(String(modelId ?? '')) && !imported)
        throw new Error('The imported model of this creation is no longer in this browser. Import it again on the Models page.');

    const by = backendClaimedBy();
    if (by) throw new Error(by === EXPORT_CLAIM ? 'Another data export is still running' : `Wait for the ${by} creation to finish, or cancel it`);
    const release = claimBackend(EXPORT_CLAIM);

    try {
        onProgress?.('loading model…');
        const backend = sharedBackend(() => createWasmBackend(config.wasmBackend));
        const sessionModel = imported ? await importedModels.transport(modelId) : null;

        const { files, failures } = await runOperations(operations, {
            backend, signal, manifest: catalog.manifest, sessionModel, method: 'data',
            loadInputs: () => modelCache.load(modelId, creation.kind, {
                signal, runtime: backend.needsRuntime(), held: (url) => Boolean(backend.holds?.(url)),
            }),
            onProgress: (p) => onProgress?.(p.total > 1 ? `computing ${Math.min(p.done + 1, p.total)}/${p.total}…` : 'computing…'),
        });
        if (failures.length) throw new Error(failures[0]);

        const meta = { version: config.version, created: new Date(creation.created), model: modelLabel(creation, modelId) };
        onProgress?.('writing…');
        return files.map((file) => ({ index: Number(file.name), text: csvOf(file.bytes, file.job, meta) }));
    }
    finally {
        release();
    }
}
