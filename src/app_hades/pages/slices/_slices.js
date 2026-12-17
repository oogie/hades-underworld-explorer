// Werkblad Slices: koppelt de gedeelde werkbladdelen aan de slice-parameters en het SliceTool. De
// creatiestroom (maken, afbreken, terugzetten, verwijderen) komt uit creation_flow.js. Alle state
// staat in `state` (buiten de component, zodat hij blijft staan bij navigeren weg en terug).

import { m } from '../../../shared/stdimports.js';

import { comp as Workbench } from '../../../shared/workbench/workbench.js';
import { createWorkbenchState } from '../../../shared/workbench/workbench_state.js';
import { createCreationFlow } from '../../../shared/workbench/creation_flow.js';
import { comp as DropZone } from '../../../shared/workbench/drop_zone.js';
import { registerImporter, importSettingsFile } from '../../../shared/workbench/settings_import.js';
import { createSliceTool } from '../../../shared/workbench/tools/slice_tool.js';
import { sliceParams, sliceFrameCount } from '../../../shared/params/slice_params.js';
import { createLabel } from '../../../shared/params/common.js';
import { ICONS } from '../../../shared/components/icons.js';
import {
    sanitizeSliceGeometry, seedPathType, activeModel, withActiveModel, hasPlacement,
    flipDirection, reverseSeries, equalizeLengths, sliceWithin, modeOf, isAzimuthMode, isPairMode, isRotateMode, isPathMode,
} from '../../../shared/geo/slicepath.js';
import { LIMITS as ARC_LIMITS } from '../../../shared/geo/slicearc.js';


//geen vaste beginplek: elk padtype krijgt zijn figuur van "new …" zodra het voor het eerst in beeld komt
const state = createWorkbenchState({ kind: 'slice', defs: sliceParams, frameCount: sliceFrameCount });
const flow = createCreationFlow(state);
//een instellingenbestand van deze soort, ook als het op de andere pagina gesleept wordt (settings_import.js)
registerImporter('slice', (spec) => flow.importSettings(spec));

//melding in het paneel na het wisselen van vorm (een lijn die ingekort is); weg bij de volgende wijziging
let notice = '';

const sliceTool = createSliceTool({
    getGeometry: () => state.spec.geometry,
    //de modus is het padtype, of de variant ervan met doorsnedes als punt + azimut + lengte (modeOf)
    getMode: () => modeOf(state.spec.params),
    getCount: () => state.spec.params.profileCount,
    //bij een draaireeks: ligt het draaipunt aan het begin of in het midden van elke doorsnede
    getPivot: () => state.spec.params.rotatePivot,
    //bij een reeks langs een pad: ligt het pad aan het begin of in het midden van elke doorsnede
    getAnchor: () => state.spec.params.pathAnchor,
    //"add points" ging aan of uit (de knop, Esc, een andere slicing mode): de knop moet meekleuren
    onAdding: () => m.redraw(),
    isLinked: () => isPairMode(modeOf(state.spec.params)) && Boolean(state.spec.params.linkedLength),
    onChange: (geometry) => { notice = ''; state.update({ geometry }); },
});

//bij het eerste bezoek is het padtype nog niet geplaatst: dan doen we wat een klik op "new …" doet
const tool = {
    ...sliceTool,
    attach(map) {
        sliceTool.attach(map);
        if (!hasPlacement(state.spec.geometry, modeOf(state.spec.params))) drawNew();
    },
};

const DRAW_LABELS = {
    simple: { icon: ICONS.profile, text: 'recenter profile', title: 'Draw a fresh profile in the middle of the current map view; the shape resets' },
    line: { icon: ICONS.profiles, text: 'recenter profiles', title: 'Draw fresh profiles A and B in the middle of the current map view; the shape resets' },
    curve: { icon: ICONS.curve, text: 'recenter profiles', title: 'Draw fresh profiles A and B in the middle of the current map view; the curve starts straight' },
    rotate: { icon: ICONS.rotate, text: 'recenter profiles', title: 'Put the pivot in the middle of the current map view; the shape resets' },
    path: { icon: ICONS.path, text: 'recenter path', title: 'Draw a fresh path of three points in the middle of the current map view; the path resets' },
};


export const page = {

    oninit() {
        //oude of kapotte sessiegeometrie wordt hier rechtgezet, zodat de rest er blind op kan rekenen
        state.update({ geometry: sanitizeSliceGeometry(state.spec.geometry) }, { redraw: false });
        flow.init();
    },

    view() {
        const params = state.spec.params;
        const draw = DRAW_LABELS[params.pathType] || DRAW_LABELS.simple;

        return (
            <div class='page slices'>
                <Workbench title='Slices' state={state} defs={sliceParams} options={flow.options()} tool={tool}
                    mapButton={[
                        <button key='draw' onclick={() => drawNew()} disabled={state.isDrawn()} title={draw.title}>{m(draw.icon)} {draw.text}</button>,
                        //geen <If> hier: een gat (null) in een keyed lijst laat Mithril struikelen
                        //een draaireeks heeft geen "flip left/right": de doorsnedes draaien al om het draaipunt
                        ...(params.pathType === 'rotate' ? [] : [
                            <button key='flip' onclick={() => flip()} title='Swap start and end of each profile: left and right change places in the image'>
                                <i class='fa-light fa-reflect-horizontal'></i>&nbsp; flip left/right
                            </button>,
                        ]),
                        ...(params.pathType === 'simple' ? [] : [
                            <button key='reverse' onclick={() => reverse()}
                                title={params.pathType === 'rotate'
                                    ? 'Turn the other way: the series starts where it ended, the frames come in reverse order'
                                    : params.pathType === 'path'
                                        ? 'Walk the path the other way: the same profiles, the frames come in reverse order'
                                        : 'Swap profiles A and B: the series runs the other way, the frames come in reverse order'}>
                                <i class='fa-light fa-arrow-right-arrow-left'></i>&nbsp; reverse {params.pathType} direction
                            </button>,
                        ]),
                        //een pad: zolang deze knop aan staat zet elke klik op de kaart een punt aan het eind van het pad
                        ...(params.pathType !== 'path' ? [] : [
                            <button key='add' class={sliceTool.isAdding() ? 'btn_primary' : ''} aria-pressed={sliceTool.isAdding() ? 'true' : 'false'}
                                onclick={() => sliceTool.setAdding(!sliceTool.isAdding())}
                                title='While this is on, every click on the map adds a point to the end of the path. Press Esc or click here again to stop. Drag a point to move it, double-click it to remove it.'>
                                <i class='fa-light fa-plus'></i>&nbsp; {sliceTool.isAdding() ? 'adding points…' : 'add points'}
                            </button>,
                        ]),
                    ]}
                    onParam={(key, value) => setParam(key, value)}
                    onCreate={() => flow.create()}
                    onCancel={() => flow.cancel()}
                    onRestore={(creation) => flow.restore(creation)}
                    onReset={() => flow.reset()}
                    onDelete={(creation) => flow.remove(creation)}
                    download={flow.download()} blockedBy={flow.blockedBy()}
                    createLabel={createLabel(params, sliceFrameCount(params), { restart: Boolean(state.restartId()) })}
                    message={flow.message() || notice}
                    onImport={(file) => importSettingsFile(file)} />
                <DropZone text='Drop a HADES settings file here to create it' onFile={(file, count) => importSettingsFile(file, count)} />
            </div>
        )
    },

}

//wisselen van padtype neemt de plaatsing mee; gelijke lengtes aanzetten trekt B meteen gelijk aan A
function setParam(key, value) {
    const params = state.spec.params;

    if (key === 'model') return flow.selectModel(value);

    notice = '';

    //ook wisselen van invoervorm (sliceInput: eindpunten of punt + azimut + lengte) neemt de lijn over
    if ((key === 'pathType' || key === 'sliceInput') && value !== params[key]) {
        const from = modeOf(params);
        const to = modeOf({ ...params, [key]: value });
        //twee eindpunten kunnen niet langer dan 179°: een langere lijn wordt bij het verlaten van de azimutvorm ingekort
        const current = activeModel(state.spec.geometry, params);
        //(een draaireeks geeft zijn eerste richting door, ook die kan langer zijn)
        //(een pad neemt niets over, dus daar wordt ook niets ingekort)
        if ((isAzimuthMode(from) || isRotateMode(from)) && !isAzimuthMode(to) && !isRotateMode(to) && !isPathMode(to) && current) {
            const longest = Math.max(...(isPairMode(from) ? [current.a, current.b] : [current]).map((profile) => profile.length));
            if (longest > ARC_LIMITS.maxLength) {
                notice = !isPairMode(from)
                    ? `The profile was ${longest.toFixed(1)}° long. Defined by start & end it can be at most ${ARC_LIMITS.maxLength}°, so it has been shortened.`
                    : `A profile was ${longest.toFixed(1)}° long. Defined by start & end a profile can be at most ${ARC_LIMITS.maxLength}°, so it has been shortened.`;
            }
        }
        //een reekstype dat nog nooit geplaatst is krijgt zijn figuur alsof je op "new …" klikt
        let geometry = seedPathType(state.spec.geometry, from, to);
        const view = tool.visibleView();
        const place = !hasPlacement(geometry, to) && view;
        if (place) geometry = sliceWithin(view, geometry, to);
        //met "always equal" krijgt de meegenomen B de lengte van A (de oude B kan van een andere figuur zijn)
        if (isPairMode(to) && params.linkedLength && hasPlacement(geometry, to)) {
            const model = activeModel(geometry, { ...params, [key]: value });
            geometry = withActiveModel(geometry, to, equalizeLengths(model, 'a'));
        }
        state.update({ geometry }, { redraw: false });
        if (place) state.markDrawn();
    }
    if (key === 'linkedLength' && value && isPairMode(modeOf(params)) && activeModel(state.spec.geometry, params)) {
        const model = equalizeLengths(activeModel(state.spec.geometry, params), 'a');
        state.update({ geometry: withActiveModel(state.spec.geometry, modeOf(params), model) }, { redraw: false });
    }

    state.setParam(key, value);
}

//de knop staat daarna uit tot de vorm of de kaart beweegt (state.isDrawn)
function drawNew() {
    const view = tool.visibleView();
    if (!view) return;
    notice = '';
    state.update({ geometry: sliceWithin(view, state.spec.geometry, modeOf(state.spec.params)) });
    state.markDrawn();
}

function flip() {
    const params = state.spec.params;
    const model = activeModel(state.spec.geometry, params);
    if (model) state.update({ geometry: withActiveModel(state.spec.geometry, modeOf(params), flipDirection(model, modeOf(params))) });
}

//bij een reeks: A en B ruilen, zodat de reeks van de andere kant begint; een draaireeks draait andersom
function reverse() {
    const params = state.spec.params;
    const model = activeModel(state.spec.geometry, params);
    if (model && params.pathType !== 'simple') state.update({ geometry: withActiveModel(state.spec.geometry, modeOf(params), reverseSeries(model)) });
}

