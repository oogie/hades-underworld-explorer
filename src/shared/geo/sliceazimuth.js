// Een doorsnede als beginpunt + azimut + lengte:
//
//   {point: {lat, lng}, azimuth, length}
//
// Dat is 'tomo_slice -a x1 y1 az' met '-ext 0 length': de grootcirkel door het punt in de richting
// van de azimut, over `length` graden. Anders dan twee eindpunten (slicearc.js) legt deze vorm ook
// een boog langer dan 180° vast, tot een hele omloop van 360°: twee punten kennen alleen de korte boog.
//
// Het punt is het begin van de doorsnede (links in het plaatje). De boog zelf heeft dezelfde vorm
// als die van slicearc.js ({frame, azimuth, length}), zodat at(), segment() en linePieces() daar
// ook voor deze doorsnede werken.

import { frameFromAzimuth, toRotated, alongEquator, bearing, angularDistance, clamp, normalizeAngle, dot } from './sphere.js';
import { continuousNear } from './antimeridian.js';
import * as arcs from './slicearc.js';


export const LIMITS = {
    minLength: arcs.LIMITS.minLength,
    //een hele omloop; langer voegt niets toe
    maxLength: 360,
    maxLat: arcs.LIMITS.maxLat,
};

const R = 180 / Math.PI;
const D = Math.PI / 180;

//0..360, zoals een kompas
export const compass = (deg) => ((deg % 360) + 360) % 360;

const tidyPoint = (p) => ({ lat: clamp(p.lat, -LIMITS.maxLat, LIMITS.maxLat), lng: normalizeAngle(p.lng) });

export function isValid(model) {
    return Boolean(model) && Boolean(model.point)
        && [model.point.lat, model.point.lng, model.azimuth, model.length].every(Number.isFinite);
}

//binnen de grenzen trekken; zonder geldige getallen null
export function sanitize(model) {
    if (!isValid(model)) return null;
    return {
        point: tidyPoint(model.point),
        azimuth: compass(model.azimuth),
        length: clamp(model.length, LIMITS.minLength, LIMITS.maxLength),
    };
}

/** De boog in de vorm van slicearc.js: het gekantelde stelsel waarvan de evenaar de doorsnede is. */
export function makeArc(model) {
    return {
        frame: frameFromAzimuth(model.point.lng, model.point.lat, model.azimuth),
        azimuth: model.azimuth,
        length: model.length,
    };
}

/** De koers (0..360 vanaf noord) waarmee de doorsnede op booglengte x vanaf het punt loopt. */
export function courseAt(arc, x) {
    const p = arcs.at(arc, x);
    const a = p.lng * D;
    const b = p.lat * D;
    const east = [-Math.sin(a), Math.cos(a), 0];
    const north = [-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)];
    //de raaklijn aan de evenaar van het stelsel in dat punt
    const X = x * D;
    const tangent = [0, 1, 2].map((i) => -Math.sin(X) * arc.frame.ex[i] + Math.cos(X) * arc.frame.ey[i]);
    return compass(Math.atan2(dot(tangent, east), dot(tangent, north)) * R);
}

/** Het eindpunt van de doorsnede. Bij 360° is dat het beginpunt zelf. */
export function endPoint(model) {
    const p = arcs.at(makeArc(model), model.length);
    return { lat: p.lat, lng: normalizeAngle(p.lng) };
}


// ---------------------------------------------------------------------------
// Van en naar twee eindpunten
// ---------------------------------------------------------------------------

/** {p1, p2} -> {point, azimuth, length}: dezelfde lijn, het punt is p1. */
export function fromEndpoints(profile) {
    const { p1, p2 } = profile;
    return sanitize({
        point: p1,
        azimuth: bearing(p1.lng, p1.lat, p2.lng, p2.lat),
        length: angularDistance(p1.lng, p1.lat, p2.lng, p2.lat),
    });
}

/**
 * {point, azimuth, length} -> {p1, p2}. Twee eindpunten kunnen niet langer dan slicearc.LIMITS.maxLength
 * (179°): een langere lijn wordt daarop ingekort, vanaf het beginpunt. shortened zegt of dat gebeurd is.
 */
export function toEndpoints(model) {
    const length = Math.min(model.length, arcs.LIMITS.maxLength);
    const end = arcs.at(makeArc(model), length);
    return {
        profile: { p1: { ...model.point }, p2: { lat: end.lat, lng: normalizeAngle(end.lng) } },
        shortened: model.length > arcs.LIMITS.maxLength + 1e-9,
    };
}


// ---------------------------------------------------------------------------
// Gebaren
// ---------------------------------------------------------------------------

/** Het beginpunt verplaatsen: azimut en lengte blijven staan. */
export function movePoint(model, lng, lat) {
    return { ...model, point: tidyPoint({ lat, lng }) };
}

/**
 * Om het beginpunt draaien tot de lijn door (lng, lat) loopt; `step` rondt de azimut af (0: niet).
 * Met `turn` 180 loopt de lijn juist van het punt af: voor een greep die achter het beginpunt ligt.
 */
export function pointAt(model, lng, lat, step = 0, turn = 0) {
    //op het beginpunt zelf (of zijn tegenvoeter) is er geen richting aan te wijzen
    const d = angularDistance(model.point.lng, model.point.lat, lng, lat);
    if (d < 1e-6 || d > 180 - 1e-6) return model;
    const azimuth = bearing(model.point.lng, model.point.lat, lng, lat) + turn;
    return { ...model, azimuth: compass(step ? Math.round(azimuth / step) * step : azimuth) };
}

/** De booglengte vanaf het beginpunt van het punt op de grootcirkel dat het dichtst bij (lng, lat) ligt, in (-180, 180]. */
export function along(model, lng, lat) {
    return toRotated(makeArc(model).frame, lng, lat).x;
}

/**
 * De lengte `delta` graden langer (negatief: korter), binnen de grenzen; `step` rondt de lengte af (0: niet).
 * Met `reverse` gaat korter dan nul door aan de andere kant van het beginpunt: de lijn keert om (azimut
 * 180° verder) en groeit daar weer, over dezelfde grootcirkel.
 */
export function lengthen(model, delta, step = 0, reverse = false) {
    const raw = model.length + delta;
    const rounded = step ? Math.round(raw / step) * step : raw;
    const turned = reverse && rounded < 0;
    return {
        ...model,
        azimuth: turned ? compass(model.azimuth + 180) : model.azimuth,
        length: clamp(turned ? -rounded : rounded, LIMITS.minLength, LIMITS.maxLength),
    };
}

/** Begin en eind ruilen: dezelfde lijn, andersom doorlopen (links en rechts wisselen in het plaatje). */
export function flip(model) {
    const arc = makeArc(model);
    return sanitize({ point: endPoint(model), azimuth: courseAt(arc, model.length) + 180, length: model.length });
}

/** Het punt halverwege de doorsnede; bij een hele omloop ligt dat tegenover het beginpunt. */
export function centre(model) {
    const p = arcs.at(makeArc(model), model.length / 2);
    return { lat: p.lat, lng: normalizeAngle(p.lng) };
}

/**
 * Een punt op de lijn, `x` graden voorbij het beginpunt, aan dezelfde kant van de datumgrens als het
 * beginpunt; voor grepen die bij het begin op de lijn liggen.
 */
export function near(model, x) {
    const arc = makeArc(model);
    return continuousNear([arcs.at(arc, 0), arcs.at(arc, x)], arc.frame.lng0)[1];
}
