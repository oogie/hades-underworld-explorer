// De creation history onder het werkblad, gegroepeerd per dag: kaarten met thumbnail, tijd, het
// aantal frames (rechtsboven), een downloadknop (met menu) en een verwijderknop (rechtsonder). Klik = terugzetten in het werkblad, nog
// eens klikken op de geselecteerde kaart = selectie leeg (dat doet de pagina zelf in onRestore).
// Per dag "delete all".
// Bovenaan de vrije opslagruimte van de browser; wordt die krap, dan bieden we aan de oudste te wissen.

import { m, helpers } from '../../stdimports.js';

import { listCreations, groupByDay, removeCreation, blobIdsOf } from '../../store/creations.js';
import { storageStatus, describeFreeStorage, oldestCreations, removeCreations, OLDEST_BATCH } from '../../store/storage.js';
import { blobUrl, forgetBlobUrls } from '../blob_urls.js';
import { heldLocks, creationLock } from '../../store/sync.js';
import { comp as DownloadMenu } from '../download_menu.js';
import { comp as MenuAnchor } from '../../components/menu_anchor.js';
import { friendlyError } from '../../helpers/friendly_error.js';
import { confirmDialog, skipsConfirm } from '../../components/confirm_dialog.js';

import './history.css';


export const comp = {

    //vnode.attrs: {
    //    kind: 'layer' | 'slice'
    //    version: number             verhoog na een nieuwe creatie, dan laadt de lijst opnieuw
    //    selectedId: id              (optional) de creatie die nu in de viewer staat
    //    runningId: id               (optional) de creatie die nu gemaakt wordt: nog geen verwijderknop
    //    onRestore: function(creation)
    //    onRemoved: function(id)     (optional)
    //    onCount: function(n)        (optional) hoeveel creaties er zijn, na elke (her)lading
    //}
    oninit(vnode) {
        vnode.state.groups = [];
        vnode.state.error = '';
        vnode.state.storage = null;     //zie store/storage.js; null als de browser het niet zegt
        vnode.state.menuFor = null;     //id van de kaart waarvan het menu open staat
        vnode.state.removing = new Set();   //ids die verwijderd worden: spinner in de verwijderknop
        this.reload(vnode);
    },

    onbeforeupdate(vnode, old) {
        if (vnode.attrs.version !== old.attrs.version) this.reload(vnode);
    },

    reload(vnode) {
        storageStatus().then((status) => { vnode.state.storage = status; m.redraw(); });

        return listCreations(vnode.attrs.kind)
            .then(async (list) => {
                //welke 'running' creaties een andere tab echt aan het maken is (Web Lock), de rest is onderbroken
                const held = await heldLocks(creationLock(''));
                vnode.state.elsewhere = new Set(list.filter((c) => c.status === 'running' && held.has(creationLock(c.id))).map((c) => c.id));
                vnode.state.groups = groupByDay(list);
                vnode.attrs.onCount?.(list.length);
            })
            .catch((error) => { vnode.state.error = friendlyError(error, 'The history could not be read.').text; })
            .finally(() => m.redraw());
    },

    //een grote film (duizend frames) verwijderen duurt even: de knop toont zolang een spinner
    async remove(vnode, creation) {
        vnode.state.removing.add(creation.id);
        m.redraw();
        try {
            forgetBlobUrls(blobIdsOf(creation));
            await removeCreation(creation.id);
        }
        finally {
            vnode.state.removing.delete(creation.id);
        }
        vnode.attrs.onRemoved?.(creation.id);
        return this.reload(vnode);
    },

    async confirmRemove(vnode, creation) {
        const ok = await confirmDialog({
            title: 'Delete creation', okLabel: 'delete', danger: true, dontAskKey: 'deleteCreation',
            message: 'Delete this creation from the history? This cannot be undone.',
        });
        if (ok) return this.remove(vnode, creation);
    },

    async removeDay(vnode, group) {
        const n = group.items.length;
        const ok = await confirmDialog({
            title: 'Delete creations', okLabel: 'delete', danger: true,
            message: `Delete all ${n} creation${n === 1 ? '' : 's'} of ${group.label} from the history? This cannot be undone.`,
        });
        if (!ok) return;
        for (const creation of group.items) vnode.state.removing.add(creation.id);
        for (const creation of group.items) await this.remove(vnode, creation);
    },

    //ruimte maken: de oudste creaties van beide werkbladen
    async removeOldest(vnode) {
        const oldest = await oldestCreations(OLDEST_BATCH);
        if (!oldest.length) return;

        const first = helpers.general.formatDay(oldest[0].created);
        const last = helpers.general.formatDay(oldest[oldest.length - 1].created);
        const period = first === last ? first : `${first} – ${last}`;
        const ok = await confirmDialog({
            title: 'Delete creations', okLabel: 'delete', danger: true,
            message: `Delete the ${oldest.length} oldest creations (${period}) from the history? This cannot be undone.`,
        });
        if (!ok) return;

        for (const creation of oldest) vnode.state.removing.add(creation.id);
        m.redraw();
        forgetBlobUrls(oldest.flatMap(blobIdsOf));
        try { await removeCreations(oldest); }
        finally { for (const creation of oldest) vnode.state.removing.delete(creation.id); }
        for (const creation of oldest) vnode.attrs.onRemoved?.(creation.id);
        return this.reload(vnode);
    },

    view(vnode) {
        const { groups, error, storage } = vnode.state;

        return (
            <div class='comp history'>
                <div class='head'>
                    <h4>Creation history</h4>
                    <If condition={storage}>
                        <span class={`storage ${storage.nearlyFull ? 'txt_error' : 'txt_default_lesser'}`}>{describeFreeStorage(storage)}</span>
                    </If>
                </div>

                <If condition={storage?.nearlyFull}>
                    <div class='warning'>
                        <span><b>The storage of this browser is nearly full.</b> New results may not be saved. Delete creations you no longer need.</span>
                        <If condition={groups.length}>
                            <button class='btn_narrow' onclick={() => comp.removeOldest(vnode)}>delete the {OLDEST_BATCH} oldest creations</button>
                        </If>
                    </div>
                </If>

                <If condition={error}>
                    <p class='txt_error'>{error}</p>
                </If>
                <If condition={!error && groups.length === 0}>
                    <p class='txt_default_lesser'>Nothing here yet. Everything you create is kept in this browser, including its settings.</p>
                </If>

                {groups.map((group) => (
                    <div class='day' key={group.day}>
                        <div class='titlebar'>
                            <h5>{group.label}</h5>
                            <button class='btn_narrow' onclick={() => comp.removeDay(vnode, group)}><i class='fa-solid fa-trash-can'></i>&nbsp; delete all</button>
                        </div>
                        <div class='cards'>
                            {group.items.map((creation) => card(vnode, creation))}
                        </div>
                    </div>
                ))}
            </div>
        )
    },

}

function card(vnode, creation) {
    const first = creation.frames[0];
    const selected = vnode.attrs.selectedId === creation.id;
    const thumb = first ? blobUrl(first.thumbBlobId) : '';
    const menuOpen = vnode.state.menuFor === creation.id;
    const restore = () => vnode.attrs.onRestore?.(creation);
    const elsewhere = vnode.state.elsewhere?.has(creation.id) || false;
    const running = vnode.attrs.runningId === creation.id || elsewhere;
    const removing = vnode.state.removing.has(creation.id);

    return (
        <div class={`card ${creation.status} ${selected ? 'selected' : ''}`} key={creation.id}
            tabindex='0' role='button' title='Show this creation and restore its settings'
            onclick={restore} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); restore(); } }}>
            <div class='thumb'>
                {/* iconen in een span: fontawesome vervangt de <i>, en Mithril mag die niet als buurelement gebruiken */}
                <If condition={thumb}><img src={thumb} alt='' /></If>
                <If condition={!thumb && creation.status === 'running' && running}>
                    <span title={elsewhere ? 'Being made in another tab' : ''}><i class='fa-solid fa-spinner fa-spin'></i></span>
                </If>
                {/* 'running' maar niet bezig: de pagina is herladen terwijl hij liep */}
                <If condition={!thumb && creation.status === 'running' && !running}>
                    <span title='Interrupted: the page was reloaded while this was being made'><i class='fa-solid fa-plug-circle-xmark'></i></span>
                </If>
                <If condition={!thumb && creation.status === 'error'}><span><i class='fa-solid fa-triangle-exclamation'></i></span></If>
                <If condition={!thumb && creation.status === 'cancelled'}><span><i class='fa-solid fa-ban'></i></span></If>
            </div>
            <If condition={creation.frames.length > 1}>
                <span class='badge'><If condition={creation.video}><span><i class='fa-solid fa-film'></i> </span></If>{creation.frames.length}</span>
            </If>
            {/* buiten .thumb (overflow hidden), zodat het menu vrij over de kaart heen valt */}
            <div class='actions' onclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
                <If condition={creation.status === 'done'}>
                    <MenuAnchor isOpen={menuOpen} onToggle={() => { vnode.state.menuFor = menuOpen ? null : creation.id; }}
                        class='btn_icon creation_action' title='Download' label={<i class='fa-solid fa-download'></i>}>
                        <If condition={menuOpen}>
                            <DownloadMenu creation={creation} onClose={() => { vnode.state.menuFor = null; m.redraw(); }} />
                        </If>
                    </MenuAnchor>
                </If>
                {/* niet op status: een bij herladen onderbroken creatie blijft 'running' en moet weg kunnen */}
                <If condition={!running}>
                    <button class={`btn_icon creation_action ${skipsConfirm('deleteCreation') ? 'danger' : ''} ${removing ? 'disabled' : ''}`}
                        disabled={removing}
                        title={removing ? 'Deleting…' : skipsConfirm('deleteCreation') ? 'Delete from history (without asking)' : 'Delete from history'}
                        onclick={() => comp.confirmRemove(vnode, creation)}>
                        {/* wisselende iconen in een span, zie de thumb hierboven */}
                        <If condition={removing}><span><i class='fa-solid fa-spinner fa-spin'></i></span></If>
                        <If condition={!removing}><span><i class='fa-solid fa-trash-can'></i></span></If>
                    </button>
                </If>
            </div>
            <div class='meta'>
                <span class='time'>{helpers.general.formatTime(creation.created)}</span>
            </div>
        </div>
    )
}
