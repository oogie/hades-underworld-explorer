// Het werkblad zelf: een grid met links het podium waarop de kaart (positie) en de
// resultaatviewer dezelfde ruimte delen: de ene vult het podium, de andere staat als klein vierkant in
// een onderhoek en wisselt met een overgang van plaats als je erop klikt. Daarnaast de dieptebalk en
// het parameterpaneel (met de coördinaten), en onderaan de history. Layers en Slices vullen de vakken
// via attrs; de state (spec + ui, waaronder de open weergave) komt uit workbench_state.js. Onder het grid
// een strook wit met, zolang er nog nooit iets gemaakt is, twee geschetste hints voor de eerste stappen.
// Op een smal scherm staat het parameterpaneel ook op het podium, als derde vak tussen positie en resultaat,
// en staat de create-knop los onder het werkblad zodat hij bij elk vak in beeld is.
// Staat er voor deze methode nog geen model in de browser, dan komt eerst alleen de vraag of het
// gekozen model gedownload mag worden; het werkblad verschijnt na een klik op een van de twee knoppen.

import { m } from '../stdimports.js';

import { comp as MapCanvas } from './map_canvas.js';
import { comp as DepthSlider } from './depth_slider.js';
import { comp as ParameterPanel, CreateActions } from './parameter_panel.js';
import { comp as ModelDownload } from './model_download.js';
import { comp as ResultViewer } from './result_viewer.js';
import { comp as History } from './history/history.js';
import { KIND_ICONS } from '../components/icons.js';
import { comp as SketchArrows } from '../components/sketch_arrows.js';
import { modelCache } from '../data/model_cache_state.js';
import { watchNarrow, unwatchNarrow } from './narrow_media.js';
import { EXPORT_CLAIM } from '../tomo_backend/backend_instance.js';
import { projectionKey } from '../geo/projections.js';

import './workbench.css';


const HINT_DELAY_MS = 3000;

export const comp = {

    //vnode.attrs: {
    //    title: 'Layers' | 'Slices'
    //    state: workbenchState        zie workbench_state.js
    //    defs: parameterdefinities
    //    options: {models, products}
    //    tool: kaartgereedschap        { attach, detach, refresh } (optional)
    //    mapButton: vnode              knop linksonder op de kaart (optional)
    //    onParam: function(key, value) (optional, standaard state.setParam)
    //    onGeometry: function(geometry)
    //    onCreate: function()
    //    onCancel: function()
    //    onRestore: function(creation)
    //    onReset: function()           (optional) de instellingen terug naar die van het getoonde resultaat
    //    onDelete: function(creation)  (optional) verwijderen vanuit de viewer
    //    download: object              (optional) het model moet eerst opgehaald worden of er loopt een download:
    //                                  blok onder het paneel en de create-knop uit, zie ModelDownload
    //    blockedBy: 'layer' | 'slice'  (optional) het andere werkblad heeft een creatie lopen: de create-knop uit
    //                                  met een andere tekst (de rekenworker is er één, backend_instance.js)
    //    createLabel: string           (optional) tekst op de create-knop
    //    positionDisabled: bool        (optional) de kaart heeft niets in te stellen (globale layer): geen positievierkant
    //    message: string               (optional) melding in het paneel als er geen create-fout is
    //    onImport: function(file)      (optional) een instellingenbestand gekozen met de knop in het paneel
    //}
    //Enter waar dan ook op de pagina doet wat de create-knop doet, ook zonder focus, en Escape wat de cancel-knop
    //doet. Of een knop zijn focus van Tab of van een muisklik heeft, bepaalt wie Enter krijgt (keyNav, zie enterCreates)
    oninit(vnode) {
        watchNarrow(vnode);
    },

    oncreate(vnode) {
        vnode.state.attrs = vnode.attrs;
        vnode.state.keyNav = false;
        vnode.state.onKey = (e) => {
            if (e.key === 'Tab') vnode.state.keyNav = true;
            else if (e.key === 'Escape') escapeCancels(e, vnode.state.attrs);
            else enterCreates(e, vnode.state.attrs, vnode.state.keyNav);
        };
        vnode.state.onPointer = () => { vnode.state.keyNav = false; };
        document.addEventListener('keydown', vnode.state.onKey);
        document.addEventListener('pointerdown', vnode.state.onPointer);
    },

    onupdate(vnode) {
        vnode.state.attrs = vnode.attrs;
        //gestapeld of niet bepaalt de hoogte van het actieve vak (observeStage): na een wissel opnieuw meten
        if (vnode.state.measuredNarrow !== vnode.state.narrow) vnode.state.measure?.();
    },

    onremove(vnode) {
        unwatchNarrow(vnode);
        document.removeEventListener('keydown', vnode.state.onKey);
        document.removeEventListener('pointerdown', vnode.state.onPointer);
        clearTimeout(vnode.state.hintTimer);
        vnode.state.observer?.disconnect();
    },

    view(vnode) {
        const { title, state, defs, options, tool, mapButton, onCreate, onCancel, onRestore, onReset, onDelete, download, blockedBy, createLabel, positionDisabled } = vnode.attrs;
        const spec = state.spec;
        const ui = state.ui;
        const Icon = KIND_ICONS[state.kind];
        //smal: het paneel staat op het podium en de create-knop eronder; breed kent het vak 'parameters' niet
        const stacked = vnode.state.narrow;
        let tab = ui.tab;
        if (tab === 'parameters' && !stacked) tab = 'position';
        if (tab === 'position' && positionDisabled) tab = 'result';

        //eerste bezoek zonder model: alleen de vraag; zolang de opslag nog gecontroleerd wordt even niets (geen flits)
        const readiness = ui.introDone ? 'ready' : modelCache.readiness(state.kind);
        if (readiness === 'unknown') return <div class='comp workbench'></div>;
        //de download loopt hier, met de voortgang in plaats van de knoppen; het werkblad komt als het model er is
        if (readiness === 'none' && download) {
            return (
                <div class='comp workbench'>
                    <div class='intro'>
                        <h1>Take a look inside the earth</h1>
                        <p>.. but first we need some model data.</p>
                        <If condition={download.progress}>
                            <ModelDownload download={download} />
                        </If>
                        <If condition={!download.progress && download.error}>
                            <p class='txt_error'>{download.error}</p>
                        </If>
                        <If condition={!download.progress}>
                            <div class='actions'>
                                <button onclick={() => { ui.introDone = true; }}>not right now</button>
                                <button class='btn_primary' onclick={() => download.start()}>
                                    <i class='fa-solid fa-download'></i>&nbsp; download {download.size} model data
                                </button>
                            </div>
                        </If>
                    </div>
                </div>
            )
        }
        //nog nooit iets gemaakt en de kaart in beeld: de twee hints onder het grid
        const hints = vnode.state.hintsDue && vnode.state.historyCount === 0 && tab === 'position' && !ui.result && !ui.busy && Boolean(onCreate);
        //zolang er niets te zien is: een geschetste pijl onder "press create …" vandaan, omlaag en met een
        //bocht naar rechts langs de onderrand van het podium (onder de dieptebalk door: de offset duwt de
        //punt omlaag, de rand houdt hem binnen) en schuin omhoog naar de create-knop wijzend
        const arrows = [];
        if (tab === 'result' && !ui.result && onCreate) {
            arrows.push({ from: '.result_viewer .cue', to: '.parameter_panel .create', start: 'bottom', end: 'left',
                within: '.stage', margin: -48, offset: { y: 200 }, angle: 20, gap: 16, bend: { start: 0.7, end: 0.5 } });
        }
        //de hints: van de tekst naar rechts en met een bocht omhoog, tot vlak onder de kaart en tot onder de create-knop
        if (hints) {
            const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
            arrows.push({ from: '.hints .shape', to: '.map_area', start: 'right', end: 'bottom', at: 0.38, offset: { x: 11 * rem }, gap: 12, class: 'hint' });
            //de tekst wipt (workbench.css) in een span binnen .create; de pijl meet de stille buitenkant.
            //Moet het model nog gedownload worden, dan wijst hij naar het downloadblok onder het paneel
            arrows.push({ from: '.hints .create', to: download ? '.side .model_download' : '.parameter_panel .create', start: 'right', end: 'bottom', at: 0.65, gap: 12, class: 'hint late' });
        }

        //de create-knop met zijn melding: breed in het paneel, smal in de create_bar
        const actions = {
            onCreate, busy: ui.busy,
            message: ui.createError || (ui.fieldNotice ? state.fieldMessage() : '') || vnode.attrs.message || '',
            messageKey: ui.fieldNotice,
            createDisabled: Boolean(download) || Boolean(blockedBy),
            createTitle: blockedBy === EXPORT_CLAIM ? 'Wait for the data export to finish'
                : blockedBy ? `Wait for the ${blockedBy} creation to finish, or cancel it`
                : download?.progress ? 'Wait for the download to finish, or cancel it' : 'Download the model first',
            createLabel: blockedBy
                ? <span><i class='fa-solid fa-spinner fa-spin'></i>&nbsp;&nbsp;{blockedBy === EXPORT_CLAIM ? 'exporting data…' : `creating on ${blockedBy}s page…`}</span>
                : createLabel,
        };
        const depth = (
            <DepthSlider values={spec.depth.values}
                onchange={(values) => state.update({ depth: { ...spec.depth, values } })} />
        );
        const panel = (
            <ParameterPanel defs={defs} values={spec.params} errors={ui.errors}
                options={options}
                geometry={spec.geometry}
                onGeometry={vnode.attrs.onGeometry || ((geometry) => state.update({ geometry }))}
                depth={spec.depth.values}
                onDepth={(values) => state.update({ depth: { ...spec.depth, values } })}
                onchange={vnode.attrs.onParam || ((key, value) => state.setParam(key, value))}
                lead={stacked ? depth : null}
                onImport={vnode.attrs.onImport}
                {...(stacked ? {} : actions)} />
        );

        return (
            <div class='comp workbench' data-kind={state.kind}>
                <h1><If condition={Icon}><Icon /></If>{title}</h1>

                {/* de hints komen pas na een paar seconden, als de gebruiker het werkblad even heeft bekeken */}
                <div class='desk' oncreate={() => { vnode.state.hintTimer = setTimeout(() => { vnode.state.hintsDue = true; m.redraw(); }, HINT_DELAY_MS); }}>
                    <div class='bench'>
                        {/* breed staat het paneel als eerste in de DOM, zodat Tab vanuit het menu meteen bij de parameters komt
                            (en niet eerst langs de kaart); de volgorde op het scherm komt uit workbench.css (order) */}
                        <If condition={!stacked}>
                            <div class='side'>
                                {panel}
                                <If condition={download}>
                                    <ModelDownload download={download} />
                                </If>
                            </div>
                        </If>

                        {/* alle panelen staan er altijd (Leaflet houdt zijn maat); de niet-actieve zijn vierkante
                            uitsneden onderin, met een knop eroverheen om te wisselen */}
                        <div class={`stage ${positionDisabled ? '' : 'pip'}`}
                            oncreate={(v) => observeStage(v.dom, vnode.state)}>
                            <div class={`panel map_area ${positionDisabled ? 'hidden' : tab === 'position' ? 'active' : 'thumb'}`}>
                                <div class='content'>
                                    <MapCanvas view={spec.mapView} tool={tool} projection={projectionKey(spec.params.mapProjection, spec.params.mapPole)} centre={spec.params.mapCentre}
                                        onMove={(view) => state.update({ mapView: view }, { redraw: false })} />
                                    <If condition={mapButton}>
                                        <div class='map_button'>{mapButton}</div>
                                    </If>
                                </div>
                                <If condition={!positionDisabled && tab !== 'position'}>
                                    <button class='switch' title='Show the position' onclick={() => { ui.tab = 'position'; }}>
                                        <span><i class='fa-solid fa-location-dot'></i>&nbsp; Position</span>
                                    </button>
                                </If>
                            </div>
                            <If condition={stacked}>
                                <div class={`panel param_area ${tab === 'parameters' ? 'active' : 'thumb'}`}>
                                    {/* met de dieptebalk (daar horizontaal) bovenin het paneel, zie lead */}
                                    <div class='content'>{panel}</div>
                                    <If condition={tab !== 'parameters'}>
                                        <button class='switch' title='Show the parameters' onclick={() => { ui.tab = 'parameters'; }}>
                                            <span><i class='fa-solid fa-sliders'></i>&nbsp; Parameters</span>
                                        </button>
                                    </If>
                                </div>
                            </If>
                            <div class={`panel result_area ${tab === 'result' ? 'active' : 'thumb'}`}>
                                <div class='content'>
                                    {/* de voortgang hoort bij de lopende creatie; toont de viewer een andere, dan niet */}
                                    <ResultViewer creation={ui.result} progress={ui.result && ui.result.id === ui.running?.id ? ui.progress : null} frame={ui.frame}
                                        onFrame={(frame) => { ui.frame = frame; }}
                                        onCancel={onCancel}
                                        stale={Boolean(ui.result) && !ui.busy && !state.matchesResult()} onReset={onReset}
                                        onRestart={onCreate && !ui.busy && state.restartId() ? onCreate : null} restartLabel={createLabel} createLabel={createLabel}
                                        elsewhere={ui.elsewhere}
                                        onDelete={onDelete && ui.result && !ui.elsewhere ? () => onDelete(ui.result) : null}
                                        removing={Boolean(ui.result) && ui.removing === ui.result.id} />
                                </div>
                                {/* wisselende iconen in een span: fontawesome vervangt de <i> door een <svg>, en Mithril mag die
                                    niet als buurelement gebruiken bij het invoegen */}
                                <If condition={tab !== 'result'}>
                                    <button class='switch' title='Show the result' onclick={() => { ui.tab = 'result'; }}>
                                        <If condition={ui.busy}><span><i class='fa-solid fa-spinner fa-spin'></i>&nbsp; Result</span></If>
                                        <If condition={!ui.busy}><span><i class='fa-solid fa-image'></i>&nbsp; Result</span></If>
                                    </button>
                                </If>
                            </div>
                        </div>

                        <If condition={!stacked}>{depth}</If>

                    </div>

                    {/* smal: de create-knop (en het downloadblok) direct onder het werkblad, bij elk vak in beeld */}
                    <If condition={stacked && (onCreate || actions.message || download)}>
                        <div class='create_bar'>
                            <CreateActions {...actions} />
                            <If condition={download}>
                                <ModelDownload download={download} />
                            </If>
                        </div>
                    </If>

                    {/* de strook wit onder het grid; de hints staan links (bij de kaart) en rechts onder de create-knop */}
                    <div class='hints'>
                        <If condition={hints}>
                            <p class='hint shape txt_default_lesser'>edit the shape on the map ..</p>
                        </If>
                        <If condition={hints}>
                            <p class='hint create txt_default_lesser'><span>.. and look inside the earth</span></p>
                        </If>
                    </div>

                    <SketchArrows arrows={arrows} />
                </div>

                <History kind={state.kind} version={ui.historyVersion} selectedId={ui.result?.id} runningId={ui.running?.id || null}
                    onRestore={onRestore || ((creation) => state.restore(creation))}
                    onRemoved={(id) => { if (ui.result?.id === id) state.setResult(null); }}
                    onCount={(n) => { vnode.state.historyCount = n; }} />
            </div>
        )
    },

}


//Escape breekt de lopende creatie af. Een open dialoog of menu houdt Escape zelf (die sluit erop)
function escapeCancels(e, { onCancel, state }) {
    if (e.defaultPrevented || !onCancel || !state.ui.busy) return;
    if (document.querySelector('[role="dialog"], .positionaldialog.open')) return;
    e.preventDefault();
    onCancel();
    m.redraw();
}

//Enter maakt de creatie, met dezelfde voorwaarden als de knop (createDisabled, busy). Niet als een select, tekstvak
//of dialoog de toets zelf afhandelt. Een knop of link houdt Enter alleen als de focus er met Tab kwam (keyNav, de
//browser toont dan de focus-ring); na een muisklik op een keuzeknopje maakt Enter gewoon de creatie. In een
//invulveld eerst de focus weghalen: dat bevestigt de getypte waarde (FieldInput schrijft bij change)
function enterCreates(e, { onCreate, download, blockedBy, state }, keyNav) {
    if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target;
    const tag = target?.tagName;
    if (tag === 'SELECT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
    if ((tag === 'BUTTON' || tag === 'A') && keyNav) return;
    if (target?.closest?.('[role="dialog"]') || document.querySelector('[role="dialog"]')) return;
    if (!onCreate || state.ui.busy || download || blockedBy) return;

    e.preventDefault();
    if (tag === 'INPUT') target.blur();
    onCreate();
    m.redraw();
}

//meet het podium en zet de maten als CSS-variabelen op het element: het vierkant (iets breder dan hoog, zodat
//"Parameters" op één regel past; smal passen er drie naast elkaar) is een gevulde uitsnede van het hele paneel
//(dekkend geschaald, gecentreerd), zie workbench.css. Gestapeld staan de vierkanten binnen het podium onder het
//actieve vak, dat daarvoor een rij lager is: --stage-h is dan de hoogte van het vak, niet van het podium
const THUMB_GAP = 12;   //px, gelijk aan --gap in workbench.css

function observeStage(el, state) {
    const measure = () => {
        const w = el.clientWidth;
        const full = el.clientHeight;
        if (!w || !full) return;
        const thumbH = Math.min(90, Math.round(Math.min(w, full) / 3.5));
        const h = full - (state.narrow ? thumbH + THUMB_GAP : 0);
        state.measuredNarrow = state.narrow;
        const thumbW = Math.max(thumbH, Math.min(Math.round(thumbH * 1.35), Math.floor((w - 4 * THUMB_GAP) / 3)));
        const scale = Math.max(thumbW / w, thumbH / h);
        el.style.setProperty('--stage-w', `${w}px`);
        el.style.setProperty('--stage-h', `${h}px`);
        el.style.setProperty('--thumb-w', `${thumbW}px`);
        el.style.setProperty('--thumb-h', `${thumbH}px`);
        el.style.setProperty('--thumb-scale', String(scale));
        el.style.setProperty('--thumb-shift-x', `${(thumbW - w * scale) / 2}px`);
        el.style.setProperty('--thumb-shift-y', `${(thumbH - h * scale) / 2}px`);
    };
    state.measure = measure;
    if (typeof ResizeObserver !== 'undefined') {
        state.observer = new ResizeObserver(measure);
        state.observer.observe(el);
    }
    measure();
}
