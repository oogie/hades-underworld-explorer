// Eén gedeelde catalogus voor alle pagina's: het modelmanifest van de dataset,
// eenmaal geladen, plus de modellen die de gebruiker zelf importeerde (imported_models_state.js).
// `manifest` blijft het zuivere manifest (dat gaat naar de worker); entries()/view() voegen
// de geïmporteerde erbij. Layers, Slices en Models lezen hieruit; model_catalog.js doet het rekenwerk.

import { config } from '../config.js';
import { changed } from '../store/changed.js';
import { importedModels } from '../data/imported_models_state.js';

import { loadModelCatalog, modelsFor, productsFor, followProduct, compareModels } from './model_catalog.js';


export const catalog = {

    manifest: null,
    pending: null,   //de lopende lading; elke load() ondertussen krijgt dezelfde promise
    error: '',
    releaseId: config.wasmBackend.releaseId,

    get loading() {
        return Boolean(this.pending);
    },

    //→ het manifest, of null als het laden mislukte (error zegt waarom); mislukt, dan probeert de volgende load() opnieuw.
    //De geïmporteerde modellen laden mee; mislukt dát, dan zegt importedModels.error het en gaat het manifest gewoon door
    load() {
        if (this.manifest) return Promise.resolve(this.manifest);
        if (this.pending) return this.pending;

        this.error = '';
        this.pending = Promise.all([loadModelCatalog(config.wasmBackend), importedModels.load().catch(() => null)])
            .then(([manifest]) => { this.manifest = manifest; return manifest; })
            .catch((error) => { this.error = error.message || String(error); return null; })
            .finally(() => { this.pending = null; changed(); });
        return this.pending;
    },

    //alle modellen: die van het manifest plus de geïmporteerde (als manifest-achtige items)
    entries() {
        return [...(this.manifest?.models || []), ...importedModels.entries()];
    },

    //het manifest met de geïmporteerde modellen erbij, voor wie manifest.models leest (job-builders); null zonder manifest
    view() {
        return this.manifest ? { ...this.manifest, models: this.entries() } : null;
    },

    isImported(id) {
        return importedModels.isImported(id);
    },

    //opties voor het parameterpaneel; leeg tot het manifest er is
    models(mode) {
        return this.manifest ? modelsFor(this.view(), mode) : [];
    },

    products(modelId, mode) {
        return this.manifest && modelId ? productsFor(this.view(), modelId, mode) : [];
    },

    //zet model en product recht als ze niet (meer) bij elkaar passen: dezelfde soort product als het kan
    //(velocity of temperature), anders de snelheid
    ensureCompatible(params, mode) {
        if (!this.manifest) return params;

        const models = this.models(mode);
        if (!models.some((model) => model.value === params.model)) params.model = models[0]?.value ?? null;

        params.product = followProduct(this.products(params.model, mode), params.product, this.manifest.productDefinitions) || null;

        return params;
    },

    //een ander model gekozen: het product volgt mee, van P naar S of andersom binnen dezelfde soort
    selectModel(params, modelId, mode) {
        params.model = modelId;
        return this.ensureCompatible(params, mode);
    },

    //dieptebereik van een model in km, of null als het manifest het niet zegt
    depthRange(modelId) {
        const entry = this.entries().find((model) => model.id === modelId || model.demoManifest?.id === modelId);
        return entry?.depthRangeKm ?? null;
    },

    //nieuwste eerst, de geïmporteerde achteraan (compareModels)
    sortedModels() {
        return this.entries().sort(compareModels);
    },

}
