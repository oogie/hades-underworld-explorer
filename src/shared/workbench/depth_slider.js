// Dieptebalk met één of twee handvatten en markers (410, 660, 2891 km). De schaal is stuksgewijs
// lineair: de bovenmantel (tot 660 km) krijgt een derde van de balk, zodat de ondiepe dieptes waar
// het meeste gebeurt niet op een paar pixels samenvallen. Verticaal naast de kaart; op smalle
// schermen (gestapeld werkblad) horizontaal eronder.

import { m, config } from '../stdimports.js';

import { watchNarrow, unwatchNarrow } from './narrow_media.js';

import './depth_slider.css';


const SPLIT_KM = 660;
const SPLIT_FRACTION = 1 / 3;

//de balk zet op tientallen kilometers (0, 10, 20, …); via het veld in het paneel kan elke waarde.
//Met Shift (of Ctrl/Alt, net als de kaartgrepen) op vijftigtallen; het handvat kleurt dan rood
export const SLIDER_STEP_KM = 10;
export const SHIFT_STEP_KM = 50;

export function depthToFraction(km, { min, max }) {
    const value = Math.min(max, Math.max(min, km));
    if (value <= SPLIT_KM) return (value - min) / (SPLIT_KM - min) * SPLIT_FRACTION;
    return SPLIT_FRACTION + (value - SPLIT_KM) / (max - SPLIT_KM) * (1 - SPLIT_FRACTION);
}

export function fractionToDepth(fraction, { min, max }) {
    const f = Math.min(1, Math.max(0, fraction));
    if (f <= SPLIT_FRACTION) return Math.round(min + f / SPLIT_FRACTION * (SPLIT_KM - min));
    return Math.round(SPLIT_KM + (f - SPLIT_FRACTION) / (1 - SPLIT_FRACTION) * (max - SPLIT_KM));
}


export const comp = {

    //vnode.attrs: {
    //    values: [km] of [kmMin, kmMax]
    //    onchange: function(values)
    //    min, max: km (optional, standaard uit config.depth)
    //    markers: [{km, label, dashed}] (optional)   dashed: gestreepte lijn (de mantelgrenzen)
    //}
    oninit(vnode) {
        watchNarrow(vnode);
    },

    onremove(vnode) {
        unwatchNarrow(vnode);
    },

    view(vnode) {
        const range = { min: vnode.attrs.min ?? config.depth.min, max: vnode.attrs.max ?? config.depth.max };
        const markers = vnode.attrs.markers ?? config.depth.markers;
        const values = vnode.attrs.values;
        const horizontal = vnode.state.narrow;   //onder de stapelgrens ligt de balk
        //positie langs de balk: top bij verticaal, left bij horizontaal
        const at = (km) => ({ [horizontal ? 'left' : 'top']: `${depthToFraction(km, range) * 100}%` });

        return (
            <div class={`comp depth_slider ${horizontal ? 'horizontal' : 'vertical'}`}>
                <h4>Depth</h4>
                <div class='track' onpointerdown={(e) => startDrag(vnode, e, range, horizontal)}>
                    <div class='rail'></div>
                    <If condition={values.length === 2}>
                        <div class='fill' style={{
                            ...at(values[0]),
                            [horizontal ? 'width' : 'height']: `${(depthToFraction(values[1], range) - depthToFraction(values[0], range)) * 100}%`,
                        }}></div>
                    </If>

                    {markers.map((marker) => (
                        <div class={`marker ${marker.dashed ? 'dashed' : ''}`} style={at(marker.km)}>
                            <span class='label'>{marker.label}</span>
                            <span class='km'>{marker.km}km</span>
                        </div>
                    ))}

                    {values.map((km, index) => (
                        <div class={`handle ${vnode.state.snapped === index ? 'snapped' : ''}`} data-index={index} tabindex='0' role='slider'
                            title='drag (hold Shift to snap to 50 km)'
                            aria-label={values.length === 2 ? (index === 0 ? 'shallowest depth' : 'deepest depth') : 'depth'}
                            aria-orientation={horizontal ? 'horizontal' : 'vertical'}
                            aria-valuemin={range.min} aria-valuemax={range.max} aria-valuenow={km} aria-valuetext={`${km} km`}
                            style={at(km)}
                            onkeydown={(e) => onKey(vnode, e, index, range)}>
                            {km}km
                        </div>
                    ))}
                </div>
            </div>
        )
    },

}

//alleen het bewogen handvat (index) snapt op de stap; de andere waarde blijft wat hij was (bijv. 32 uit het veld)
function emit(vnode, values, range, index, step = SLIDER_STEP_KM) {
    //de uitersten van de balk (bijv. 2891) blijven exact bereikbaar
    const snap = (v) => (v <= range.min ? range.min : v >= range.max ? range.max : Math.round(v / step) * step);
    const sorted = values.map((v, i) => (i === index ? snap(v) : v));
    if (sorted.length === 2 && sorted[0] > sorted[1]) sorted.reverse();
    vnode.attrs.onchange?.(sorted);
}

//slepen: het dichtstbijzijnde handvat volgt de aanwijzer tot pointerup
function startDrag(vnode, event, range, horizontal) {
    const track = event.currentTarget;
    const rect = track.getBoundingClientRect();
    const values = [...vnode.attrs.values];

    const fractionAt = (e) => (horizontal ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height);
    const startDepth = fractionToDepth(fractionAt(event), range);

    let index = 0;
    if (event.target.classList.contains('handle')) index = Number(event.target.dataset.index);
    else if (values.length === 2) index = Math.abs(values[1] - startDepth) < Math.abs(values[0] - startDepth) ? 1 : 0;

    let snap = hasModifier(event);
    let last = event;   //laatste aanwijzerpositie, om bij een toets zonder beweging opnieuw te zetten

    const apply = () => {
        values[index] = fractionToDepth(fractionAt(last), range);
        vnode.state.snapped = snap ? index : null;
        emit(vnode, values, range, index, snap ? SHIFT_STEP_KM : SLIDER_STEP_KM);
        m.redraw();
    };
    const move = (e) => {
        last = e;
        snap = hasModifier(e);
        apply();
    };
    //de modifier ook zonder muisbeweging volgen, zodat het handvat meteen springt (of weer loslaat)
    const onModifierKey = (e) => {
        const next = hasModifier(e);
        if (next === snap) return;
        snap = next;
        apply();
    };
    const stop = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', stop);
        window.removeEventListener('pointercancel', stop);
        document.removeEventListener('keydown', onModifierKey);
        document.removeEventListener('keyup', onModifierKey);
        vnode.state.snapped = null;
        m.redraw();
    };

    event.preventDefault();
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
    document.addEventListener('keydown', onModifierKey);
    document.addEventListener('keyup', onModifierKey);
    apply();
}

function hasModifier(e) {
    return Boolean(e && (e.shiftKey || e.ctrlKey || e.altKey));
}

//pijltjes 10 km, met Shift 100 km, PageUp/Down 500 km; Home/End naar de uitersten
function onKey(vnode, event, index, range) {
    const step = event.shiftKey ? 100 : 10;
    const delta = {
        ArrowUp: -step, ArrowLeft: -step, ArrowDown: step, ArrowRight: step, PageUp: -500, PageDown: 500,
    }[event.key];
    const values = [...vnode.attrs.values];

    if (event.key === 'Home') values[index] = range.min;
    else if (event.key === 'End') values[index] = range.max;
    else if (delta !== undefined) values[index] += delta;
    else return;

    event.preventDefault();
    emit(vnode, values, range, index);
}
