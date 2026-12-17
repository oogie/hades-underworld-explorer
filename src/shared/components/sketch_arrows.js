// Handgetekende pijlen als uitleg in de UI: een grijze potloodlijn van het ene element naar het andere,
// dik bij het begin en dunner naar de punt, met een lichte schaduwstreek erlangs en een beetje trilling,
// alsof iemand hem er even bij heeft geschetst. De component is een laag over zijn ouder (die
// position: relative moet hebben) en meet de elementen zelf op; na elke redraw volgt hij nog even mee
// (overgangen), en bij een maatverandering van de ouder.
//
// Gebruik: <SketchArrows arrows={[{ from: '.result_viewer .cue', to: '.parameter_panel .create',
//                                   start: 'bottom', end: 'left', within: '.stage' }]} />
//   from, to:   selector binnen de ouder, of een element
//   start, end: aan welke zijde hij vertrekt en aankomt ('top' | 'bottom' | 'left' | 'right'); zonder
//               opgave kiest hij de zijden die naar elkaar toe liggen. Verschillende assen geven een
//               ronde bocht (eerst omlaag, dan naar rechts), dezelfde as een S-vormige lijn
//   within:     (optioneel) selector; de punt blijft binnen dit element, ook als het doel verder ligt
//   margin:     (optioneel) afstand van de punt tot die rand, standaard 6; negatief steekt hij eroverheen
//   offset:     (optioneel) {x, y} verschuiving van de punt, bijvoorbeeld om onder iets door te gaan
//   gap:        (optioneel) afstand tussen het beginpunt en het startelement, standaard 6
//   angle:      (optioneel) graden waaronder hij aankomt, gedraaid vanaf loodrecht op de eindzijde;
//               positief wijst hij omhoog als hij van links komt
//   startAt, at: (optioneel) waar op de zijde hij vertrekt en aankomt, 0 (links/boven) tot 1, standaard 0.5
//   bend:       (optioneel) {start, end} hoe lang hij zijn vertrek- en aankomstrichting vasthoudt, als deel van de
//               afstand in die richting; standaard 0.55 (een kwart-ellips: horizontaal weg, verticaal aan)
//   class:      (optioneel) klasse op de groep van deze pijl, voor eigen styling (bijvoorbeeld een fade-in)
//
// Er is geen optie om per frame te blijven meten: dat kost een layout en nieuwe SVG-nodes per frame, en
// browserextensies die de DOM volgen houden al die weggegooide nodes vast (honderden MB's in een uur).

import { m } from '../stdimports.js';

import './sketch_arrows.css';


let instances = 0;
const FOLLOW_MS = 700;   //zolang blijft hij na een redraw per frame meten, tot de overgangen klaar zijn

//per groep de markup die we er zelf in zetten: vergelijken met g.innerHTML faalt altijd (de browser
//serialiseert met dubbele aanhalingstekens) en zou elk frame nieuwe knopen maken. Aan het element
//gekoppeld, niet aan een index: Mithril maakt de groepen opnieuw als de pijlen wisselen
const written = new WeakMap();

export const comp = {

    oninit(vnode) {
        vnode.state.id = `sketch_arrows_${++instances}`;
    },

    oncreate(vnode) {
        if (typeof ResizeObserver !== 'undefined') {
            vnode.state.observer = new ResizeObserver(() => measure(vnode));
            vnode.state.observer.observe(vnode.dom.parentElement);
        }
        follow(vnode);
    },

    onupdate(vnode) {
        follow(vnode);
    },

    onremove(vnode) {
        vnode.state.observer?.disconnect();
        cancelAnimationFrame(vnode.state.raf);
    },

    view(vnode) {
        return (
            <svg class='comp sketch_arrows' aria-hidden='true'>
                <defs>
                    <filter id={vnode.state.id} x='-10%' y='-10%' width='120%' height='120%'>
                        <feTurbulence type='fractalNoise' baseFrequency='0.02' numOctaves='2' seed='7' result='noise' />
                        <feDisplacementMap in='SourceGraphic' in2='noise' scale='6' xChannelSelector='R' yChannelSelector='G' />
                    </filter>
                </defs>
                {/* per pijl een groep; de lijnen zet measure() er zelf in, Mithril laat een leeg element met rust */}
                <g class='strokes' filter={`url(#${vnode.state.id})`}>
                    {(vnode.attrs.arrows || []).map((arrow, i) => <g class={`arrow ${arrow.class || ''}`} key={i}></g>)}
                </g>
            </svg>
        )
    },

}

function follow(vnode) {
    cancelAnimationFrame(vnode.state.raf);
    const until = performance.now() + FOLLOW_MS;
    const tick = () => {
        measure(vnode);
        if (performance.now() < until) vnode.state.raf = requestAnimationFrame(tick);
    };
    tick();
}

function measure(vnode) {
    const svg = vnode.dom;
    const root = svg?.parentElement;
    if (!root) return;

    const base = root.getBoundingClientRect();
    const resolve = (target) => (typeof target === 'string' ? root.querySelector(target) : target || null);
    const box = (el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left - base.left, top: r.top - base.top, right: r.right - base.left, bottom: r.bottom - base.top,
            cx: (r.left + r.right) / 2 - base.left, cy: (r.top + r.bottom) / 2 - base.top, width: r.width, height: r.height };
    };

    const groups = svg.querySelectorAll('g.arrow');
    (vnode.attrs.arrows || []).forEach((arrow, i) => {
        const g = groups[i];
        if (!g) return;
        const from = resolve(arrow.from);
        const to = resolve(arrow.to);
        const a = from && box(from);
        const b = to && box(to);
        const within = arrow.within ? resolve(arrow.within) : null;
        const markup = a?.width && b?.width ? arrowMarkup(a, b, arrow, within ? box(within) : null) : '';
        if (written.get(g) !== markup) { g.innerHTML = markup; written.set(g, markup); }
    });
}

//zijde → richting naar buiten
const OUT = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

//de zijde van a die naar b toe ligt
function facingSide(a, b) {
    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
}

//het punt net buiten een zijde, op `at` (0..1) langs die zijde
function edgePoint(rect, side, gap, at = 0.5) {
    const out = OUT[side];
    return {
        x: out.x ? (out.x > 0 ? rect.right : rect.left) + out.x * gap : rect.left + at * rect.width,
        y: out.y ? (out.y > 0 ? rect.bottom : rect.top) + out.y * gap : rect.top + at * rect.height,
    };
}

//een kromme die loodrecht van de startzijde vertrekt en loodrecht op de eindzijde aankomt: drie lagen
//van dik naar dun (pathLength 100 maakt de dasharray een percentage), een schaduwstreek, en een open
//pijlpunt
function arrowMarkup(a, b, arrow, within) {
    const startSide = arrow.start || facingSide(a, b);
    const endSide = arrow.end || facingSide(b, a);
    const start = edgePoint(a, startSide, arrow.gap ?? 6, arrow.startAt);
    const end = edgePoint(b, endSide, 10, arrow.at);

    end.x += arrow.offset?.x || 0;
    end.y += arrow.offset?.y || 0;

    //de punt blijft binnen `within`: langs de as waarover hij aankomt met `margin` (negatief mag eroverheen),
    //dwars daarop gewoon binnen de rand
    if (within) {
        const approach = OUT[endSide];
        const margin = arrow.margin ?? 6;
        const mx = approach.x ? margin : 6;
        const my = approach.y ? margin : 6;
        end.x = approach.x > 0 ? Math.max(end.x, within.left + mx) : Math.min(Math.max(end.x, within.left + mx), within.right - mx);
        end.y = approach.y > 0 ? Math.max(end.y, within.top + my) : Math.min(Math.max(end.y, within.top + my), within.bottom - my);
    }

    //de stuurpunten liggen in de vertrek- en aankomstrichting, een deel (bend) van de afstand die er in die
    //richting te gaan is; met 0.55 op beide is dat een kwart-ellips. Een aankomsthoek draait alleen de
    //richting van het laatste stuk (de afstand blijft die langs de zijde), zodat de krul kort blijft
    const delta = { x: end.x - start.x, y: end.y - start.y };
    const length = Math.hypot(delta.x, delta.y) || 1;
    const reach = (dir) => Math.abs(dir.x * delta.x + dir.y * delta.y) || 0.3 * length;
    const bendStart = arrow.bend?.start ?? 0.55;
    const bendEnd = arrow.bend?.end ?? 0.55;
    const leave = OUT[startSide];
    const straight = { x: -OUT[endSide].x, y: -OUT[endSide].y };   //reisrichting bij aankomst, loodrecht op de zijde
    const arrive = rotate(straight, -(arrow.angle || 0));
    const c1 = { x: start.x + leave.x * bendStart * reach(leave), y: start.y + leave.y * bendStart * reach(leave) };
    const c2 = { x: end.x - arrive.x * bendEnd * reach(straight), y: end.y - arrive.y * bendEnd * reach(straight) };
    const line = `M${fmt(start)} C${fmt(c1)} ${fmt(c2)} ${fmt(end)}`;

    //de punt staat symmetrisch om de laatste richting van de lijn; de trilling komt van het filter
    const tangent = unit({ x: end.x - c2.x, y: end.y - c2.y });
    const head = `M${fmt(back(end, tangent, 20, 32))} L${fmt(end)} L${fmt(back(end, tangent, 20, -32))}`;

    return `<path class='line ghost' d='${line}' transform='translate(2 1.5)'/>`
        + `<path class='line thin' d='${line}'/>`
        + `<path class='line mid' d='${line}' pathLength='100'/>`
        + `<path class='line thick' d='${line}' pathLength='100'/>`
        + `<path class='line head' d='${head}'/>`;
}

//een pijlpuntbeen: `length` terug vanaf de punt, `degrees` gedraaid ten opzichte van de raaklijn
function back(tip, tangent, length, degrees) {
    const r = rotate(tangent, degrees);
    return { x: tip.x - r.x * length, y: tip.y - r.y * length };
}

//schermcoördinaten: positieve graden draaien met de klok mee
function rotate(v, degrees) {
    const rad = degrees * Math.PI / 180;
    return { x: v.x * Math.cos(rad) - v.y * Math.sin(rad), y: v.x * Math.sin(rad) + v.y * Math.cos(rad) };
}

function unit(v) {
    const length = Math.hypot(v.x, v.y) || 1;
    return { x: v.x / length, y: v.y / length };
}

function fmt(p) {
    return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
}
