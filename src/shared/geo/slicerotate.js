// Een reeks doorsnedes die om één punt draait (slicing mode 'rotate'):
//
//   {point: {lat, lng}, azimuth, length, sweep}
//
// Dat is 'tomo_path_slice -prot x y az1 az2 Nstep': Nstep doorsnedes door het draaipunt (de pivot),
// met de azimut gelijkmatig van az1 naar az2. Hier is `azimuth` az1 en `sweep` de draaihoek az2 - az1,
// met teken (+ is met de klok mee), tot een hele omloop van 360° in beide richtingen.
//
// Waar het draaipunt op elke doorsnede ligt staat niet in de geometrie maar in de params
// (rotatePivot), en reist met het actieve model mee als `pivot`, net als het aantal (`count`):
//   'middle'  het draaipunt ligt halverwege ('-ext length/2 length/2'); de standaard
//   'start'   het draaipunt is het begin van elke doorsnede ('-ext 0 length')
// `length` is in beide gevallen de hele lengte van een doorsnede.
//
// Elke doorsnede gaat naar de backend als beginpunt + azimut + lengte (geo/sliceazimuth.js), dezelfde
// vorm als bij 'start & azimuth': bij 'middle' is het beginpunt een halve lengte teruggelegd langs de
// grootcirkel, met de koers die de lijn daar heeft.

import { clamp, normalizeAngle, bearing, angularDistance, frameFromAzimuth, alongEquator } from './sphere.js';
import { continuousNear, splitLineAtAntimeridian } from './antimeridian.js';
import * as arcs from './slicearc.js';
import * as azimuths from './sliceazimuth.js';


export const LIMITS = {
    //onder een graad draaien is er geen reeks meer; nul zou alle doorsnedes op elkaar leggen
    minSweep: 1,
    //een hele omloop; verder draaien herhaalt alleen
    maxSweep: 360,
    minCount: 2,
};

export const DEFAULT_SWEEP = 90;

const { compass } = azimuths;

//binnen de grenzen, met behoud van de draairichting (nul telt als met de klok mee)
export function clampSweep(sweep) {
    return (sweep < 0 ? -1 : 1) * clamp(Math.abs(sweep), LIMITS.minSweep, LIMITS.maxSweep);
}

//binnen de grenzen trekken; zonder geldige getallen null
export function sanitize(model) {
    const first = azimuths.sanitize(model);
    if (!first || !Number.isFinite(model.sweep)) return null;
    return { ...first, sweep: clampSweep(model.sweep) };
}

const isMiddle = (model) => model.pivot !== 'start';
//een hele omloop: de draaiing eindigt in de richting waarin hij begon
export const isFullTurn = (model) => Math.abs(model.sweep) >= LIMITS.maxSweep - 1e-9;
const fullTurn = isFullTurn;

/** Het aantal doorsnedes, minstens twee. */
export function count(model) {
    return Math.max(LIMITS.minCount, Math.round(model.count) || 0);
}

//Bij een hele omloop is de laatste stap die terug naar het begin: delen door het aantal, zodat de
//laatste doorsnede niet dezelfde is als de eerste (een video loopt dan vloeiend rond). Anders delen
//door aantal - 1, zoals -prot: de eerste en de laatste staan op az1 en az2.
const steps = (model) => (fullTurn(model) ? count(model) : count(model) - 1);

/** Hoeveel graden er tussen twee opeenvolgende doorsnedes gedraaid wordt. */
export function stepDegrees(model) {
    return Math.abs(model.sweep) / steps(model);
}

/** De azimut waar de draaiing eindigt (az2), 0..360. */
export function endAzimuth(model) {
    return compass(model.azimuth + model.sweep);
}

/**
 * De straal vanuit het draaipunt in een richting (standaard die van de eerste doorsnede), als
 * {point, azimuth, length}: het stuk lijn waar de grepen aan zitten. Bij 'middle' is dat de helft van
 * de doorsnede, de andere helft ligt aan de overkant van het draaipunt.
 */
export function ray(model, azimuth = model.azimuth) {
    return { point: model.point, azimuth: compass(azimuth), length: isMiddle(model) ? model.length / 2 : model.length };
}

/** De doorsnede in een richting, als beginpunt + azimut + lengte. */
export function profileOf(model, azimuth) {
    if (!isMiddle(model)) return { point: { ...model.point }, azimuth: compass(azimuth), length: model.length };

    //een halve lengte terug langs dezelfde grootcirkel, met de koers die de lijn daar heeft
    const arc = azimuths.makeArc({ point: model.point, azimuth, length: model.length });
    const start = arcs.at(arc, -model.length / 2);
    return {
        point: { lat: start.lat, lng: normalizeAngle(start.lng) },
        azimuth: azimuths.courseAt(arc, -model.length / 2),
        length: model.length,
    };
}

/** Alle doorsnedes van de reeks, in de volgorde waarin ze gemaakt worden. */
export function interpolate(model) {
    const n = count(model);
    const by = steps(model);
    return Array.from({ length: n }, (_, i) => profileOf(model, model.azimuth + model.sweep * (i / by)));
}

/** Andersom draaien: de reeks begint waar hij eindigde. */
export function reverse(model) {
    return { ...model, azimuth: endAzimuth(model), sweep: -model.sweep };
}


// ---------------------------------------------------------------------------
// Gebaren
// ---------------------------------------------------------------------------

/** Het draaipunt verplaatsen: richting, draaihoek en lengte blijven staan. */
export function movePivot(model, lng, lat) {
    return azimuths.movePoint(model, lng, lat);
}

/** De richting van het draaipunt naar (lng, lat); null op het draaipunt zelf of zijn tegenvoeter. */
export function bearingTo(model, lng, lat) {
    const d = angularDistance(model.point.lng, model.point.lat, lng, lat);
    if (d < 1e-6 || d > 180 - 1e-6) return null;
    return bearing(model.point.lng, model.point.lat, lng, lat);
}

/**
 * Hoe ver een draaigreep vanaf `start` gedraaid mag worden (graden, + met de klok mee) voor de
 * draaihoek aan zijn grens van een hele omloop zit. which: 'first' (az1) of 'last' (az2).
 */
export function turnRange(start, which) {
    return which === 'last'
        ? [-LIMITS.maxSweep - start.sweep, LIMITS.maxSweep - start.sweep]
        : [start.sweep - LIMITS.maxSweep, start.sweep + LIMITS.maxSweep];
}

/**
 * Een van de twee randen van de waaier `turned` graden verder gedraaid dan in `start`; de andere rand
 * blijft staan. De draaihoek wordt opgeteld, niet opnieuw gemeten, zodat hij voorbij 180° door kan
 * lopen. `step` rondt de azimut van de gedraaide rand af (0: niet). De hele omloop is daarbij ook een
 * stap: binnen een halve stap van 360° wordt het precies 360°, ook als de rand die blijft staan zelf
 * niet op het raster ligt (anders was een hele omloop met afronden onbereikbaar).
 */
export function turn(start, which, turned, step = 0) {
    const round = (azimuth) => (step ? Math.round(azimuth / step) * step : azimuth);
    const end = start.azimuth + start.sweep;
    const full = (sweep) => Boolean(step) && Math.abs(sweep) >= LIMITS.maxSweep - step / 2;
    const whole = (sweep) => (sweep < 0 ? -1 : 1) * LIMITS.maxSweep;

    if (which === 'last') {
        const raw = start.sweep + turned;
        return { ...start, sweep: full(raw) ? whole(raw) : clampSweep(round(end + turned) - start.azimuth) };
    }

    const raw = start.sweep - turned;
    const sweep = full(raw) ? whole(raw) : clampSweep(end - round(start.azimuth + turned));
    return { ...start, azimuth: compass(end - sweep), sweep };
}

/**
 * De doorsnedes langer of korter: `delta` graden gemeten langs de straal uit het draaipunt. Bij
 * 'middle' groeit de doorsnede aan beide kanten, de hele lengte dus twee keer zo hard. `step` rondt
 * de lengte af (0: niet).
 */
export function lengthen(model, delta, step = 0) {
    const raw = model.length + delta * (isMiddle(model) ? 2 : 1);
    const rounded = step ? Math.round(raw / step) * step : raw;
    return { ...model, length: clamp(rounded, azimuths.LIMITS.minLength, azimuths.LIMITS.maxLength) };
}


// ---------------------------------------------------------------------------
// Lijnen voor de kaart
// ---------------------------------------------------------------------------

//het boogje ligt op dit deel van de straal vanaf het draaipunt, en nooit verder dan zoveel graden
const ARC_FRACTION = 0.4;
const ARC_MAX_DEGREES = 40;
const ARC_DEGREES_PER_STEP = 4;

/**
 * Een boogje om het draaipunt, van de eerste richting naar de laatste: laat zien welke kant de reeks
 * op draait en hoe ver. Geknipt op de datumlijn.
 */
export function arcPieces(model) {
    const radius = Math.min(ray(model).length * ARC_FRACTION, ARC_MAX_DEGREES);
    const n = Math.max(2, Math.ceil(Math.abs(model.sweep) / ARC_DEGREES_PER_STEP));
    const points = [];

    for (let i = 0; i <= n; i++) {
        const frame = frameFromAzimuth(model.point.lng, model.point.lat, model.azimuth + model.sweep * (i / n));
        points.push(alongEquator(frame, radius));
    }

    return splitLineAtAntimeridian(continuousNear(points, model.point.lng));
}
