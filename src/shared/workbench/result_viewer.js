// De resultaatviewer, in het tabblad naast de kaart: voortgang tijdens het maken, daarna het plaatje
// (of de film) met een balk eronder om door de frames te bladeren en de downloadknop met zijn menu.
// Fouten in gewone taal, met de technische tekst uitklapbaar eronder.

import { m } from '../stdimports.js';

import { blobUrl } from './blob_urls.js';
import { comp as DownloadMenu } from './download_menu.js';
import { comp as MenuAnchor } from '../components/menu_anchor.js';
import { comp as ProgressBar } from '../components/progress_bar.js';
import { friendlyError } from '../helpers/friendly_error.js';
import { general } from '../helpers/general.js';

import './result_viewer.css';


//"… ago" verloopt; zo vaak wordt de viewer ververst
const AGO_TICK_MS = 30000;


export const comp = {

    oncreate(vnode) {
        vnode.state.tick = setInterval(() => m.redraw(), AGO_TICK_MS);
    },

    onremove(vnode) {
        clearInterval(vnode.state.tick);
    },

    //vnode.attrs: {
    //    creation: creatie uit de store (of null)
    //    progress: {elapsedMs, sections: [{key, label, weight, fill, active, counter}]} zolang hij loopt (of null), zie jobs/creation_progress.js
    //    frame: index van het getoonde frame
    //    onFrame: function(index)
    //    onCancel: function()
    //    onDelete: function()     (optional) verwijdert de creatie uit de history
    //    removing: bool           (optional) dat verwijderen loopt: spinner op de knop
    //    onRestart: function()    (optional) maakt een afgebroken of onderbroken creatie opnieuw
    //    restartLabel: string     (optional) tekst op die knop, dezelfde als op de create-knop
    //    createLabel: string      (optional) wat er op de create-knop staat, voor de lege viewer
    //    stale: bool              (optional) de instellingen zijn veranderd sinds dit resultaat: grijs kader erover
    //    onReset: function()      (optional) de knop in de overlay: instellingen terug
    //    elsewhere: bool          (optional) een 'running' creatie die een andere tab aan het maken is
    //}
    view(vnode) {
        const { creation, progress, frame = 0, onFrame, onCancel, onDelete, onRestart, restartLabel, createLabel, stale, onReset, elsewhere = false, removing = false } = vnode.attrs;

        if (!creation) {
            return (
                <div class='comp result_viewer'>
                    <p class='txt_default_lesser placeholder'>
                        {/* .cue: hier begint de geschetste pijl naar de create-knop (workbench.js) */}
                        Your result will appear here. Set the parameters and press <b class='cue'>{createLabel || 'create image'}</b>.
                    </p>
                </div>
            )
        }

        const frames = creation.frames || [];
        const video = creation.video || null;
        const current = video ? null : frames[Math.min(frame, frames.length - 1)] || null;
        const videoUrl = video ? blobUrl(video.blobId) : '';
        const menuOpen = vnode.state.menuOpen && creation.status !== 'running';
        const failure = creation.status === 'error' ? friendlyError(creation.error) : null;
        //klaar, maar niet elk frame: de mislukte staan regel voor regel in creation.error
        const partial = creation.status === 'done' && creation.error ? creation.error.split('\n').filter(Boolean) : [];
        const made = creation.status === 'done' ? madeLine(creation) : '';

        return (
            <div class={`comp result_viewer ${creation.status}`}>
                <If condition={stale}>
                    <div class='stale' onbeforeremove={leaveStale}>
                        <p>The parameters have changed since this result was made.</p>
                        <If condition={onReset}>
                            <button class='btn_narrow reset' onclick={onReset}>reset parameters</button>
                        </If>
                    </div>
                </If>
                {/* 'running' zonder voortgang: de pagina is herladen terwijl hij liep, dus hij komt nooit af;
                    net als "cancelled" in het midden, zoals de lege viewer */}
                <If condition={creation.status === 'running' && !progress && elsewhere}>
                    <p class='txt_default_lesser placeholder'><i class='fa-solid fa-spinner fa-spin'></i>&nbsp; This is being made in another tab.</p>
                </If>
                <If condition={creation.status === 'running' && !progress && !elsewhere}>
                    {stopped(<span><b>Interrupted.</b> The page was reloaded while this was being made.</span>, onDelete, onRestart, restartLabel, removing)}
                </If>
                <If condition={creation.status === 'running' && progress}>
                    <div class='progress'>
                        <div class='elapsed'>{mmss(progress?.elapsedMs)}</div>
                        {/* .step, niet .section: die heeft in hades.css marges van 5 en 10 rem */}
                        <div class='steps'>
                            {(progress?.sections || []).map((step) => (
                                <div class={`step ${step.active ? 'active' : ''} ${step.fill >= 1 ? 'complete' : ''}`}
                                    style={{ flexGrow: step.weight }} key={step.key}>
                                    <ProgressBar smooth fraction={step.fill} />
                                    <div class='label'>
                                        {step.label}
                                        <If condition={step.counter}><span class='counter'> ({step.counter})</span></If>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <button class='btn_narrow cancel' onclick={onCancel}>cancel</button>
                    </div>
                </If>

                <If condition={failure}>
                    <div class='failure alert'>
                        <span class='icon'><i class='fa-solid fa-triangle-exclamation'></i></span>
                        <div class='text'>
                            <p><b>This did not work.</b> {failure.text}</p>
                            <If condition={failure.details && failure.details !== failure.text}>
                                <details><summary>technical details</summary><pre>{failure.details}</pre></details>
                            </If>
                        </div>
                    </div>
                </If>
                <If condition={creation.status === 'cancelled'}>
                    {stopped(<span><b>Cancelled.</b> This was stopped before it was finished.</span>, onDelete, onRestart, restartLabel, removing)}
                </If>
                <If condition={creation.notice}>
                    <div class='notice alert'>
                        <span class='icon'><i class='fa-solid fa-triangle-exclamation'></i></span>
                        <p class='text'>{creation.notice}</p>
                    </div>
                </If>

                <If condition={video}>
                    <div class='frame'>
                        <div class='image'>
                            <If condition={videoUrl}>
                                <video src={videoUrl} controls loop autoplay muted playsinline></video>
                            </If>
                        </div>
                        <div class='bar'>
                            <div class='caption'>
                                <b>{video.frames} frames at {video.fps} fps</b>
                                <If condition={made}><span class='txt_default_lesser'> · {made}</span></If>
                            </div>
                            {menu(vnode, creation, 0, menuOpen)}
                        </div>
                    </div>
                </If>

                <If condition={current}>
                    <div class='frame'>
                        <div class='image'>
                            <If condition={blobUrl(current.thumbBlobId)}>
                                <img src={blobUrl(current.thumbBlobId)} alt={current.caption} />
                            </If>
                        </div>
                        <div class='bar'>
                            <If condition={frames.length > 1}>
                                <button class='btn_icon btn_narrow nav' disabled={frame <= 0} onclick={() => onFrame(frame - 1)} title='previous image'>
                                    <i class='fa-solid fa-chevron-left'></i>
                                </button>
                            </If>
                            <div class='caption'>
                                <If condition={frames.length > 1}><b class='counter'>{frame + 1}/{frames.length}</b></If>
                                <If condition={made}><span class='txt_default_lesser'>{frames.length > 1 ? ' · ' : ''}{made}</span></If>
                                <If condition={partial.length}>
                                    <details class='partial txt_error'>
                                        <summary>{partial.length} of {frames.length + partial.length} images could not be made</summary>
                                        <pre>{partial.join('\n')}</pre>
                                    </details>
                                </If>
                            </div>
                            <If condition={frames.length > 1}>
                                <button class='btn_icon btn_narrow nav' disabled={frame >= frames.length - 1} onclick={() => onFrame(frame + 1)} title='next image'>
                                    <i class='fa-solid fa-chevron-right'></i>
                                </button>
                            </If>
                            {menu(vnode, creation, frame, menuOpen)}
                        </div>
                    </div>
                </If>
            </div>
        )
    },

}

//"made in 0.93 seconds, 3 minutes ago"; binnen de minuut zonder ouderdom, zonder gemeten tijd (oude creatie) alleen de ouderdom
function madeLine(creation) {
    const ms = (creation.timing?.backendMs || 0) + (creation.timing?.convertMs || 0);
    const ago = general.formatAgo(creation.created);
    if (!ms) return ago ? `made ${ago}` : '';
    return `made in ${general.formatDuration(ms)}${ago ? `, ${ago}` : ''}`;
}

//de downloadknop met het downloadmenu erboven
function menu(vnode, creation, frame, menuOpen) {
    return (
        <MenuAnchor isOpen={menuOpen} onToggle={() => { vnode.state.menuOpen = !vnode.state.menuOpen; }}
            class='btn_icon creation_action' title='Download' label={<i class='fa-solid fa-download'></i>}>
            <If condition={menuOpen}>
                <DownloadMenu creation={creation} frame={frame} openup={true}
                    onClose={() => { vnode.state.menuOpen = false; m.redraw(); }} />
            </If>
        </MenuAnchor>
    )
}

//verstreken tijd als 2:07
//niet afgekomen (cancelled, of onderbroken door herladen): melding in het midden met verwijderen en restart
function stopped(text, onDelete, onRestart, restartLabel, removing = false) {
    return (
        <div class='placeholder stopped'>
            <p class='txt_default_lesser'>{text}</p>
            <div class='actions'>
                <If condition={onDelete}>
                    <button class={`btn_narrow ${removing ? 'disabled' : ''}`} disabled={removing} onclick={onDelete}>
                        {/* wisselende iconen in een span: fontawesome vervangt de <i> door een <svg> */}
                        <If condition={removing}><span><i class='fa-solid fa-spinner fa-spin'></i></span></If>
                        <If condition={!removing}><span><i class='fa-solid fa-trash-can'></i></span></If>
                        &nbsp; {removing ? 'removing…' : 'remove'}
                    </button>
                </If>
                <If condition={onRestart}>
                    <button class='btn_narrow' onclick={onRestart}>{restartLabel || 'restart'}</button>
                </If>
            </div>
        </div>
    )
}

function mmss(ms) {
    const s = Math.max(0, Math.floor((ms || 0) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

//de melding vervaagt (duur als stale_out in result_viewer.css); de DOM blijft zolang staan
const STALE_LEAVE_MS = 200;

function leaveStale(vnode) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    vnode.dom.classList.add('leave');
    return new Promise((resolve) => setTimeout(resolve, STALE_LEAVE_MS));
}
