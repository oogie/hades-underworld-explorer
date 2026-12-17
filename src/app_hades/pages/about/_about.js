// Achtergrond en werking, wat er in deze browser staat (per categorie te wissen), citeren, team,
// licenties, changelog.

import { m, config, helpers } from '../../../shared/stdimports.js';

import { CHANGELOG, releaseDate } from '../../changelog.js';
import { catalog } from '../../../shared/tomo_backend/catalog_state.js';
import { modelCache, RUNTIME } from '../../../shared/data/model_cache_state.js';
import { importedModels } from '../../../shared/data/imported_models_state.js';
import { localDataSummary, clearModels, clearCreations, clearSettings, openStore } from '../../../shared/store/local_data.js';
import { storageStatus, describeStorage } from '../../../shared/store/storage.js';
import { onSync, concerns, TOPICS } from '../../../shared/store/sync.js';
import { forgetAllBlobUrls } from '../../../shared/workbench/blob_urls.js';
import { getWorkbenchState, forgetModels } from '../../../shared/workbench/workbench_state.js';
import { confirmDialog } from '../../../shared/components/confirm_dialog.js';
import { isOptedOut, setOptedOut } from '../../../shared/monitoring/optout.js';

import './_about.css';


const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const size = (bytes) => (bytes ? helpers.general.displayFileSize(bytes) : '');

//de categorieën in het blok "Your data stays in this browser", elk met een eigen wisknop
const CATEGORIES = [
    {
        key: 'models', button: 'delete all models',
        describe: (local) => `${plural(local.models, 'model')} downloaded`,
        size: (local) => size(local.modelBytes),
        count: (local) => local.models,
        confirm: 'Delete all downloaded model data from this browser? A model is downloaded again the next time you use it.',
        clear: async () => { modelCache.cancelAll(); await clearModels(); modelCache.forgetAll(); importedModels.forgetAll(); forgetModels(() => true); },
    },
    {
        key: 'layers', button: 'delete all layer creations',
        describe: (local) => plural(local.layers, 'layer creation'),
        size: (local) => size(local.layerBytes),
        count: (local) => local.layers,
        confirm: 'Delete all layer creations from the history? This cannot be undone.',
        clear: async () => { await clearCreations('layer'); forgetResult('layer'); },
    },
    {
        key: 'slices', button: 'delete all slice creations',
        describe: (local) => plural(local.slices, 'slice creation'),
        size: (local) => size(local.sliceBytes),
        count: (local) => local.slices,
        confirm: 'Delete all slice creations from the history? This cannot be undone.',
        clear: async () => { await clearCreations('slice'); forgetResult('slice'); },
    },
    {
        key: 'settings', button: 'reset to defaults',
        describe: () => 'last used parameters and settings',
        size: () => '',
        count: () => 1,
        confirm: 'Reset the Layers and Slices workbenches to their default settings?',
        clear: async () => { clearSettings(); for (const kind of ['layer', 'slice']) getWorkbenchState(kind)?.reset(); },
    },
];

//een gewist resultaat hoort niet meer in het werkblad te staan
function forgetResult(kind) {
    const state = getWorkbenchState(kind);
    if (state) { state.setResult(null); state.ui.frame = 0; }
    forgetAllBlobUrls();
}


export const page = {

    oninit(vnode) {
        vnode.state.local = null;       //{ models, layers, slices } of null zolang het telt
        vnode.state.storage = null;
        vnode.state.clearing = null;    //key van de categorie die gewist wordt
        catalog.load().then(() => count(vnode));
        //een andere tab heeft iets gewist of opgehaald: opnieuw tellen
        vnode.state.unsubscribe = onSync((message) => {
            if ((concerns(message, TOPICS.creations) || concerns(message, TOPICS.models)) && !vnode.state.clearing) count(vnode);
        });
    },

    onremove(vnode) {
        vnode.state.unsubscribe?.();
    },

    view: function view(vnode) {
        const local = vnode.state.local;

        return (
            <div class='page about'>
                <div class='content_width_standard'>
                    <h1>About HADES</h1>

                    <div class='columns'>
                        <div class='text'>
                            <p class='intro'>
                                Seismic tomography models show where seismic waves travel faster or slower than average
                                through the mantle, and so reveal structures such as subducted plates and rising plumes.
                                HADES draws horizontal layers and vertical slices through these models.
                            </p>

                            <h2>How it works</h2>
                            <p>
                                The images are made by the tomography plotting programs of Utrecht University, compiled
                                to WebAssembly so that they run in your browser. A model is downloaded once and kept by
                                your browser; after that nothing needs a network connection, and nothing you create is
                                sent to a server. We do collect error reports, visit and limited usage statistics. You
                                can turn this off here:
                            </p>
                            <label class='sharing'>
                                {/* uit = geen foutrapporten, bezoekersstatistiek en gebruikstelling meer; index.js past het toe */}
                                <input type='checkbox' checked={!isOptedOut()} onchange={(e) => setOptedOut(!e.target.checked)} />
                                <span>Share error reports and anonymous statistics with the HADES team.</span>
                            </label>

                            <h4>Stored in your browser</h4>
                            <div class='localdata'>
                                <If condition={local}>
                                    <table>
                                        {CATEGORIES.map((cat) => (
                                            <tr key={cat.key}>
                                                <td>{cat.describe(local)}</td>
                                                <td class='size txt_default_lesser'>{cat.size(local)}</td>
                                                <td>
                                                    <button class={`btn_narrow ${vnode.state.clearing || !cat.count(local) ? 'disabled' : ''}`}
                                                        disabled={vnode.state.clearing || !cat.count(local)} onclick={() => clearCategory(vnode, cat)}>
                                                        <i class='fa-solid fa-trash-can'></i> {vnode.state.clearing === cat.key ? 'deleting…' : cat.button}
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </table>
                                </If>
                                <If condition={!local}>
                                    <p class='txt_default_lesser'><i class='fa-solid fa-spinner fa-spin'></i>&nbsp;&nbsp;counting…</p>
                                </If>
                                <If condition={vnode.state.storage}>
                                    <p class='txt_default_lesser'>
                                        The sizes above are download sizes; model data takes more room once unpacked. Your browser
                                        itself reports {describeStorage(vnode.state.storage)}.
                                    </p>
                                </If>
                            </div>

                            <h2>Citing</h2>
                            <p>
                                If you use an image from HADES in a publication or presentation, please cite the
                                tomographic model it was made from (see the Models page) and mention HADES with its web
                                address, <span class='nowrap'>www.hades-underworld-explorer.org</span>.
                            </p>

                            <h2>Team</h2>
                            <p>
                                HADES is an initiative of Wim Spakman and Douwe van Hinsbergen, Department of Earth
                                Sciences, Utrecht University. The plotting programs and the tomographic models of the
                                Utrecht group are the work of Wim Spakman and colleagues. The web application was built
                                by <a href='https://www.9de.online/' target='_blank' rel='noopener'>9de online</a>.
                            </p>

                            <h2>Licences</h2>
                            <p>
                                The source code of HADES is available under the GNU General Public License v3.0 or later.
                                Map data &copy; <a href='https://www.openstreetmap.org/copyright' target='_blank' rel='noopener'>OpenStreetMap</a> contributors.
                            </p>

                            <h2>Changelog</h2>
                            {CHANGELOG.map((entry) => [
                                <div class='versionheader'>
                                    <h4>Version {entry.version}</h4>
                                    <span>&middot; {releaseDate(entry)}</span>
                                </div>,
                                <ul>{entry.items.map((item) => <li>{item}</li>)}</ul>,
                            ])}
                        </div>

                        <aside class='contact'>
                            <h4>Contact</h4>
                            <p>{config.site.contact.map((line) => [line, <br />])}</p>
                        </aside>
                    </div>
                </div>
            </div>
        )
    },

}

//tellen wat er staat; catalog.load() geeft het manifest, ook als een andere pagina het nog aan het laden is
function count(vnode) {
    storageStatus().then((status) => { vnode.state.storage = status; m.redraw(); });
    return Promise.all([catalog.load(), openStore()])
        .then(([manifest, store]) => localDataSummary(manifest, config.wasmBackend.dataBase, { store, runtime: modelCache.files(RUNTIME), packed: config.wasmBackend.dataPacked }))
        .then((local) => { vnode.state.local = local; })
        .catch(() => { vnode.state.local = null; })
        .finally(() => m.redraw());
}

//één categorie wissen, na bevestiging; daarna opnieuw tellen
async function clearCategory(vnode, cat) {
    const ok = await confirmDialog({ title: cat.button, okLabel: cat.key === 'settings' ? 'reset' : 'delete', danger: true, message: cat.confirm });
    if (!ok) return;

    vnode.state.clearing = cat.key;
    m.redraw();
    try { await cat.clear(); }
    finally {
        vnode.state.clearing = null;
        await count(vnode);
    }
}
