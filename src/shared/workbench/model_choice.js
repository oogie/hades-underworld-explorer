// Het modelveld in het parameterpaneel: de modellen die al in deze browser staan als knopjes (of, bij meer
// dan MAX_BUTTONS, als keuzelijst), met als laatste "download other…". Die opent een venster met de
// modellen die er nog niet staan; kies je er een, dan wordt het het gekozen model en start de download
// (de voortgang staat dan in het downloadblok onder het paneel). Het gekozen model staat altijd in de
// lijst, ook als het nog niet (of niet meer) gedownload is.

import { m, helpers } from '../stdimports.js';

import { comp as InputChoice } from '../components/input_choice.js';
import { comp as InputSelect } from '../components/input_select.js';
import { trapTab } from '../components/confirm_dialog.js';
import { modelCache } from '../data/model_cache_state.js';
import { MODEL_GROUPS, modelGroupOf } from '../tomo_backend/model_catalog.js';

import './model_choice.css';


const MAX_BUTTONS = 3;
const OTHER = '__download_other__';
const WAVE_LABELS = { P: 'P-wave velocity', S: 'S-wave velocity', votes: 'vote map' };

//met dezelfde ruimte tot de tekst als de svg-iconen van de andere keuzevelden (icons.css)
const DownloadIcon = { view: () => <i class='fa-solid fa-download icon_gap'></i> };

export const comp = {

    oninit(vnode) {
        vnode.state.open = false;
        vnode.state.opener = null;
        vnode.state.groupsOpen = Object.fromEntries(MODEL_GROUPS.map((group) => [group.key, group.open]));
    },

    oncreate(vnode) {
        vnode.state.onKey = (e) => { if (e.key === 'Escape' && vnode.state.open) { close(vnode); m.redraw(); } };
        document.addEventListener('keydown', vnode.state.onKey);
    },

    onremove(vnode) {
        document.removeEventListener('keydown', vnode.state.onKey);
    },

    //vnode.attrs: {
    //    models: [{value, label, scientific, group}]   alle modellen van dit werkblad, group 'available' als
    //                                                   ze er al staan (modelCache.withAvailability)
    //    value: string                                  het gekozen model
    //    onchange: function(id)
    //    error: string                                  (optional) de catalogus kon niet geladen worden
    //}
    view(vnode) {
        const { models = [], value, onchange, error } = vnode.attrs;
        const shown = models.filter((model) => model.group === 'available' || model.value === value);
        //geïmporteerde modellen zijn er altijd al: die zijn nooit "other"
        const others = models.filter((model) => model.group !== 'available' && !model.imported);
        const loading = models.length === 0 && !error;
        const openDialog = () => { vnode.state.opener = document.activeElement; vnode.state.open = true; };
        const current = value === null || value === undefined ? '' : String(value);

        return (
            <div class='comp model_choice'>
                <If condition={shown.length <= MAX_BUTTONS}>
                    <InputChoice disabled={loading}
                        options={[
                            ...shown.map((model) => ({ value: String(model.value), label: model.label, title: titleOf(model) })),
                            { value: OTHER, label: 'download other…', icon: DownloadIcon, title: 'Download another model to this browser' },
                        ]}
                        value={current}
                        onchange={(v) => (v === OTHER ? openDialog() : onchange(v))} />
                </If>
                <If condition={shown.length > MAX_BUTTONS}>
                    <div class='dropdown'>
                        <InputSelect options={shown.map((model) => ({ value: String(model.value), label: model.label }))}
                            value={current} onchange={(v) => onchange(v)} />
                        <button type='button' class='btn_narrow' title='Download another model to this browser' onclick={openDialog}>
                            <i class='fa-solid fa-download'></i>&nbsp; download other…
                        </button>
                    </div>
                </If>
                <If condition={vnode.state.open}>
                    {dialog(vnode, others, (id) => { close(vnode); onchange(id); modelCache.download(id); })}
                </If>
            </div>
        )
    },

}

//"Amaru (2007) · P-wave velocity"; een geïmporteerd model: "imported · P-wave velocity"
function titleOf(model) {
    const science = model.scientific || {};
    const origin = model.imported ? 'imported' : science.citation;
    return [origin, WAVE_LABELS[science.wave]].filter(Boolean).join(' · ');
}

function close(vnode) {
    const { opener } = vnode.state;
    vnode.state.open = false;
    vnode.state.opener = null;
    if (opener?.isConnected) opener.focus();
}

//sluier met het venster in het midden, zoals confirm_dialog; de focus begint op de sluitknop en blijft binnen
function dialog(vnode, others, onPick) {
    return (
        <div class='veil' onclick={(e) => { if (e.target === e.currentTarget) close(vnode); }}>
            <div class='box' role='dialog' aria-modal='true' aria-labelledby='model_choice_title' onkeydown={trapTab}
                oncreate={(v) => requestAnimationFrame(() => v.dom.querySelector('button')?.focus())}>
                <h4 id='model_choice_title'>Download a model</h4>
                <p class='txt_default_lesser'>The data is downloaded once and stays in this browser for later sessions.</p>
                <If condition={others.length === 0}>
                    <p>All models for this page are already in this browser.</p>
                </If>
                <If condition={others.length > 0}>
                    <div class='groups'>
                        {groupsOf(others).map(([group, models]) => modelGroup(vnode, group, models, onPick))}
                    </div>
                </If>
                <div class='buttons'>
                    <button type='button' class='btn_narrow cancel' onclick={() => close(vnode)}>close</button>
                </div>
            </div>
        </div>
    )
}

//[[group, models]] zonder lege groepen: een null tussen gekeyde vnodes mag niet van Mithril
function groupsOf(models) {
    return MODEL_GROUPS
        .map((group) => [group, models.filter((model) => modelGroupOf(model.scientific) === group)])
        .filter(([, grouped]) => grouped.length > 0);
}

//dezelfde drie groepen als op de Models-pagina; de kop klapt de groep in en uit
function modelGroup(vnode, group, models, onPick) {
    const isOpen = Boolean(vnode.state.groupsOpen[group.key]);

    return (
        <div class='group' key={group.key}>
            <button type='button' class='group_toggle' aria-expanded={isOpen ? 'true' : 'false'} aria-controls={`model_choice-${group.key}`}
                onclick={() => { vnode.state.groupsOpen[group.key] = !isOpen; }}>
                <span class='chevron'><i class='fa-solid fa-chevron-right'></i></span>
                {group.title}
                <span class='count txt_default_lesser'>{models.length}</span>
            </button>
            <If condition={isOpen}>
                <ul class='list' id={`model_choice-${group.key}`}>
                    {models.map((model) => {
                        const cache = modelCache.get(model.value);
                        const busy = Boolean(cache.pending);
                        return (
                            <li key={model.value}>
                                <div class='text'>
                                    <span class='name'>{model.label}</span>
                                    <span class='about txt_default_lesser'>{titleOf(model)}</span>
                                    <If condition={cache.error}><span class='txt_error'>{cache.error}</span></If>
                                </div>
                                <span class='size txt_default_lesser'>{sizeOf(cache)}</span>
                                <button type='button' class='btn_narrow btn_primary' disabled={busy} onclick={() => onPick(model.value)}>
                                    <i class='fa-solid fa-download'></i>&nbsp; {busy ? 'downloading…' : 'download'}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </If>
        </div>
    )
}

//de grootte over de lijn; leeg zolang de opslagcontrole nog loopt
function sizeOf(cache) {
    const bytes = cache.packed || cache.bytes;
    return bytes ? helpers.general.displayFileSize(bytes) : '';
}
