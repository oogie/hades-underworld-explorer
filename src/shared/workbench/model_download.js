// Het downloadblok onder het parameterpaneel, op de witte achtergrond: de knop om het gekozen model op
// te halen, of de voortgang van de download die loopt (van welk model ook, ook gestart op Models of vóór
// het navigeren; de download loopt door zolang het tabblad open blijft). Zolang dit blok er staat is de
// create-knop uit; de toestand komt van modelCache.downloadState. De voortgang komt in vlagen binnen
// (chunks, hoogstens 3 meldingen per seconde): de balk loopt per frame naar de laatste melding toe en het
// getal volgt die lijn in stappen van hoogstens 3 per seconde, zodat het gelijkmatig oploopt in plaats van
// te springen of te trillen.

import { m, helpers } from '../stdimports.js';

import { comp as ProgressBar } from '../components/progress_bar.js';

import './model_download.css';


const TWEEN_MS = 1000;   //zo lang doet de balk over de stap naar een nieuwe melding
const TEXT_INTERVAL_MS = 333;   //het getal verspringt hoogstens 3x per seconde

const size = (bytes) => helpers.general.displayFileSize(bytes);

export const comp = {

    oncreate(vnode) {
        sync(vnode);
    },

    onupdate(vnode) {
        sync(vnode);
    },

    onremove(vnode) {
        cancelAnimationFrame(vnode.state.raf);
    },

    //vnode.attrs: {
    //    download: object    zie modelCache.downloadState: { label, progress, cancel() } tijdens een download
    //                        (progress.phase 'unpacking': de bytes zijn binnen en worden uitgepakt),
    //                        anders { kind, label, size, error, start() }
    //}
    view(vnode) {
        const { download } = vnode.attrs;
        const p = download.progress;
        const shown = p ? Math.min(vnode.state.shown ?? p.done, p.done) : 0;

        return (
            <div class='comp model_download'>
                <If condition={!p}>
                    <div class='offer'>
                        <If condition={download.error}>
                            <div class='message txt_error'>{download.error}</div>
                        </If>
                        <button class='btn_primary' onclick={() => download.start()}>
                            <i class='fa-solid fa-download'></i>&nbsp; download {download.kind} <small>{download.kind === 'model' ? download.label : ''} {download.size}</small>
                        </button>
                    </div>
                </If>
                <If condition={p}>
                    <div class='running'>
                        <div class='name'>{p.phase === 'unpacking' ? 'unpacking' : 'downloading'} {download.label}</div>
                        <div class='progress'>
                            <ProgressBar fraction={p.total ? shown / p.total : 0} />
                            <span class='text'>{size(Math.min(vnode.state.textShown ?? shown, shown))} / {size(p.total)}</span>
                            <button class='btn_narrow' onclick={() => download.cancel()}>cancel</button>
                        </div>
                    </div>
                </If>
            </div>
        )
    },

}

function percent(done, total) {
    return `${total ? (100 * done / total).toFixed(1) : 0}%`;
}

//een nieuwe melding: vanaf wat er nu staat in TWEEN_MS naar de gemelde waarde; zonder voortgang stopt de lus
function sync(vnode) {
    const st = vnode.state;
    const p = vnode.attrs.download.progress;
    if (!p) {
        cancelAnimationFrame(st.raf);
        st.raf = null;
        st.shown = null;
        st.target = null;
        st.textShown = null;
        return;
    }
    if (st.target !== p.done) {
        st.from = Math.min(st.shown ?? p.done, p.done);
        st.target = p.done;
        st.since = performance.now();
    }
    if (!st.raf) tick(vnode);
}

//per frame de balk en het getal bijwerken, buiten Mithril om (de view tekent dezelfde waarde bij een redraw)
function tick(vnode) {
    const st = vnode.state;
    const p = vnode.attrs.download.progress;
    if (!p) { st.raf = null; return; }

    const t = Math.min(1, (performance.now() - st.since) / TWEEN_MS);
    st.shown = st.from + (st.target - st.from) * t;
    const fill = vnode.dom.querySelector('.fill');
    const text = vnode.dom.querySelector('.text');
    if (fill) fill.style.width = percent(st.shown, p.total);
    const now = performance.now();
    if (text && now - (st.textAt || 0) >= TEXT_INTERVAL_MS) {
        st.textAt = now;
        st.textShown = st.shown;
        text.textContent = `${size(st.shown)} / ${size(p.total)}`;
    }

    st.raf = requestAnimationFrame(() => tick(vnode));
}
