// Startpagina: korte uitleg, de twee ingangen en de laatste eigen creaties (uit de history van
// deze browser).

import { m, config, helpers } from '../../../shared/stdimports.js';

import { LayerIcon, SliceIcon, KIND_ICONS } from '../../../shared/components/icons.js';
import { listCreations } from '../../../shared/store/creations.js';
import { blobUrl } from '../../../shared/workbench/blob_urls.js';
import { getWorkbenchState } from '../../../shared/workbench/workbench_state.js';

import './_home.css';


const RECENT_COUNT = 6;


export const page = {

    oninit(vnode) {
        vnode.state.recent = [];
        listCreations()
            .then((list) => { vnode.state.recent = list.filter((c) => c.status === 'done' && c.frames.length).slice(0, RECENT_COUNT); })
            .catch(() => { /* zonder opslag geen recente creaties */ })
            .finally(() => m.redraw());
    },

    view(vnode) {
        const base = config.basePath;

        return (
            <div class='page home'>
                <div class='content_width_standard'>
                    <h1>Explore the underworld</h1>
                    <p class='intro'>
                        Look thousands of kilometres into the Earth. Discover sinking ocean plates, rising plumes
                        and the roots of continents. Explore the mantle layer by layer, or cut a vertical slice
                        straight through it.
                    </p>

                    <div class='entries'>
                        <m.route.Link href={base + '/layers'} class='entry unobtrusive'>
                            <h2><LayerIcon />Layers</h2>
                            <p>Horizontal cross-sections at one depth or a series of depths, in a window you draw or for the whole globe.</p>
                        </m.route.Link>

                        <m.route.Link href={base + '/slices'} class='entry unobtrusive'>
                            <h2><SliceIcon />Slices</h2>
                            <p>Vertical cross-sections along a profile, a straight line or a curve, as a single image or a series.</p>
                        </m.route.Link>
                    </div>

                    <If condition={vnode.state.recent.length}>
                        <div class='recent'>
                            <h4>Your recent creations</h4>
                            <div class='cards'>
                                {vnode.state.recent.map((creation) => recentCard(creation))}
                            </div>
                        </div>
                    </If>

                    <div class='explainer'>
                        <h2>What do the generated images mean?</h2>
                        <p>
                            When an earthquake happens, it shakes the whole Earth, a bit like striking a bell. The waves
                            travel right through the planet and are picked up by seismometers all over the world. Through
                            cold, stiff rock they arrive a little early; through hot, soft rock a little late. From
                            millions of these arrival times, researchers work out a three-dimensional picture of the
                            Earth's mantle, much like a CT scan of a patient. That picture is a tomography model.
                        </p>
                        <p>
                            Earthquakes make two kinds of waves. P waves push and pull the rock in the direction they
                            travel, like sound through air. S waves shake it sideways, like a plucked guitar string.
                            A model is made from one of the two, so each model is either a P-wave or an S-wave model.
                            Both show the same kind of structures, but not identically.
                        </p>
                        <p>
                            The colours show how much faster or slower the waves travel compared to the average Earth,
                            in percent. Blue means fast: usually cold rock, such as an old ocean floor sinking into the
                            mantle. Red means slow: usually hot rock, such as a plume rising from deep down. The
                            temperature option turns that into an estimated temperature difference in degrees. It is
                            only an estimate, because rock can also be slow or fast because of what it is made of, not
                            just how hot it is.
                        </p>
                    </div>

                </div>
            </div>
        )
    },

}

//klik: de creatie in zijn eigen werkblad zetten (met alle instellingen) en daarheen gaan
function open(creation) {
    const state = getWorkbenchState(creation.kind);
    if (state) state.show(creation);
    m.route.set(config.basePath + (creation.kind === 'layer' ? '/layers' : '/slices'));
}

function recentCard(creation) {
    const Icon = KIND_ICONS[creation.kind];
    const thumb = blobUrl(creation.frames[0].thumbBlobId);

    return (
        <div class='card' key={creation.id} tabindex='0' role='button'
            title={`Open this ${creation.kind} with its settings`}
            onclick={() => open(creation)} onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(creation); } }}>
            <div class='thumb'><If condition={thumb}><img src={thumb} alt='' /></If></div>
            <If condition={creation.frames.length > 1}><span class='badge'>{creation.frames.length}</span></If>
            <div class='meta'>
                <If condition={Icon}><Icon /></If>
                <span>{helpers.general.formatDay(creation.created)}</span>
            </div>
        </div>
    )
}
