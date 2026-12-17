// Toestand van de geïmporteerde modellen voor de UI (Models-pagina, werkblad, catalogus): de lijst
// records, eenmaal geladen; na elke wijziging changed() en announce(TOPICS.models), en een andere tab
// die iets wijzigt laat deze lijst herladen (onSync). Het rekenwerk en de opslag staan in
// imported_models.js, het catalogusitem in tomo_backend/imported_catalog.js.

import { config } from '../config.js';
import { changed } from '../store/changed.js';
import { announce, onSync, concerns, TOPICS } from '../store/sync.js';
import { importedCatalogEntry } from '../tomo_backend/imported_catalog.js';
import { sessionTransportPayload } from '../tomo_backend/session_transport.js';
import { listImported, putImported, removeImported, newImportedRecord, runtimeModel } from './imported_models.js';


//een andere tab heeft iets geïmporteerd of verwijderd (of deze tab is weer zichtbaar): opnieuw lezen
onSync((message) => {
    if (!concerns(message, TOPICS.models) || !importedModels.loaded) return;
    importedModels.reload();
});


export const importedModels = {

    list: [],
    loaded: false,
    pending: null,
    error: '',

    get loading() {
        return Boolean(this.pending);
    },

    //→ de lijst; eenmaal, daarna uit het geheugen. Mislukt het, dan staat error gevuld en is de lijst leeg
    load() {
        if (this.loaded) return Promise.resolve(this.list);
        if (this.pending) return this.pending;
        return this.reload();
    },

    //opnieuw uit de opslag lezen (andere tab); de lijst blijft staan tot de nieuwe er is
    reload() {
        if (this.pending) return this.pending;
        this.error = '';
        this.pending = listImported()
            .then((records) => { this.list = records; this.loaded = true; return this.list; })
            .catch((error) => { this.error = error.message || String(error); this.list = []; this.loaded = true; return this.list; })
            .finally(() => { this.pending = null; changed(); });
        return this.pending;
    },

    get(id) {
        return this.list.find((record) => record.id === id) || null;
    },

    //manifest-achtige items (zonder de onbruikbare, zie importedCatalogEntry)
    entries() {
        return this.list.map(importedCatalogEntry).filter(Boolean);
    },

    isImported(id) {
        return Boolean(id) && this.list.some((record) => record.id === id);
    },

    //bytes en record opslaan, → het record; files.slice en files.layer zijn File of Blob
    async add({ label, classification, separateLayer, files, descriptors, voteRangeConfirmed }) {
        if (!this.loaded) await this.load();   //eerdere imports niet uit het zicht duwen
        const record = newImportedRecord({ label, classification, separateLayer, files, descriptors, voteRangeConfirmed });
        const stored = await putImported(record, { slice: files.slice, layer: files.layer || null });
        this.list = [stored, ...this.list.filter((item) => item.id !== stored.id)];
        changed();
        announce(TOPICS.models, { id: stored.id });
        return stored;
    },

    async remove(id) {
        await removeImported(id);
        this.list = this.list.filter((record) => record.id !== id);
        changed();
        announce(TOPICS.models, { id });
    },

    //→ de payload voor config.sessionModel van de worker (met de Blobs uit de opslag)
    async transport(id) {
        const record = this.get(id);
        if (!record) throw new Error('The imported model is no longer available');
        return sessionTransportPayload(await runtimeModel(record), config.wasmBackend);
    },

    //na "delete all models" (About): de opslag is leeg, de lijst ook
    forgetAll() {
        this.list = [];
        this.loaded = false;
    },

}
