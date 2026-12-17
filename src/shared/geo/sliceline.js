// Een reeks doorsnedes langs een rechte lijn: twee eindprofielen, en daartussen
// op een grootcirkelsegment een aantal tussenliggende profielen.
//
//   {a, b, count}    met a en b elk een {p1, p2} zoals in slicearc.js
//
// Elk profiel wordt beschreven door drie grootheden -- middelpunt, richting en
// booglengte -- en die worden alle drie apart geinterpoleerd:
//
//   middelpunt : langs het grootcirkelsegment van midden-a naar midden-b
//   richting   : de hoek met het pad, lineair over de kortste draaiing
//   booglengte : lineair
//
// Dat is grofweg het model van tomo_path_slice met '-pcoor', met twee verschillen.
// Daar geldt een enkele '-ext d1 d2' voor de hele reeks, dus zijn alle profielen
// even lang. Hier wordt elk profiel omgezet naar een eigen '-p x1 y1 x2 y2' en
// wordt tomo_slice per profiel aangeroepen; de twee eindprofielen mogen dus van
// lengte verschillen en de lengte loopt ertussen lineair mee.
//
// Verder wordt de richting niet als azimut ten opzichte van noord geinterpoleerd,
// maar als hoek met de raaklijn van het pad (parallel transport). Over een pool
// klapt noord om, en dan zouden de profielen er een halve slag ronddraaien. Met de
// hoek met het pad blijft een lint dat loodrecht op het pad staat overal loodrecht,
// ook recht over de pool. Buiten de polen scheelt het alleen iets op lange schuine
// paden (enkele graden halverwege).
//
// De eindprofielen kunnen ook elk als beginpunt + azimut + lengte vastliggen ({point, azimuth, length},
// sliceazimuth.js; tot 360 graden). Dan is het anker van een profiel niet zijn midden maar zijn
// beginpunt: het pad loopt door de beginpunten, de hoek met het pad wordt in het beginpunt gemeten, en
// de tussenprofielen komen in dezelfde vorm terug. Het midden is daar geen bruikbaar anker: bij 270
// graden ligt het 135 graden van het punt dat de gebruiker aanwijst, bij 360 graden er recht tegenover.
// Dit is ook wat tomo_path_slice doet: een padpunt met '-a' en '-ext 0 lengte'. De rest (parallel
// transport, kortste draaiing, lineaire lengte) is voor beide vormen gelijk; anchorOf() is het enige
// dat de vorm kent.
//
// De kortste draaiing is nodig: zou de hoek van bijvoorbeeld 170 naar -170 graden
// lineair lopen, dan draait het profiel 340 graden rond in plaats van 20 graden door.

import {
    frameFromAzimuth, alongEquator, bearing, angularDistance,
    normalizeAngle, clamp, unit, toLngLat, slerp, dot, cross,
} from './sphere.js';

import {continuousNear, splitLineAtAntimeridian} from './antimeridian.js';

import * as arcs from './slicearc.js';
import * as azimuths from './sliceazimuth.js';


const lerp = (a, b, t) => a + (b - a) * t;
const D = Math.PI / 180;
const R = 180 / Math.PI;
const add = (u, v, s = 1) => [u[0] + s * v[0], u[1] + s * v[1], u[2] + s * v[2]];
const scale = (u, s) => [u[0] * s, u[1] * s, u[2] * s];
const normalized = (u) => scale(u, 1 / Math.hypot(u[0], u[1], u[2]));


// Het aantal doorsnedes is inclusief de twee eindprofielen: 2 betekent alleen die twee. Er is
// geen bovengrens, ook niet in de backend.
export const LIMITS = {
    minCount: 2,
};


// ---------------------------------------------------------------------------
// Heen en weer tussen twee eindpunten en de drie grootheden
// ---------------------------------------------------------------------------

/** Ontleedt een doorsnede in middelpunt, azimut daar, en booglengte. */
export function describe(model) {
    const arc = arcs.makeArc(model);

    return {
        center: arcs.at(arc, arc.length / 2),
        azimuth: arcs.midAzimuth(arc),
        length: arc.length,
    };
}

/** En terug: de twee eindpunten die daarbij horen. */
export function fromCenter(center, azimuth, length) {
    const frame = frameFromAzimuth(center.lng, center.lat, azimuth);
    const half = length / 2;

    const point = (x) => {
        const p = alongEquator(frame, x);
        return {lat: p.lat, lng: normalizeAngle(p.lng)};
    };

    return {p1: point(-half), p2: point(half)};
}


//ligt dit profiel vast als beginpunt + azimut + lengte (en niet als twee eindpunten)?
const isAzimuth = (profile) => Boolean(profile.point);

/**
 * Het anker van een profiel: het punt waar het pad van de reeks doorheen loopt, met de azimut van het
 * profiel daar en zijn booglengte. Bij twee eindpunten is dat het midden, bij beginpunt + azimut +
 * lengte het beginpunt.
 */
export function anchorOf(profile) {
    if (isAzimuth(profile)) return {at: profile.point, azimuth: profile.azimuth, length: profile.length};
    const d = describe(profile);
    return {at: d.center, azimuth: d.azimuth, length: d.length};
}


// ---------------------------------------------------------------------------
// De reeks
// ---------------------------------------------------------------------------

/** Het aantal doorsnedes, minstens de twee eindprofielen. */
export function count(model) {
    return Math.max(LIMITS.minCount, Math.round(model.count) || 0);
}

// ---------------------------------------------------------------------------
// De richting van een profiel ten opzichte van het pad. Alles in eenheidsvectoren:
// c is het anker (anchorOf), t de raaklijn van het pad daar (loodrecht op c). De hoek
// loopt met de klok mee, van buiten gezien, net als een azimut vanaf noord.
// ---------------------------------------------------------------------------

/** De hoek (graden) tussen de richting van profiel `model` in zijn anker en raaklijn t. */
function angleToPath(model, c, t) {
    const d = anchorOf(model);
    const dir = frameFromAzimuth(d.at.lng, d.at.lat, d.azimuth).ey;
    return Math.atan2(dot(dir, cross(t, c)), dot(dir, t)) * R;
}

/**
 * Het profiel met anker c, onder hoek `angle` met raaklijn t, van `length` graden. Standaard is c het
 * midden en komt er {p1, p2} uit; met `azimuthForm` is c het beginpunt en komt er {point, azimuth, length} uit.
 */
function profileFrom(c, t, angle, length, azimuthForm = false) {
    const a = angle * D;
    const dir = add(scale(t, Math.cos(a)), scale(cross(t, c), Math.sin(a)));

    if (azimuthForm) {
        //de azimut is de hoek van de richting met het noorden in c, met de klok mee
        const p = toLngLat(c);
        const [lng, lat] = [p.lng * D, p.lat * D];
        const east = [-Math.sin(lng), Math.cos(lng), 0];
        const north = [-Math.sin(lat) * Math.cos(lng), -Math.sin(lat) * Math.sin(lng), Math.cos(lat)];
        return {
            point: {lat: p.lat, lng: normalizeAngle(p.lng)},
            azimuth: azimuths.compass(Math.atan2(dot(dir, east), dot(dir, north)) * R),
            length,
        };
    }
    const point = (x) => {
        const p = toLngLat(add(scale(c, Math.cos(x)), scale(dir, Math.sin(x))));
        return {lat: p.lat, lng: normalizeAngle(p.lng)};
    };
    const half = length / 2 * D;
    return {p1: point(-half), p2: point(half)};
}

/**
 * Alles wat nodig is om de reeks op een willekeurige plek uit te rekenen: het pad
 * van de middelpunten, plus hoeveel de hoek met het pad draait en de lengte groeit
 * onderweg.
 */
export function sweep(model) {
    const a = anchorOf(model.a);
    const b = anchorOf(model.b);
    const azimuth = bearing(a.at.lng, a.at.lat, b.at.lng, b.at.lat);
    const frame = frameFromAzimuth(a.at.lng, a.at.lat, azimuth);
    const length = angularDistance(a.at.lng, a.at.lat, b.at.lng, b.at.lat);
    const line = {frame, azimuth, length};

    const angle = angleToPath(model.a, ...lineAt(line, 0));
    return {
        line,
        azimuthForm: isAzimuth(model.a),
        angle,
        // kortste draaiing, zie de toelichting bovenaan
        turn: normalizeAngle(angleToPath(model.b, ...lineAt(line, length)) - angle),
        length: a.length,
        grow: b.length - a.length,
    };
}

/** Middelpunt en raaklijn op booglengte x langs het rechte pad. */
function lineAt(line, x) {
    const {ex, ey} = line.frame;
    const X = x * D;
    return [add(scale(ex, Math.cos(X)), scale(ey, Math.sin(X))), add(scale(ex, -Math.sin(X)), scale(ey, Math.cos(X)))];
}

/** De doorsnede op parameter t: 0 is eindprofiel a, 1 is eindprofiel b. */
export function profileAt(sw, t) {
    return profileFrom(...lineAt(sw.line, t * sw.line.length), sw.angle + t * sw.turn, sw.length + t * sw.grow, sw.azimuthForm);
}

/**
 * Het grootcirkelsegment waarlangs de middelpunten liggen, in de vorm die de
 * lijnfuncties van slicearc.js verwachten.
 */
export function path(model) {
    return sweep(model).line;
}


// ---------------------------------------------------------------------------
// De curve-variant: het pad van de middelpunten volgt een bezier in plaats van
// een rechte lijn.
//
//   {a, b, c1, c2, count}
//
// c1 en c2 zijn de twee bezier-controlepunten (gewone lon/lat-punten). De curve is
// een sferische bezier: De Casteljau, maar met slerp (grootcirkel-interpolatie)
// tussen de punten in plaats van rechte-lijn-interpolatie. Begin en eind zijn de
// twee middelpunten, met c1 en c2 als hendels ertussen.
//
// De bezier rekent rechtstreeks op de bol en niet in een plat hoek-stelsel: een
// hoek-coordinaat loopt rond op +-180, en een controlepunt vlak bij die naad zou het
// pad bij een minieme verplaatsing tientallen graden laten omklappen. Slerp kent die
// naad niet, dus mogen c1 en c2 overal staan. De rechte lijn is precies het geval
// waarin c1 en c2 op de grootcirkel a-midden -> b-midden liggen: slerp tussen punten
// op een grootcirkel blijft op die cirkel. Werken in eenheidsvectoren houdt ook de
// datumlijn en de polen vanzelf goed.
//
// De doorsnedes worden op gelijke booglengte langs de curve verdeeld (niet op
// gelijke parameter t: in een bocht zouden ze anders opeenhopen). Dat komt overeen
// met de gelijke '-step' in graden die tomo_path_slice aanhoudt.
//
// De hoek met het pad van de tussenprofielen interpoleert lineair tussen die van
// de twee eindprofielen, net als bij de rechte lijn. De twee eindprofielen zijn
// exact a en b; alleen ertussen draait de richting mee.

// Hoe fijn de curve bemonsterd wordt voor lengte en vorm.
const CURVE_STEPS = 120;

/**
 * Een punt op de sferische kubieke bezier via De Casteljau: herhaald slerpen
 * tussen opeenvolgende (eenheidsvector-)controlepunten tot er een punt overblijft.
 */
function sphericalBezier(ctrl, t) {
    let q = ctrl;
    while (q.length > 1) {
        const next = [];
        for (let i = 0; i < q.length - 1; i++) next.push(slerp(q[i], q[i + 1], t));
        q = next;
    }
    return q[0];
}

/**
 * De curve op de bol, dicht bemonsterd, met een tabel van de cumulatieve
 * booglengte erbij om op gelijke afstand te kunnen verdelen.
 */
function curveGeom(model) {
    const a = anchorOf(model.a);
    const b = anchorOf(model.b);
    const az = bearing(a.at.lng, a.at.lat, b.at.lng, b.at.lat);
    const frame = frameFromAzimuth(a.at.lng, a.at.lat, az);

    // De vier controlepunten als eenheidsvectoren: de twee ankers (middelpunten, of
    // beginpunten in de azimutvorm) als begin en eind, met c1 en c2 als hendels ertussen.
    const ctrl = [a.at, model.c1, model.c2, b.at]
        .map((p) => unit(p.lng, p.lat));

    // vs bewaart de vectoren, zodat curveAt het tussenpunt met slerp kan vinden
    const vs = [], ll = [], cum = [0];
    for (let i = 0; i <= CURVE_STEPS; i++) {
        const v = sphericalBezier(ctrl, i / CURVE_STEPS);
        const p = toLngLat(v);
        vs.push(v);
        ll.push(p);
        if (i > 0) {
            cum.push(cum[i - 1]
                + angularDistance(ll[i - 1].lng, ll[i - 1].lat, p.lng, p.lat));
        }
    }

    return {a, b, frame, vs, ll, cum, length: cum[CURVE_STEPS]};
}

/** Middelpunt en raaklijn op booglengte-fractie s langs de curve, als eenheidsvectoren. */
function curveAt(g, s) {
    const target = clamp(s, 0, 1) * g.length;

    let i = 1;
    while (i < g.cum.length - 1 && g.cum[i] < target) i++;

    const seg = (g.cum[i] - g.cum[i - 1]) || 1;
    const t = (target - g.cum[i - 1]) / seg;
    const c = slerp(g.vs[i - 1], g.vs[i], t);

    //de raaklijn: de koorde van dit stuk, loodrecht op c gezet (c ligt in het vlak van die koorde,
    //dus dat is de grootcirkelrichting); een samengevallen stuk neemt de richting van de rechte lijn
    const chord = add(g.vs[i], g.vs[i - 1], -1);
    const towards = add(chord, c, -dot(chord, c));
    const tangent = Math.hypot(...towards) > 1e-9 ? towards : add(g.frame.ey, c, -dot(g.frame.ey, c));
    return [c, normalized(tangent)];
}


// ---------------------------------------------------------------------------
// De reeks, mode-onafhankelijk
// ---------------------------------------------------------------------------

// Een 'series' levert op booglengte-fractie s (0 = a, 1 = b) een doorsnede, en de
// stukken van de centerlijn om te tekenen. Het tekenwerk en de uitvoer hieronder
// werken daarmee, of het nu een lijn of een curve is.

function lineSeries(model) {
    const sw = sweep(model);
    return {
        n: count(model),
        length: sw.line.length,
        refLng: sw.line.frame.lng0,
        profileAt: (s) => profileAt(sw, s),
        centerPieces: (steps) => arcs.linePieces(sw.line, steps),
    };
}

function curveSeries(model) {
    const g = curveGeom(model);

    // de hoek met het pad interpoleert lineair tussen die van de twee eindprofielen,
    // over de kortste draaiing; de twee getekende eindprofielen blijven daarbij exact staan
    const angle = angleToPath(model.a, ...curveAt(g, 0));
    const turn = normalizeAngle(angleToPath(model.b, ...curveAt(g, 1)) - angle);

    return {
        n: count(model),
        length: g.length,
        refLng: g.frame.lng0,
        profileAt: (s) => profileFrom(...curveAt(g, s), angle + s * turn, lerp(g.a.length, g.b.length, s), isAzimuth(model.a)),
        centerPieces: () => splitLineAtAntimeridian(continuousNear(g.ll, g.frame.lng0)),
    };
}

/** De juiste series voor dit model: een curve zodra er controlepunten zijn. */
function seriesOf(model) {
    return model.c1 ? curveSeries(model) : lineSeries(model);
}

/** Hoeveel graden er gemiddeld tussen twee opeenvolgende doorsnedes zit. */
export function stepDegrees(model) {
    return seriesOf(model).length / (count(model) - 1);
}

/** De totale lengte van het pad van de middelpunten, in graden. */
export function seriesLength(model) {
    return seriesOf(model).length;
}

/** Het middelpunt van de reeks: de doorsnede halverwege het pad, en daarvan het anker (midden of beginpunt). */
export function seriesCenter(model) {
    return anchorOf(seriesOf(model).profileAt(0.5)).at;
}

/**
 * Alle doorsnedes van de reeks, van a naar b, elk in de vorm van de eindprofielen: {p1, p2} of
 * {point, azimuth, length}. De eerste en de laatste zijn de twee eindprofielen zoals ze getekend zijn.
 */
export function interpolate(model) {
    const s = seriesOf(model);
    const out = [];

    for (let i = 0; i < s.n; i++) {
        out.push(s.profileAt(i / (s.n - 1)));
    }

    return out;
}


// ---------------------------------------------------------------------------
// Lijnen voor de kaart
// ---------------------------------------------------------------------------

/** Het pad van de middelpunten (rechte lijn of curve), geknipt op de datumlijn. */
export function pathPieces(model, n) {
    return seriesOf(model).centerPieces(n);
}

// Hoe fijn de omhullenden bemonsterd worden. Dit staat los van het aantal doorsnedes:
// de omhullenden tonen het oppervlak dat de reeks bestrijkt, en dat verandert niet
// met het aantal.
const EDGE_STEPS = 64;

/**
 * De twee omhullenden van de reeks: de lijn door alle beginpunten en de lijn door
 * alle eindpunten. Samen begrenzen ze het oppervlak dat de reeks doorsnijdt.
 */
export function edgePieces(model, steps = EDGE_STEPS) {
    const s = seriesOf(model);
    const start = [];
    const end = [];

    for (let i = 0; i <= steps; i++) {
        const one = s.profileAt(i / steps);
        start.push(isAzimuth(one) ? one.point : one.p1);
        end.push(isAzimuth(one) ? azimuths.endPoint(one) : one.p2);
    }

    const line = (pts) => splitLineAtAntimeridian(continuousNear(pts, s.refLng));
    return {start: line(start), end: line(end)};
}

/** De doorsnedes zelf, als losse stukken die Leaflet in een laag kan tekenen. */
export function profilePieces(models, n) {
    return models.reduce(
        (pieces, one) => pieces.concat(arcs.linePieces(isAzimuth(one) ? azimuths.makeArc(one) : arcs.makeArc(one), n)), []);
}


// ---------------------------------------------------------------------------
// Controlepunten van de curve
// ---------------------------------------------------------------------------

/**
 * Controlepunten op 1/3 en 2/3 van de rechte lijn tussen de twee ankers (middelpunten of beginpunten),
 * zodat de curve begint als exact diezelfde rechte lijn.
 */
export function straightControls(model) {
    const sw = sweep(model);
    const at = (f) => {
        const p = alongEquator(sw.line.frame, f * sw.line.length);
        return {lat: p.lat, lng: normalizeAngle(p.lng)};
    };
    return {c1: at(1 / 3), c2: at(2 / 3)};
}

/** Waar de bezier-hendels aan vasthaken: c1 aan het anker van a (midden of beginpunt), c2 aan dat van b. */
export function controlAnchors(model) {
    return {c1: anchorOf(model.a).at, c2: anchorOf(model.b).at};
}

/** De twee hendellijntjes (controlepunt -> middelpunt), geknipt op de datumlijn. */
export function handleLinePieces(model) {
    const anchor = controlAnchors(model);
    const ref = anchor.c1.lng;
    const seg = (from, to) => splitLineAtAntimeridian(continuousNear([from, to], ref));
    return [...seg(model.c1, anchor.c1), ...seg(model.c2, anchor.c2)];
}
