// Werkblad Layers: koppelt de gedeelde werkbladdelen aan de layer-parameters en het tekengereedschap.
// De creatiestroom (maken, afbreken, terugzetten, verwijderen) komt uit creation_flow.js. Alle state
// staat in `state` (buiten de component, zodat hij blijft staan bij navigeren weg en terug).

import { m, config } from '../../../shared/stdimports.js';

import { comp as Workbench } from '../../../shared/workbench/workbench.js';
import { createWorkbenchState } from '../../../shared/workbench/workbench_state.js';
import { createCreationFlow } from '../../../shared/workbench/creation_flow.js';
import { comp as DropZone } from '../../../shared/workbench/drop_zone.js';
import { registerImporter, importSettingsFile } from '../../../shared/workbench/settings_import.js';
import { createLayerBoundsTool } from '../../../shared/workbench/tools/layer_bounds_tool.js';
import { layerParams, layerFrameCount, isDepthSeries } from '../../../shared/params/layer_params.js';
import { createLabel } from '../../../shared/params/common.js';
import { sanitizeWindow, windowWithin } from '../../../shared/geo/layerwindow.js';


//geen vaste beginplek: het eerste venster komt van "new bounds" zodra de kaart er is
const state = createWorkbenchState({ kind: 'layer', defs: layerParams, frameCount: layerFrameCount });
const flow = createCreationFlow(state);
//een instellingenbestand van deze soort, ook als het op de andere pagina gesleept wordt (settings_import.js)
registerImporter('layer', (spec) => flow.importSettings(spec));

function toolMode(params) {
    if (params.mode !== 'global') return 'windowed';
    return params.globalView === 'free' ? 'centre' : 'hidden';
}

const boundsTool = createLayerBoundsTool({
    getWindow: () => state.spec.geometry,
    getMode: () => toolMode(state.spec.params),
    onChange: (patch) => state.update({ geometry: sanitizeWindow({ ...state.spec.geometry, ...patch }) }),
});

//bij het eerste bezoek is er nog geen venster: dan doen we wat een klik op "new bounds" doet
const tool = {
    ...boundsTool,
    attach(map) {
        boundsTool.attach(map);
        if (!state.spec.geometry) drawNewBounds();
    },
};


export const page = {

    oninit() {
        flow.init();
    },

    view() {
        const params = state.spec.params;

        return (
            <div class='page layers'>
                <Workbench title='Layers' state={state} defs={layerParams} options={flow.options()} tool={tool}
                    mapButton={
                        <If condition={state.spec.params.mode === 'windowed'}>
                            <button onclick={() => drawNewBounds()} disabled={state.isDrawn()} title='Draw fresh bounds in the middle of the current map view; the window resets'><i class='fa-light fa-vector-square'></i>&nbsp; recenter bounds</button>
                        </If>
                    }
                    onParam={(key, value) => setParam(key, value)}
                    onCreate={() => flow.create()}
                    onCancel={() => flow.cancel()}
                    onRestore={(creation) => flow.restore(creation)}
                    onReset={() => flow.reset()}
                    onDelete={(creation) => flow.remove(creation)}
                    download={flow.download()} blockedBy={flow.blockedBy()}
                    createLabel={createLabel(params, layerFrameCount(params), { restart: Boolean(state.restartId()) })}
                    positionDisabled={params.mode === 'global' && params.globalView !== 'free'}
                    message={flow.message()}
                    onImport={(file) => importSettingsFile(file)} />
                <DropZone text='Drop a HADES settings file here to create it' onFile={(file, count) => importSettingsFile(file, count)} />
            </div>
        )
    },

}

//meer dan één laag is een reeks met twee handvatten op de dieptebalk, één laag heeft er één
function setParam(key, value) {
    if (key === 'model') return flow.selectModel(value);
    if (key === 'depthCount') {
        const params = state.spec.params;
        const series = isDepthSeries({ ...params, depthCount: value });
        if (series !== isDepthSeries(params)) {
            const [first, second] = state.spec.depth.values;
            const values = series ? [first, second ?? Math.min(config.depth.max, first + 500)] : [first];
            state.update({ depth: { ...state.spec.depth, values } }, { redraw: false });
        }
    }
    state.setParam(key, value);
}

//de knop staat daarna uit tot de vorm of de kaart beweegt (state.isDrawn)
function drawNewBounds() {
    const view = tool.visibleView();
    if (!view) return;
    state.update({ geometry: windowWithin(view) });
    state.markDrawn();
}

