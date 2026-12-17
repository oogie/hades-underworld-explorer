// Toestand van de modelopslag voor de UI: per item (een model, de topografie of de compute engine) of het in
// deze browser klaarstaat, en de voortgang van een lopende download. Gedeeld door het werkblad
// (downloadblok, create-knop) en de Models-pagina; vóór een creatie levert `load` de bytes voor de worker.
//
// Een model is één item voor layer en slice samen: de download haalt de bestanden van beide methoden
// (meestal hetzelfde bestand). De algemene onderdelen zijn eigen items die aan elke modeldownload
// vooraf gaan: de compute engine (d3int en P als WebAssembly, zo'n 7 MB, nodig voor elk plaatje) en de
// topografie (één bestand, voor alle modellen). Zolang ze ontbreken telt hun grootte bij het aanbod op.
//
// Een geïmporteerd model (imported_models_state.js) staat al in deze browser: het is 'ready' zolang
// zijn record er is, heeft geen bestanden om te downloaden, en `load` haalt er alleen de algemene
// onderdelen voor. Het model zelf gaat apart naar de worker (importedModels.transport).

import { config } from '../config.js';
import { helpers } from '../helpers/helpers.js';
import { changed } from '../store/changed.js';

import { catalog } from '../tomo_backend/catalog_state.js';
import { importedModels } from './imported_models_state.js';
import { announce, onSync, concerns, TOPICS } from '../store/sync.js';
import { modelFiles, ownFiles, topographyFiles, runtimeFiles, exclusiveFiles, totalBytes, packedBytes, withPackedSizes, openStore, storedStatus, loadFiles, removeFiles } from './model_cache.js';


export const TOPOGRAPHY = 'topography';   //het id van het topografie-item
export const RUNTIME = 'runtime';         //het id van de compute engine
const COMPONENTS = [RUNTIME, TOPOGRAPHY];   //in downloadvolgorde
const LABELS = { [RUNTIME]: 'the compute engine', [TOPOGRAPHY]: 'the topography' };
const PROGRESS_INTERVAL_MS = 333;   //de voortgangsbalken tekenen hoogstens 3x per seconde

//bytes: op schijf; packed: over de lijn (de gzip-versies, zie download() in model_cache.js); progress in packed
const entries = new Map();   //id → { status, bytes, packed, progress: {done, total, phase} | null, error, abort, pending, inCreation, checked }

function entry(id) {
    if (!entries.has(id)) entries.set(id, { status: 'unknown', bytes: 0, packed: 0, progress: null, error: '', abort: null, pending: null, inCreation: false, checked: false });
    return entries.get(id);
}

const dataBase = () => config.wasmBackend.dataBase;

//de grootte over de lijn van de databestanden: de gzip-versies die `npm run models` ernaast zet (de build
//leest ze, zie webpack/cfgpart.wasm.js). Overal in de app is dit de grootte die genoemd wordt. Van de
//paden in dataShuffled (de topografie) is dat de herschikte versie, die de download dan ook ophaalt.
const withPacked = (files) => withPackedSizes(files, config.wasmBackend.dataPacked, config.wasmBackend.dataShuffled);
const isComponent = (id) => COMPONENTS.includes(id);
const labelOf = (id) => LABELS[id] || catalog.entries().find((entry) => entry.id === id || entry.demoManifest?.id === id)?.label || id;

//de toestand van een geïmporteerd model: altijd klaar, niets te downloaden; `persistent` false betekent
//alleen in het geheugen van deze sessie (de kaart zegt dat)
function importedItem(id) {
    const record = importedModels.get(id);
    const bytes = (record.files?.slice?.bytes || 0) + (record.separateLayer ? record.files?.layer?.bytes || 0 : 0);
    return { status: 'ready', bytes, packed: 0, progress: null, error: '', pending: null, imported: true, persistent: Boolean(record.persistent) };
}

//een andere tab heeft modeldata opgehaald of verwijderd (of deze tab is weer zichtbaar): elk item dat
//niet zelf bezig is kijkt bij de eerstvolgende get opnieuw in de opslag
onSync((message) => {
    if (!concerns(message, TOPICS.models)) return;
    for (const item of entries.values()) if (!item.pending) item.checked = false;
    changed();
});


export const modelCache = {

    //de bestanden van een item: van een model die van layer en slice samen, zonder de algemene onderdelen
    files(id) {
        if (id === RUNTIME) return runtimeFiles(config.wasmBackend.artifactBase, config.wasmBackend.runtimeFiles);
        if (!catalog.manifest || catalog.isImported(id)) return [];
        return withPacked(id === TOPOGRAPHY ? topographyFiles(catalog.manifest, dataBase()) : ownFiles(catalog.manifest, id, dataBase()));
    },

    //huidige toestand; de eerste aanroep start de controle en geeft 'unknown' terug
    get(id) {
        if (catalog.isImported(id)) return importedItem(id);
        const item = entry(id);
        if (!item.checked && (id === RUNTIME || catalog.manifest) && !item.pending) {
            item.checked = true;
            const files = this.files(id);
            item.bytes = totalBytes(files);
            item.packed = packedBytes(files);
            openStore().then((store) => storedStatus(files, store)).then((status) => { item.status = status; changed(); });
        }
        return item;
    },

    topography() {
        return this.get(TOPOGRAPHY);
    },

    runtime() {
        return this.get(RUNTIME);
    },

    //de lopende download, van welk item en welke pagina ook (er loopt er hoogstens één tegelijk in de
    //praktijk; anders de eerste): { id, label, progress, cancel() }, of null. Het laden binnen een
    //creatie telt niet mee: dat zit al in de voortgangsbalk van de creatie.
    downloading() {
        for (const [id, item] of entries) {
            if (!item.pending || item.inCreation) continue;
            return {
                id,
                //een modeldownload haalt eerst de compute engine en de topografie op: de naam is van wat er nu binnenkomt
                label: LABELS[item.progress?.part] || labelOf(id),
                progress: item.progress,
                cancel: () => item.abort?.abort(),
            };
        }
        return null;
    },

    //staat er voor deze mode al een model in deze browser, met de compute engine en de topografie? 'ready'
    //(minstens één model plus de onderdelen), 'none' (iets ontbreekt), 'unknown' (nog aan het controleren)
    //of 'unavailable' (geen manifest, geen modellen): voor de vraag waarmee het werkblad opent, zie workbench.js
    readiness(mode) {
        if (!catalog.manifest) return catalog.error ? 'unavailable' : 'unknown';
        const models = catalog.models(mode);
        if (!models.length) return 'unavailable';
        const components = COMPONENTS.map((id) => this.get(id).status);
        const statuses = models.map((model) => this.get(model.value).status);
        if ([...components, ...statuses].includes('unknown')) return 'unknown';
        return components.every((status) => status === 'ready') && statuses.includes('ready') ? 'ready' : 'none';
    },

    //voor het downloadblok onder het parameterpaneel; zolang dit iets teruggeeft staat de create-knop uit.
    //Loopt er een download (van welk item ook): { label, progress, cancel() }; staat het gekozen model, de
    //compute engine of de topografie nog niet in deze browser: { kind: 'model' | 'compute engine' | 'topography' |
    //'components', label: 'UU-P07', size: '104 MB', error, start() }, met de grootte van wat er nog moet
    //komen; anders (klaar, of nog niet gecontroleerd) null
    downloadState(modelId) {
        const running = this.downloading();
        if (running) return running;

        const item = modelId ? this.get(modelId) : null;
        if (!item || !item.bytes) return null;
        const components = COMPONENTS.map((id) => this.get(id));
        if ([item, ...components].some((x) => x.status === 'unknown')) return null;
        const missing = [item, ...components].filter((x) => x.status !== 'ready');
        const bytes = missing.reduce((sum, x) => sum + (x.packed || x.bytes), 0);
        if (!bytes) return null;
        const missingComponents = components.filter((x) => x.status !== 'ready');
        const kind = item.status !== 'ready' ? 'model'
            : missingComponents.length > 1 ? 'components'
            : missingComponents[0] === this.get(RUNTIME) ? 'compute engine' : 'topography';
        return {
            kind,
            label: labelOf(modelId),
            size: helpers.general.displayFileSize(bytes),
            error: item.error || components.map((x) => x.error).find(Boolean) || '',
            start: () => this.download(modelId),
        };
    },

    //de modellen voor het parameterpaneel in twee groepen: wat er al staat eerst, dan de rest
    withAvailability(models) {
        const tagged = models.map((model) => ({ ...model, group: this.get(model.value).status === 'ready' ? 'available' : 'not yet downloaded' }));
        return [...tagged.filter((model) => model.group === 'available'), ...tagged.filter((model) => model.group !== 'available')];
    },

    //de downloadknoppen (Models-pagina, werkblad): fouten komen in item.error, de bytes zijn niet nodig
    async download(id) {
        try { await this.load(id, null); }
        catch { /* staat in item.error */ }
    },

    //de bytes van de compute engine uit de opslag ({url: ArrayBuffer}), om de worker vooraf te laden; null
    //zolang ze er niet allemaal staan (dan komen ze met de eerste creatie, na de vraag in het werkblad)
    async runtimeInputs() {
        const files = this.files(RUNTIME);
        const store = await openStore();
        if (!files.length || await storedStatus(files, store) !== 'ready') return null;
        return loadFiles(files, { store });
    },

    //haalt de algemene onderdelen en dan het model op (wat er al staat wordt overgeslagen) en geeft de
    //bytes die de worker voor `mode` nodig heeft ({url: ArrayBuffer}): het model en, met `runtime`, ook
    //de compute engine; zonder mode niets. Een bestand dat de worker al vasthoudt (`held(url)`) wordt niet
    //gelezen en komt als null terug, zodat de worker weet dat het bij deze run hoort. Vóór een creatie
    //(`inCreation`) met voortgang in bytes; fouten (netwerk, geannuleerd) gooit hij door zodat de creatie ermee mislukt
    async load(id, mode, { signal, onProgress, inCreation = false, runtime = false, held = null } = {}) {
        const item = entry(id);

        if (item.pending) {
            //loopt al (bijvoorbeeld via de knop): meekijken, daarna komt alles uit de opslag
            signal?.addEventListener('abort', () => item.abort?.abort(), { once: true });
            const timer = onProgress ? setInterval(() => onProgress(item.progress), 250) : null;
            try { await item.pending; } catch { /* de eigen poging hieronder meldt het zelf */ } finally { if (timer) clearInterval(timer); }
        }

        //de onderdelen eerst; elk laat zijn eigen voortgang zien zolang het meeloopt
        const extras = isComponent(id) ? [] : COMPONENTS.map((key) => ({ item: entry(key), files: this.files(key) }))
            .filter((extra) => extra.item.status !== 'ready')
            .map((extra) => ({ ...extra, bytes: packedBytes(extra.files) }));
        //wat de worker voor deze mode nodig heeft; wat daarvan al klaarstaat (de topografie, de compute engine na
        //een cancel) staat niet in de download hierboven en komt alleen uit de opslag. Van een geïmporteerd
        //model alleen de topografie (slices): het model zelf gaat via importedModels.transport
        const modelNeeded = catalog.isImported(id)
            ? (mode === 'slice' ? this.files(TOPOGRAPHY) : [])
            : withPacked(modelFiles(catalog.manifest, id, dataBase(), mode));
        const needed = mode && catalog.manifest ? [...modelNeeded, ...(runtime ? this.files(RUNTIME) : [])] : [];
        const files = [...extras.flatMap((extra) => extra.files), ...this.files(id)];
        const listed = new Set(files.map((file) => file.url));
        files.push(...needed.filter((file) => !listed.has(file.url)));
        const skip = new Set(needed.map((file) => file.url).filter((url) => held?.(url)));
        const wanted = new Set(needed.map((file) => file.url).filter((url) => !skip.has(url)));

        item.bytes = totalBytes(this.files(id));
        item.packed = packedBytes(this.files(id));
        item.progress = { done: 0, total: packedBytes(files) };
        item.error = '';
        item.inCreation = inCreation;
        item.abort = new AbortController();
        signal?.addEventListener('abort', () => item.abort?.abort(), { once: true });
        if (signal?.aborted) item.abort.abort();
        for (const extra of extras) extra.item.progress = { done: 0, total: extra.bytes };
        changed();

        item.pending = openStore().then((store) => loadFiles(files, {
            store, wanted, skip,
            signal: item.abort.signal,
            onProgress: (progress) => {
                //de chunks komen veel vaker dan de balk hoeft te bewegen; het einde meldt finally. Een
                //andere fase (het uitpakken begint of is klaar) of een ander onderdeel gaat altijd door
                const now = performance.now();
                if (progress.phase === item.progress?.phase && progress.part === item.progress?.part && now - (item.painted || 0) < PROGRESS_INTERVAL_MS) return;
                item.painted = now;
                item.progress = progress;
                let offset = 0;
                for (const extra of extras) {
                    extra.item.progress = { done: Math.max(0, Math.min(progress.done - offset, extra.bytes)), total: extra.bytes };
                    offset += extra.bytes;
                }
                onProgress?.(progress);
                changed();
            },
        }));

        try {
            const inputs = await item.pending;
            item.status = 'ready';
            for (const extra of extras) extra.item.status = 'ready';
            for (const url of skip) inputs[url] = null;
            return inputs;
        }
        catch (error) {
            if (error?.name !== 'AbortError') item.error = error.message || String(error);
            throw error;
        }
        finally {
            item.pending = null;
            item.progress = null;
            item.abort = null;
            item.inCreation = false;
            //na een afgebroken download kan er van alles wel of niet staan: opnieuw kijken
            item.checked = item.status === 'ready';
            for (const extra of extras) { extra.item.progress = null; extra.item.checked = extra.item.status === 'ready'; }
            announce(TOPICS.models, { id });
            changed();
        }
    },

    cancel(id) {
        entry(id).abort?.abort();
    },

    //vóór het wissen van de modeldata (About): een download die dan nog doorloopt zou in een weggegooide opslag schrijven
    cancelAll() {
        for (const item of entries.values()) item.abort?.abort();
    },

    //de knop "remove from disk" op de Models-pagina; een lopende download wordt eerst afgebroken.
    //Van een model gaan alleen zijn eigen bestanden weg (die geen ander model ook gebruikt); de
    //algemene onderdelen zijn eigen items met een eigen knop.
    async remove(id) {
        const item = entry(id);
        item.abort?.abort();
        if (catalog.isImported(id)) {
            try { await importedModels.remove(id); }
            catch (error) { item.error = error.message || String(error); changed(); }
            entries.delete(id);
            return;
        }
        try {
            const files = isComponent(id) ? this.files(id) : catalog.manifest ? exclusiveFiles(catalog.manifest, id, dataBase()) : [];
            await removeFiles(files, await openStore());
            item.status = 'missing';
            item.error = '';
        }
        catch (error) {
            item.error = error.message || String(error);
        }
        item.checked = true;
        announce(TOPICS.models, { id });
        changed();
    },

    //na het wissen van alle lokale data (About) moet elk item opnieuw gecontroleerd worden
    forgetAll() {
        for (const item of entries.values()) item.checked = false;
    },

}
