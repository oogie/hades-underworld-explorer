// Het model achter een enkele slice: twee punten op de bol.
//
//   {p1, p2}
//
// Dat is letterlijk wat 'tomo_slice -p x1 y1 x2 y2' verwacht: begin- en eindpunt
// van de grootcirkelboog waarlangs de doorsnede wordt gemaakt.
//
// Hier wordt geen '-ext d1 d2' gebruikt. Voor '-p' voegt die niets toe: tomo_slice
// vouwt punten en verlenging samen tot een enkel (beginpunt, azimut, booglengte),
// dus een verlenging is niet te onderscheiden van het verslepen van een eindpunt.
// Bij de '-a'-vorm (referentiepunt + azimut, zie sliceazimuth.js) ligt dat anders:
// daar is -ext de enige manier om de lengte vast te leggen.
//
// De berekening gebruikt hetzelfde gekantelde stelsel als bij een layer: de
// grootcirkel door p1 in de richting van p2 is hier de nieuwe evenaar. Daarmee is
// 'x' in dat stelsel de booglengte langs de doorsnede, met x=0 in p1 en x=lengte
// in p2. Elk gebaar en elke afgeleide lijn is zo een enkele coordinaattransformatie.
//
// De richting p1 -> p2 doet ertoe: die bepaalt wat er in het plaatje links en
// rechts komt. Zie flip() om hem om te draaien.

import {
    frameFromAzimuth, toRotated, alongEquator, bearing, angularDistance,
    clamp, normalizeAngle,
} from './sphere.js';

import {continuousNear, splitLineAtAntimeridian} from './antimeridian.js';


export const LIMITS = {
    // onder een halve graad is de richting van de doorsnede niet meer zinnig
    // aan te wijzen met de muis
    minLength: 0.5,
    // bij precies 180 graden ligt de grootcirkel niet vast: elk vlak door beide
    // punten voldoet dan
    maxLength: 179,
    maxLat: 89,
};

// standaard aantal punten per twee graden boog: fijn genoeg om vloeiend te ogen
// zonder de kaart te overladen
const DEGREES_PER_STEP = 2;


// ---------------------------------------------------------------------------
// Afgeleide grootheden
// ---------------------------------------------------------------------------

/**
 * Rekent het model om naar de vorm waarin alles verder gemeten wordt: het
 * gekantelde stelsel waarvan de evenaar de doorsnede zelf is, plus de azimut in
 * p1 en de booglengte p1 -> p2.
 */
export function makeArc(model) {
    const {p1, p2} = model;
    const azimuth = bearing(p1.lng, p1.lat, p2.lng, p2.lat);

    return {
        frame: frameFromAzimuth(p1.lng, p1.lat, azimuth),
        azimuth,
        length: angularDistance(p1.lng, p1.lat, p2.lng, p2.lat),
    };
}

/** Het punt op booglengte x vanaf p1. Negatief loopt voorbij p1 de andere kant op. */
export function at(arc, x) {
    return alongEquator(arc.frame, x);
}

/**
 * Een punt op de kaart teruggerekend naar de doorsnede: x is de booglengte vanaf
 * p1, y de afstand er loodrecht naast.
 */
export function project(arc, lng, lat) {
    return toRotated(arc.frame, lng, lat);
}

/** De azimut halverwege de doorsnede; die blijft staan als je hem verschuift. */
export function midAzimuth(arc) {
    const mid = at(arc, arc.length / 2);
    const end = at(arc, arc.length);
    return bearing(mid.lng, mid.lat, end.lng, end.lat);
}


// ---------------------------------------------------------------------------
// Lijnen voor de kaart
// ---------------------------------------------------------------------------

/**
 * De boog tussen twee booglengtes als reeks punten, aaneengesloten gehouden over
 * de datumgrens en aan dezelfde kant van de wereld als p1.
 */
export function segment(arc, from, to, n) {
    const steps = n || Math.max(8, Math.ceil(Math.abs(to - from) / DEGREES_PER_STEP));
    const pts = [];

    for (let i = 0; i <= steps; i++) {
        pts.push(at(arc, from + (to - from) * (i / steps)));
    }

    return continuousNear(pts, arc.frame.lng0);
}

/** De doorsnede p1 -> p2, geknipt op de datumlijn zodat Leaflet hem kan tekenen. */
export function linePieces(arc, n) {
    return splitLineAtAntimeridian(segment(arc, 0, arc.length, n));
}


// ---------------------------------------------------------------------------
// Grepen: waar ze liggen
// ---------------------------------------------------------------------------

/**
 * De posities van alle grepen, in echte lon/lat en aan dezelfde kant van de
 * datumgrens als p1.
 */
export function handlePositions(arc) {
    // in oplopende booglengte, zodat het doorlopend maken over de datumgrens klopt
    const line = continuousNear(
        [0, arc.length / 2, arc.length].map((x) => at(arc, x)), arc.frame.lng0);

    return {start: line[0], center: line[1], end: line[2]};
}


// ---------------------------------------------------------------------------
// Sleepgebaren. Elk gebaar schrijft precies een deel van het model.
// ---------------------------------------------------------------------------

/**
 * Sleep een eindpunt. Het andere punt blijft staan; de lengte wordt begrensd
 * door hem langs dezelfde grootcirkel terug te trekken, zodat de richting die de
 * gebruiker aanwijst behouden blijft.
 *
 * which: 'start' (p1) of 'end' (p2).
 */
export function dragEndpoint(model, which, lng, lat) {
    const fixed = which === 'start' ? model.p2 : model.p1;
    const y = clamp(lat, -LIMITS.maxLat, LIMITS.maxLat);

    const az = bearing(fixed.lng, fixed.lat, lng, y);
    const dist = clamp(angularDistance(fixed.lng, fixed.lat, lng, y),
        LIMITS.minLength, LIMITS.maxLength);

    const moved = alongEquator(frameFromAzimuth(fixed.lng, fixed.lat, az), dist);
    const point = {lat: moved.lat, lng: normalizeAngle(moved.lng)};

    return which === 'start' ? {p1: point} : {p2: point};
}

/**
 * Sleep het midden: de doorsnede schuift in zijn geheel mee. Lengte en de azimut
 * halverwege blijven staan, en daaruit volgen beide eindpunten opnieuw.
 *
 * De doorsnede lijkt daarbij ten opzichte van het gradennet te draaien. Dat klopt:
 * op een bol is 'dezelfde richting' niet dezelfde lijn.
 */
export function dragCenter(model, lng, lat) {
    const arc = makeArc(model);
    const half = arc.length / 2;

    const center = {
        lat: clamp(lat, -LIMITS.maxLat, LIMITS.maxLat),
        lng: normalizeAngle(lng),
    };

    const frame = frameFromAzimuth(center.lng, center.lat, midAzimuth(arc));
    const p1 = alongEquator(frame, -half);
    const p2 = alongEquator(frame, half);

    return {
        p1: {lat: p1.lat, lng: normalizeAngle(p1.lng)},
        p2: {lat: p2.lat, lng: normalizeAngle(p2.lng)},
    };
}

/**
 * Draait de doorsnede om. Meetkundig dezelfde lijn, maar in het plaatje wisselen
 * links en rechts: begin en eind ruilen.
 */
export function flip(model) {
    return {p1: model.p2, p2: model.p1};
}
