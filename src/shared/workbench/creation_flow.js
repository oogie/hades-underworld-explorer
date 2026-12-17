// De stroom van een werkblad, gedeeld door Layers en Slices: de catalogus laden en een model kiezen,
// een creatie maken (met restart), afbreken, uit de history terugzetten en verwijderen. De pagina's
// houden alleen hun parameters, kaartgereedschap en samenvatting over; alle state staat in de
// werkbladstate (workbench_state.js).

import { m, config } from '../stdimports.js';

import { catalog } from '../tomo_backend/catalog_state.js';
import { createWasmBackend } from '../tomo_backend/wasm_backend.js';
import { sharedBackend, claimBackend, backendClaimedBy } from '../tomo_backend/backend_instance.js';
import { modelCache } from '../data/model_cache_state.js';
import { importedModels } from '../data/imported_models_state.js';
import { IMPORTED_ID } from '../data/imported_models.js';
import { sharedConverter } from '../jobs/converter_instance.js';
import { runCreation } from '../jobs/creation_runner.js';
import { frameTiming } from '../jobs/frame_timing.js';
import { buildLayerJobs } from '../jobs/build_layer_jobs.js';
import { buildSliceJobs } from '../jobs/build_slice_jobs.js';
import { JobError } from '../jobs/plot.js';
import { isVideo } from '../params/common.js';
import { sanitizeWindow } from '../geo/layerwindow.js';
import { sanitizeSliceGeometry } from '../geo/slicepath.js';
import { removeCreation, blobIdsOf } from '../store/creations.js';
import { reportError } from '../monitoring/errors.js';
import { trackCreation } from '../monitoring/analytics.js';
import { friendlyError } from '../helpers/friendly_error.js';
import { announceCreation } from '../jobs/creation_notices.js';
import { revealWorkbench, workbenchInView } from './reveal.js';
import { forgetBlobUrls } from './blob_urls.js';


const BUILDERS = { layer: buildLayerJobs, slice: buildSliceJobs };
//geladen geometrie binnen de grenzen trekken; een layer zonder venster krijgt er een van "new bounds"
const TIDY_GEOMETRY = { layer: (geometry) => (geometry ? sanitizeWindow(geometry) : null), slice: sanitizeSliceGeometry };

//een geïmporteerd model dat niet (meer) in deze browser staat: bij "create" en bij een instellingenbestand
const MODEL_GONE = 'The imported model of these settings is no longer in this browser. Import it again on the Models page, or choose another model.';
const MODEL_FILE_GONE = 'The imported model is no longer in this browser. Import it again on the Models page.';

//deps (alleen voor tests): buildJobs(spec, manifest), createBackend(), converter, inputs(options), transport(modelId)
export function createCreationFlow(state, deps = {}) {
    const kind = state.kind;
    const buildJobs = deps.buildJobs || BUILDERS[kind];
    const transport = deps.transport || ((modelId) => importedModels.transport(modelId));
    //de backend start pas bij de eerste creatie of bij warmUp. Hij is er één voor beide werkbladen
    //(backend_instance.js), dus één creatie tegelijk; de conversie deelt ook al één rij (converter_instance.js)
    let backend = null;

    function ensureBackend() {
        //een browser zonder Web Workers geeft hier een melding in plaats van een stille fout
        backend ??= sharedBackend(() => (deps.createBackend ? deps.createBackend() : createWasmBackend(config.wasmBackend)));
        return backend;
    }

    //het andere werkblad heeft een creatie lopen: 'layer' | 'slice', anders null
    function blockedBy() {
        const by = backendClaimedBy();
        return by && by !== kind ? by : null;
    }

    //de worker alvast starten met de engine uit de opslag, zodat de eerste creatie er niet op wacht;
    //staat de engine er nog niet, dan komt hij met de eerste creatie (na de vraag in het werkblad)
    async function warmUp() {
        if (backend && !backend.needsRuntime?.()) return;
        try {
            const inputs = await modelCache.runtimeInputs();
            if (!inputs) return;
            const target = ensureBackend();
            if (target.needsRuntime?.()) await target.prepare(inputs);
        }
        catch (error) {
            reportError(error, { kind, phase: 'prepare' });
        }
    }

    async function create() {
        const ui = state.ui;
        state.update({});
        if (ui.busy || blockedBy()) return;
        //velden fout: zeggen welke, boven de knop (verdwijnt zodra ze goed staan)
        if (!state.isValid()) { ui.fieldNotice += 1; m.redraw(); return; }

        const modelId = state.spec.params.model;
        const imported = catalog.isImported(modelId);
        //instellingen met een geïmporteerd model dat weg is (verwijderd, andere browser): niet starten
        if (IMPORTED_ID.test(String(modelId ?? '')) && !imported) { ui.createError = MODEL_GONE; m.redraw(); return; }

        let operations;
        try {
            //de job-builders zoeken het model in manifest.models, dus met de geïmporteerde erbij (view)
            operations = buildJobs(state.spec, catalog.view());
            ensureBackend();
        }
        catch (error) {
            //fouten uit de jobopbouw zijn al gewone taal; de rest wordt vertaald
            ui.createError = error instanceof JobError ? error.message : friendlyError(error, 'The computation could not be started.').text;
            return;
        }

        ui.createError = '';
        ui.busy = true;

        //geïmporteerd model: het bestand uit de opslag voor de worker (config.sessionModel), met het label voor de
        //history; mislukt dat, dan is er nog niets gestart en gaat het werkblad weer vrij
        let sessionModel = null;
        let label = '';
        if (imported) {
            try {
                sessionModel = await transport(modelId);
                label = `imported model: ${importedModels.get(modelId)?.label || sessionModel.label}`;
            }
            catch (error) {
                ui.busy = false;
                const gone = error?.code === 'model-missing' || !catalog.isImported(modelId);
                ui.createError = gone ? MODEL_FILE_GONE : friendlyError(error, 'The imported model could not be loaded.').text;
                if (!gone) reportError(error, { kind, phase: 'transport' });
                m.redraw();
                return;
            }
        }

        const release = claimBackend(kind);
        ui.abort = new AbortController();
        ui.frame = 0;
        ui.progress = null;
        ui.tab = 'result';

        //restart: de mislukte of afgebroken creatie maakt plaats voor de nieuwe
        const restartId = state.restartId();
        if (restartId) {
            forgetBlobUrls(blobIdsOf(ui.result));
            await removeCreation(restartId);
            ui.historyVersion += 1;
        }

        try {
            await runCreation({
                kind,
                spec: state.spec,
                operations,
                backend,
                converter: deps.converter || sharedConverter(),
                dpi: state.spec.params.quality,
                palette: state.spec.params.palette,
                signal: ui.abort.signal,
                timing: frameTiming(kind, state.spec.params),
                //de engine gaat mee zolang deze worker hem nog niet heeft (eerste creatie, of na een cancel);
                //modeldata die hij van de vorige batch of creatie nog vasthoudt wordt niet opnieuw gelezen
                inputs: deps.inputs || ((options) => modelCache.load(state.spec.params.model, kind, { ...options, inCreation: true, runtime: backend.needsRuntime(), held: (url) => Boolean(backend.holds?.(url)) })),
                manifest: catalog.manifest,
                sessionModel,
                label,
                video: isVideo(state.spec.params, operations.length) ? { fps: state.spec.params.fps } : null,
                onUpdate: (creation, progress) => {
                    //de eerste update komt zodra hij opgeslagen is: dan meteen in de viewer en als kaart (spinner)
                    //in de history. Daarna volgt de viewer hem alleen zolang de gebruiker niet iets anders koos
                    const fresh = ui.running?.id !== creation.id;
                    ui.running = creation;
                    ui.progress = progress;
                    if (fresh) {
                        state.setResult(creation);
                        ui.historyVersion += 1;
                    }
                    else if (ui.result?.id === creation.id) {
                        state.setResult(creation);
                    }
                    m.redraw();
                },
            });
        }
        catch (error) {
            //de opslag weigerde (vol, of deze tab is verouderd): het werkblad mag niet bezig blijven staan
            ui.createError = friendlyError(error, 'The result could not be saved.').text;
            reportError(error, { kind, jobs: operations.length });
        }
        finally {
            release();
            ui.busy = false;
            ui.abort = null;
            ui.progress = null;
        }

        const made = ui.running;
        ui.running = null;
        //ondertussen verwijderd (andere tab, About): dan ook niet meer in de viewer
        if (made?.removed && ui.result?.id === made.id) state.setResult(null);
        ui.historyVersion += 1;
        if (made?.status === 'error') reportError(new Error(made.error), { kind, jobs: operations.length });
        //de gebruikstelling: alleen geslaagde creaties, en niet na de opt-out op About (monitoring/analytics.js)
        if (made?.status === 'done' && !made.removed) trackCreation(made, { imported });
        //de melding onderaan het scherm, op elke pagina (components/creation_notice.js); niet als het resultaat
        //al in beeld is: dit werkblad op het scherm mét deze creatie in de viewer
        if (!workbenchInView(kind) || ui.result?.id !== made?.id) announceCreation(made);
        m.redraw();
    }

    return {
        //bij binnenkomst op de pagina: de catalogus laden en de gekozen parameters daaraan aanpassen
        init() {
            warmUp();
            return catalog.load().then(() => state.ensureParams((params) => catalog.ensureCompatible(params, kind)));
        },

        selectModel(model) {
            state.ensureParams((params) => catalog.selectModel(params, model, kind));
        },

        //de keuzelijsten en de downloadstatus van het gekozen model, voor het parameterpaneel
        options() {
            const params = state.spec.params;
            return {
                models: modelCache.withAvailability(catalog.models(kind)),
                products: catalog.products(params.model, kind),
                error: catalog.error,
            };
        },

        download() {
            return modelCache.downloadState(state.spec.params.model);
        },

        message() {
            return catalog.error ? friendlyError(catalog.error, 'The model list could not be loaded.').text : '';
        },

        create,
        blockedBy,

        //een instellingenbestand (settings_file.js) overnemen en meteen maken. → { status, message }: 'created', of
        //waarom niet: 'model' (onbekend voor dit werkblad; er is niets overgenomen), 'download' (nog niet in deze
        //browser), 'busy' (creatie loopt), 'invalid' (velden fout; wel overgenomen, zodat ze te herstellen zijn)
        async importSettings(spec) {
            await catalog.load();
            const model = spec.params.model;
            if (model != null && catalog.manifest && !catalog.models(kind).some((option) => option.value === model)) {
                const message = IMPORTED_ID.test(String(model))
                    ? 'This file uses an imported model that is not in this browser. Import it again on the Models page, or choose another model.'
                    : `This file uses model "${model}", which is not available for ${kind}s.`;
                return { status: 'model', message };
            }

            state.restore({ spec: { ...spec, geometry: TIDY_GEOMETRY[kind](spec.geometry) } });
            state.ensureParams((params) => catalog.ensureCompatible(params, kind));

            const label = catalog.models(kind).find((option) => option.value === state.spec.params.model)?.label || state.spec.params.model;
            if (state.ui.busy || blockedBy()) return { status: 'busy', message: 'The settings are loaded. Wait for the running creation to finish, or cancel it, then press create.' };
            if (this.download()) return { status: 'download', message: `The settings are loaded, but model ${label} is not in this browser yet. Download it first, then press create.` };
            if (!state.isValid()) return { status: 'invalid', message: `The settings are loaded, but not all values are valid. ${state.fieldMessage()}.` };

            await create();
            return { status: 'created' };
        },

        cancel() {
            state.ui.abort?.abort();
        },

        //history-klik: alle instellingen terug en het resultaat in de viewer; nog eens op de geselecteerde
        //kaart maakt de selectie leeg, de viewer weer zoals bij het eerste bezoek. Ook terwijl er een creatie
        //loopt: die gaat op de achtergrond door en meldt zich als hij klaar is; alleen de lopende zelf blijft staan
        restore(creation) {
            if (state.ui.result?.id === creation.id) {
                if (state.ui.busy && state.ui.running?.id === creation.id) return;
                state.setResult(null);
                state.ui.frame = 0;
                return;
            }
            state.show(creation);
            revealWorkbench();
        },

        //de instellingen terug naar die van het getoonde resultaat
        reset() {
            state.restore(state.ui.result);
        },

        //verwijderen vanuit de viewer; de history laadt daarna opnieuw
        async remove(creation) {
            state.ui.removing = creation.id;
            m.redraw();
            try { await removeCreation(creation.id); }
            finally { state.ui.removing = null; }
            if (state.ui.result?.id === creation.id) state.setResult(null);
            state.ui.historyVersion += 1;
            m.redraw();
        },
    };
}
