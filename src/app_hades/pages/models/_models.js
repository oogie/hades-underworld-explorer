// Catalogus van de modellen uit de backend, in drie groepen naar status: in gebruik, in ontwikkeling,
// historisch (MODEL_GROUPS in model_catalog.js). De laatste twee groepen staan standaard ingeklapt.
// Elk model is een kaart met referentie, golftype, doi, bestandsgrootte, of het al in deze browser
// staat (met "remove from disk"), en "use model" met een menu naar Layers of Slices.
// Onderaan een blok voor de compute engine en de topografie: de topografie is één bestand voor
// alle modellen, dat aan elke modeldownload voorafgaat.

import { m, config, helpers } from '../../../shared/stdimports.js';

import { catalog } from '../../../shared/tomo_backend/catalog_state.js';
import { MODEL_GROUPS, modelGroupOf } from '../../../shared/tomo_backend/model_catalog.js';
import { modelCache, TOPOGRAPHY, RUNTIME } from '../../../shared/data/model_cache_state.js';
import { getWorkbenchState, forgetModels } from '../../../shared/workbench/workbench_state.js';
import { LayerIcon, SliceIcon } from '../../../shared/components/icons.js';
import { confirmDialog } from '../../../shared/components/confirm_dialog.js';
import { comp as PositionalDialog } from '../../../shared/components/positional_dialog.js';
import { comp as MenuAnchor } from '../../../shared/components/menu_anchor.js';
import { comp as ProgressBar } from '../../../shared/components/progress_bar.js';
import { comp as DropZone } from '../../../shared/workbench/drop_zone.js';
import { importedModels } from '../../../shared/data/imported_models_state.js';
import { comp as ImportDialog, openImportDialog, dropImportFile } from './import_dialog.js';
import { gridLine } from './import_summary.js';
import SPEC_PDF from '../../../shared/assets/docs/model_import_spec.pdf';
import CONVERT_SCRIPT from '../../../shared/assets/docs/netcdf_to_d3int.py';

import './_models.css';


const GROUPS = MODEL_GROUPS;

const WAVE_LABELS = { P: 'P-wave velocity', S: 'S-wave velocity', votes: 'vote map' };

//het id waaronder het paneel het model kent (zelfde regel als model_catalog.js)
const runtimeId = (entry) => entry.demoManifest?.id || entry.id;

//de kaart waarvan het "use model"-menu openstaat (id), of null
let useMenuFor = null;

const groupOf = (entry) => modelGroupOf(entry.scientific);


export const page = {

    oninit(vnode) {
        catalog.load();
        vnode.state.open = Object.fromEntries(GROUPS.map((group) => [group.key, group.open]));
    },

    view: function view(vnode) {
        const manifest = catalog.manifest;
        //het aanbevolen model vooraan, de rest op jaartal (sortedModels)
        const models = catalog.sortedModels().filter((entry) => entry.scientific?.scientificStatus !== 'withdrawn')
            .sort((a, b) => (b.scientific?.scientificStatus === 'recommended') - (a.scientific?.scientificStatus === 'recommended'));

        return (
            <div class='page models'>
                <div class='content_width_standard'>
                    <h1>Models</h1>
                    <p class='intro'>
                        Pick the tomographic models you want to work with: download a model to this browser, remove
                        it again, or go straight to Layers or Slices with it. A model is downloaded once and stays in
                        this browser for later sessions. Under Imported models you can add a model of your own.
                    </p>

                    <If condition={catalog.loading}>
                        <p class='txt_default_lesser'>Loading model catalogue…</p>
                    </If>
                    <If condition={catalog.error}>
                        <p class='txt_error'>Could not load the model catalogue: {catalog.error}</p>
                    </If>

                    <If condition={manifest}>
                        <div>
                            {GROUPS.map((group) => modelGroup(group, models.filter((entry) => groupOf(entry) === group), vnode.state.open))}
                            {componentsSection()}
                        </div>
                    </If>
                </div>
                <ImportDialog />
                {/* een bestand op de pagina laten vallen opent de importdialoog ermee */}
                <DropZone onFile={(file) => dropImportFile(file)} text='Drop a D3INT model file here to import it' />
            </div>
        )
    },

}

//de kop klapt de groep in en uit; ingeklapt blijft de inleiding met het aantal modellen staan.
//De groep van de geïmporteerde modellen blijft ook leeg staan: daar zit de importknop
function modelGroup(group, entries, open) {
    const imported = group.key === 'imported';
    if (!entries.length && !imported) return null;
    const isOpen = !!open[group.key];

    return (
        <div class={`group ${group.key}`} key={group.key}>
            <h2>
                <button class='group_toggle' aria-expanded={isOpen ? 'true' : 'false'} aria-controls={`models-${group.key}`}
                    onclick={() => { open[group.key] = !isOpen; }}>
                    <span class='chevron'><i class='fa-solid fa-chevron-right'></i></span>
                    {group.title}
                    <span class='count txt_default_lesser'>{entries.length}</span>
                </button>
            </h2>
            <p class='txt_default_lesser'>{group.intro}</p>
            <If condition={imported}>{importTools()}</If>
            <If condition={imported && importedModels.error}>
                <p class='txt_error'>Could not read the imported models: {importedModels.error}</p>
            </If>
            <If condition={isOpen && entries.length > 0}>
                <div class='cards' id={`models-${group.key}`}>{entries.map((entry) => modelCard(entry))}</div>
            </If>
        </div>
    )
}

//onder de intro van de geïmporteerde modellen: wat je uploadt (specificatie en conversiescript) en de importknop
function importTools() {
    return (
        <div class='import_tools'>
            <button class='btn_primary import' onclick={() => openImportDialog()}>
                <i class='fa-light fa-file-import'></i>&nbsp; Import model…
            </button>
            <a href={SPEC_PDF} target='_blank' rel='noopener'>
                <span><i class='fa-light fa-file-pdf'></i></span> What to upload: specification (PDF)
            </a>
            <a href={CONVERT_SCRIPT} download='netcdf_to_d3int.py'>
                <span><i class='fa-light fa-file-arrow-down'></i></span> netcdf_to_d3int.py (conversion script)
            </a>
        </div>
    )
}

function modelCard(entry) {
    if (entry.imported) return importedCard(entry);
    const science = entry.scientific || {};
    const cache = modelCache.get(runtimeId(entry));
    //de downloadgrootte (gzip over de lijn), niet wat het op schijf wordt; vóór de controle die van het modelbestand
    const bytes = cache.packed || cache.bytes || config.wasmBackend.dataPacked?.[entry.modelFile?.path] || entry.modelFile?.sizeBytes || 0;
    const size = bytes ? helpers.general.displayFileSize(bytes) : '';
    const modes = modesOf(entry);

    return (
        <div class={`model ${science.scientificStatus || ''}`} key={entry.id}>
            <div class='title'>
                <span class='name'>{entry.label || entry.id}</span>
                <If condition={science.scientificStatus === 'recommended'}><span class='badge recommended'>default</span></If>
                {storage(runtimeId(entry), cache, size, () => remove(entry))}
            </div>
            <div class='reference'>{[science.citation, WAVE_LABELS[science.wave]].filter(Boolean).join(' · ')}</div>
            <If condition={cache.error}><div class='txt_error'>{cache.error}</div></If>
            <div class='footer'>
                <div class='links'>{(science.referenceUrls || []).map((url) => referenceLink(url))}</div>
                <If condition={modes.length && cache.status === 'ready'}>{useMenu(entry, modes)}</If>
            </div>
        </div>
    )
}

//de modes waarvoor het model inputs én capabilities heeft (layer, slice)
const modesOf = (entry) => ['layer', 'slice'].filter((mode) => entry.runtimeInputs?.[mode] && entry.capabilities?.[mode]);

//"use model" met een menu naar Layers of Slices; staat rechts op de onderste regel van de kaart
function useMenu(entry, modes) {
    return (
        <div class='use'>
            <MenuAnchor isOpen={useMenuFor === entry.id} onToggle={() => { useMenuFor = useMenuFor === entry.id ? null : entry.id; }}
                class='btn_narrow' label={['use model ', <i class='fa-solid fa-chevron-down'></i>]}>
                <PositionalDialog isOpen={useMenuFor === entry.id} onClose={() => { useMenuFor = null; }}>
                    <nav class='use_menu'>
                        {modes.map((mode) => (
                            <button key={mode} onclick={() => { useMenuFor = null; useIn(entry, mode); }}>
                                <If condition={mode === 'layer'}><LayerIcon /></If>
                                <If condition={mode === 'slice'}><SliceIcon /></If>
                                go to {mode === 'layer' ? 'Layers' : 'Slices'}
                            </button>
                        ))}
                    </nav>
                </PositionalDialog>
            </MenuAnchor>
        </div>
    )
}

//kaart van een geïmporteerd model: geen downloadstatus of doi, wel de typeregel, de grootte en "remove"
function importedCard(entry) {
    const record = importedModels.get(entry.id);
    const cache = modelCache.get(entry.id);
    const modes = modesOf(entry);
    const line = gridLine({ classification: entry.classification, grid: entry.grid, depthRangeKm: entry.depthRangeKm, separateLayer: record?.separateLayer });

    return (
        <div class='model imported' key={entry.id}>
            <div class='title'>
                <span class='name'>{entry.label || entry.id}</span>
                <span class='badge imported'>imported</span>
                <If condition={entry.persistent === false}>
                    <span class='badge session' title='This browser has no persistent storage (private mode?); the model is gone when you close the tab'>
                        kept for this session only
                    </span>
                </If>
                <span class='storage'>
                    <If condition={entry.sizeBytes}><span class='txt_default_lesser'>{helpers.general.displayFileSize(entry.sizeBytes)}</span></If>
                    <button class='btn_narrow btn_icon' aria-label='remove' title='Remove this imported model from this browser' onclick={() => removeImported(entry)}>
                        <i class='fa-solid fa-trash-can'></i>
                    </button>
                </span>
            </div>
            <div class='reference'>{line}</div>
            <If condition={cache.error}><div class='txt_error'>{cache.error}</div></If>
            <div class='footer'>
                <div class='links'></div>
                <If condition={modes.length && cache.status === 'ready'}>{useMenu(entry, modes)}</If>
            </div>
        </div>
    )
}

async function removeImported(entry) {
    const name = entry.label || entry.id;
    const ok = await confirmDialog({
        title: 'Remove imported model', okLabel: 'remove', danger: true,
        message: `Remove ${name} from this browser? The file is deleted here; import it again if you need it later.`,
    });
    if (ok) {
        if (useMenuFor === entry.id) useMenuFor = null;
        //modelCache.remove roept importedModels.remove aan en ruimt zijn eigen item op
        await modelCache.remove(entry.id);
        forgetModels((model) => model === entry.id, (mode) => catalog.models(mode).map((m) => m.value).filter((m) => modelCache.get(m).status === 'ready'));
    }
}

//grootte en downloadstatus rechts op de naamregel: download, remove from disk, of de voortgang met cancel
function storage(id, cache, size, onRemove) {
    //de topografie loopt mee in een modeldownload: dan annuleert de knop die download
    const cancel = () => (cache.pending ? modelCache.cancel(id) : modelCache.downloading()?.cancel());

    return (
        <span class='storage'>
            <If condition={size}><span class='txt_default_lesser'>{size}</span></If>
            <If condition={cache.status === 'ready'}>
                <span class='ready' title='The data is in this browser'><i class='fa-solid fa-circle-check'></i> downloaded</span>
            </If>
            <If condition={!cache.progress && (cache.status === 'missing' || cache.status === 'partial')}>
                <button class='btn_narrow' onclick={() => modelCache.download(id)}>
                    <i class='fa-solid fa-download'></i> download
                </button>
            </If>
            <If condition={!cache.progress && (cache.status === 'ready' || cache.status === 'partial')}>
                <button class='btn_narrow btn_icon' aria-label='remove from disk'
                    title='Remove the data from this browser; it is downloaded again the next time it is needed'
                    onclick={onRemove}>
                    <i class='fa-solid fa-trash-can'></i>
                </button>
            </If>
            <If condition={cache.progress}>
                <ProgressBar smooth fraction={cache.progress.done / (cache.progress.total || 1)} />
            </If>
            <If condition={cache.progress}>
                <button class='btn_narrow' onclick={cancel}>cancel</button>
            </If>
        </span>
    )
}

//het blok onderaan: de compute engine en de topografie, elk als één kaart met dezelfde knoppen als een model
function componentsSection() {
    const runtime = modelCache.runtime();
    const topography = modelCache.topography();
    if (!runtime.bytes && !topography.bytes) return null;

    return (
        <div class='group components'>
            <h2>General components</h2>
            <p class='txt_default_lesser'>
                These are needed for all models: the program that computes the images, and the relief of the Earth's surface.
            </p>
            <div class='cards'>
                <If condition={runtime.bytes}>
                    {componentCard(RUNTIME, runtime, 'Compute engine', 'computes every layer and slice in this browser', 'needed before an image can be made')}
                </If>
                <If condition={topography.bytes}>
                    {componentCard(TOPOGRAPHY, topography, 'Surface topography', 'used by the slices of every model', 'needed before a model can be used')}
                </If>
            </div>
        </div>
    )
}

function componentCard(id, cache, name, readyText, missingText) {
    return (
        <div class='model' key={id}>
            <div class='title'>
                <span class='name'>{name}</span>
                {storage(id, cache, helpers.general.displayFileSize(cache.packed || cache.bytes), () => removeComponent(id, name))}
            </div>
            <div class='kind txt_default_lesser'>{cache.status === 'ready' ? readyText : missingText}</div>
            <If condition={cache.error}><div class='txt_error'>{cache.error}</div></If>
        </div>
    )
}

async function removeComponent(id, name) {
    const ok = await confirmDialog({
        title: `Remove ${name.toLowerCase()}`, okLabel: 'remove', danger: true,
        message: `Remove the ${name.toLowerCase()} from this browser? It is downloaded again the next time you use a model.`,
    });
    if (ok) modelCache.remove(id);
}

//een doi als badge in de stijl van zenodo, nagebouwd in CSS zodat er geen extern verzoek nodig is
function referenceLink(url) {
    const doi = url.match(/^https?:\/\/(?:dx\.)?doi\.org\/(.+)$/)?.[1];
    if (!doi) {
        return (
            <a href={url} target='_blank' rel='noopener' key={url}>
                <i class='fa-solid fa-arrow-up-right-from-square'></i> {url.replace(/^https?:\/\//, '').split('/')[0]}
            </a>
        );
    }
    return (
        <a class='doi_badge' href={url} target='_blank' rel='noopener' key={url} title={`doi:${doi}`}>
            <span class='label'>DOI</span><span class='value'>{doi}</span>
        </a>
    );
}

async function remove(entry) {
    const name = entry.label || entry.id;
    const ok = await confirmDialog({
        title: 'Remove model data', okLabel: 'remove', danger: true,
        message: `Remove the data of ${name} from this browser? It is downloaded again the next time you use the model.`,
    });
    if (ok) {
        if (useMenuFor === entry.id) useMenuFor = null;
        const id = runtimeId(entry);
        await modelCache.remove(id);
        //een werkblad dat dit model gekozen had gaat terug naar de default (of een model dat er nog staat)
        forgetModels((model) => model === id, (mode) => catalog.models(mode).map((m) => m.value).filter((m) => modelCache.get(m).status === 'ready'));
    }
}

//model in het werkblad zetten en ernaartoe; het product volgt mee (P, S of votemap)
function useIn(entry, mode) {
    const state = getWorkbenchState(mode);
    if (state) state.ensureParams((params) => catalog.selectModel(params, runtimeId(entry), mode));
    m.route.set(`${config.basePath}/${mode === 'layer' ? 'layers' : 'slices'}`);
}
