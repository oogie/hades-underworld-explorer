// Een reeks doorsnedes loodrecht op een pad met vrij veel bochten (slicing mode 'path'):
//
//   {points: [{lat, lng}, ...], length, flipped}
//
// Dat is 'tomo_path_slice -pfile -perp': een pad van (lon, lat)-punten, daarlangs op gelijke afstand
// een aantal padpunten, en in elk padpunt een doorsnede loodrecht op het pad. De azimut wijst naar
// rechts van de looprichting (`flipped`: naar links). `length` is de hele lengte van elke doorsnede.
//
// Uit de params reizen met het actieve model mee, net als bij de draaireeks (slicerotate.js):
//   count    het aantal doorsnedes; de eerste en de laatste staan op de uiteinden van het pad
//   anchor   waar het pad op elke doorsnede ligt: 'middle' ('-ext length/2 length/2', de standaard)
//            of 'start' ('-ext 0 length')
//
// Twee keuzes die van het script afwijken of het volgen:
//  - De padpunten liggen op het pad zoals het getekend is: grootcirkelstukken tussen de punten. Het
//    script interpoleert langs rechte koorden en snijdt daarbij de bochten af (intpol_lon_lat -ip).
//  - De richting van het pad in een padpunt is de koorde van een halve stap terug naar een halve
//    stap vooruit (aan de uiteinden eenzijdig). Het script neemt het vorige en het volgende padpunt
//    (een hele stap aan elke kant). In beide gevallen draait de azimut in een knik geleidelijk mee
//    in plaats van te springen; met de halve stap blijft hij dichter bij het getekende pad.
//
// Elke doorsnede gaat naar de backend als beginpunt + azimut + lengte (geo/sliceazimuth.js), dezelfde
// vorm als een enkele doorsnede.

import { unit, toLngLat, slerp, dot, clamp, normalizeAngle, angularDistance, frameFromAzimuth, toRotated, fromRotated } from './sphere.js';
import { unwrap, splitLineAtAntimeridian } from './antimeridian.js';
import * as arcs from './slicearc.js';
import * as azimuths from './sliceazimuth.js';


export const LIMITS = {
    minPoints: 2,
    //genoeg om een trench in detail te volgen; meer maakt de kaart (een greep per punt) onwerkbaar
    maxPoints: 200,
    //twee opeenvolgende punten dichter bij elkaar dan dit tellen als één punt
    minSegment: 0.001,
    //verder uit elkaar dan dit ligt de grootcirkel ertussen niet meer vast (tegenvoeters)
    maxSegment: 179,
    minCount: 2,
    //ingevoerde tekst: zoveel tekens hoogstens (parseText)
    maxTextLength: 20000,
};

const R = 180 / Math.PI;
const { maxLat } = azimuths.LIMITS;
const { compass } = azimuths;

const validPoint = (p) => Boolean(p) && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const tidyPoint = (p) => ({ lat: clamp(p.lat, -maxLat, maxLat), lng: normalizeAngle(p.lng) });
const distance = (p, q) => angularDistance(p.lng, p.lat, q.lng, q.lat);

//de punten binnen de grenzen; een punt dat (bijna) op zijn voorganger ligt of er (bijna) recht tegenover
//valt weg, en wat boven het maximum uitkomt ook
function tidyPoints(points) {
    const kept = [];
    for (const raw of Array.isArray(points) ? points : []) {
        if (!validPoint(raw)) continue;
        const p = tidyPoint(raw);
        const previous = kept[kept.length - 1];
        if (previous) {
            const d = distance(previous, p);
            if (d < LIMITS.minSegment || d > LIMITS.maxSegment) continue;
        }
        kept.push(p);
        if (kept.length === LIMITS.maxPoints) break;
    }
    return kept;
}

//binnen de grenzen trekken; zonder twee bruikbare punten of een geldige lengte null
export function sanitize(model) {
    if (!model || !Number.isFinite(model.length)) return null;
    const points = tidyPoints(model.points);
    if (points.length < LIMITS.minPoints) return null;
    return {
        points,
        length: clamp(model.length, azimuths.LIMITS.minLength, azimuths.LIMITS.maxLength),
        flipped: Boolean(model.flipped),
    };
}

/** Het aantal doorsnedes, minstens twee. */
export function count(model) {
    return Math.max(LIMITS.minCount, Math.round(model.count) || 0);
}

const isMiddle = (model) => model.anchor !== 'start';


// ---------------------------------------------------------------------------
// Het pad belopen
// ---------------------------------------------------------------------------

//het pad als eenheidsvectoren met de booglengte tot elk punt
function track(model) {
    const vectors = model.points.map((p) => unit(p.lng, p.lat));
    const at = [0];
    for (let i = 1; i < model.points.length; i++) at.push(at[i - 1] + distance(model.points[i - 1], model.points[i]));
    return { vectors, at, length: at[at.length - 1] };
}

//de eenheidsvector op booglengte s langs het pad (binnen het pad getrokken)
function vectorAt(tr, s) {
    const x = clamp(s, 0, tr.length);
    let i = 1;
    while (i < tr.at.length - 1 && tr.at[i] < x) i++;
    const span = tr.at[i] - tr.at[i - 1];
    return slerp(tr.vectors[i - 1], tr.vectors[i], span > 0 ? (x - tr.at[i - 1]) / span : 0);
}

const toPoint = (v) => { const p = toLngLat(v); return { lat: p.lat, lng: normalizeAngle(p.lng) }; };

/** De lengte van het pad in graden. */
export function pathLength(model) {
    return track(model).length;
}

/** Hoeveel graden er langs het pad tussen twee opeenvolgende doorsnedes ligt. */
export function stepDegrees(model) {
    return pathLength(model) / (count(model) - 1);
}

/** Het punt halverwege het pad. */
export function centre(model) {
    const tr = track(model);
    return toPoint(vectorAt(tr, tr.length / 2));
}

//de koers (0..360 vanaf noord) van het pad op booglengte s, gemeten over de koorde van s - h naar s + h
function courseAt(tr, s, h) {
    const p = vectorAt(tr, s);
    const [from, to] = [vectorAt(tr, s - h), vectorAt(tr, s + h)];
    const chord = [to[0] - from[0], to[1] - from[1], to[2] - from[2]];
    //lokale oost- en noordrichting in het padpunt; de koorde wordt daarop geprojecteerd
    const { lng, lat } = toLngLat(p);
    const frame = frameFromAzimuth(lng, lat, 0);   //ey: noord, ez: west
    const north = dot(chord, frame.ey);
    const east = -dot(chord, frame.ez);
    return compass(Math.atan2(east, north) * R);
}

//de doorsnede door padpunt `point` met azimut `azimuth`, als beginpunt + azimut + lengte
function profileThrough(model, point, azimuth) {
    if (!isMiddle(model)) return { point, azimuth: compass(azimuth), length: model.length };

    //een halve lengte terug langs dezelfde grootcirkel, met de koers die de lijn daar heeft
    const arc = azimuths.makeArc({ point, azimuth, length: model.length });
    const start = arcs.at(arc, -model.length / 2);
    return {
        point: { lat: start.lat, lng: normalizeAngle(start.lng) },
        azimuth: azimuths.courseAt(arc, -model.length / 2),
        length: model.length,
    };
}

//de padpunten met de azimut van hun doorsnede: [{point, azimuth}]
function stations(model) {
    const tr = track(model);
    const n = count(model);
    const step = tr.length / (n - 1);
    const turn = model.flipped ? -90 : 90;
    return Array.from({ length: n }, (_, i) => {
        const s = step * i;
        return { point: toPoint(vectorAt(tr, s)), azimuth: compass(courseAt(tr, s, step / 2) + turn) };
    });
}

/** Alle doorsnedes van de reeks, van het begin van het pad naar het eind. */
export function interpolate(model) {
    return stations(model).map((station) => profileThrough(model, station.point, station.azimuth));
}

/**
 * De straal van de eerste doorsnede vanuit het begin van het pad, als {point, azimuth, length}: het
 * stuk lijn waar de lengtegreep aan zit. Bij 'middle' is dat de helft van de doorsnede.
 */
export function firstRay(model) {
    const first = stations(model)[0];
    return { point: first.point, azimuth: first.azimuth, length: isMiddle(model) ? model.length / 2 : model.length };
}


// ---------------------------------------------------------------------------
// Gebaren
// ---------------------------------------------------------------------------

//de punten vervangen als het resultaat een geldig pad is; anders blijft het model zoals het was
function withPoints(model, points) {
    const tidy = tidyPoints(points);
    //een punt dat wegviel (op zijn buurman gesleept) verandert het aantal: dan telt het gebaar niet
    return tidy.length === points.length && tidy.length >= LIMITS.minPoints ? { ...model, points: tidy } : model;
}

/** Punt `index` naar (lng, lat). */
export function movePoint(model, index, lng, lat) {
    return withPoints(model, model.points.map((p, i) => (i === index ? { lat, lng } : p)));
}

/** Een punt erbij ná punt `index` (dus op het padstuk van index naar index + 1). */
export function insertPoint(model, index, point) {
    if (model.points.length >= LIMITS.maxPoints) return model;
    return withPoints(model, [...model.points.slice(0, index + 1), point, ...model.points.slice(index + 1)]);
}

/** Een punt erbij aan het eind van het pad. */
export function appendPoint(model, point) {
    return insertPoint(model, model.points.length - 1, point);
}

/** Punt `index` weghalen; er blijven er minstens twee. */
export function removePoint(model, index) {
    if (model.points.length <= LIMITS.minPoints) return model;
    return withPoints(model, model.points.filter((_, i) => i !== index));
}

/** Kan er nog een punt bij, en kan er nog een af? */
export const canAdd = (model) => model.points.length < LIMITS.maxPoints;
export const canRemove = (model) => model.points.length > LIMITS.minPoints;

/** De middens van de padstukken: daar zitten de grepen die een punt invoegen. */
export function midpoints(model) {
    const tr = track(model);
    return tr.vectors.slice(1).map((v, i) => toPoint(slerp(tr.vectors[i], v, 0.5)));
}

/** Begin en eind van elke doorsnede ruilen: de azimut wijst naar de andere kant van het pad. */
export function flip(model) {
    return { ...model, flipped: !model.flipped };
}

/**
 * Het pad andersom doorlopen. De doorsnedes blijven dezelfde lijnen in dezelfde richting (rechts van
 * de nieuwe looprichting is links van de oude, vandaar ook `flipped` om); alleen de volgorde keert om.
 */
export function reverse(model) {
    return { ...model, points: [...model.points].reverse(), flipped: !model.flipped };
}

/**
 * De doorsnedes langer of korter: `delta` graden gemeten langs de straal uit het pad. Bij 'middle'
 * groeit de doorsnede aan beide kanten, de hele lengte dus twee keer zo hard. `step` rondt af (0: niet).
 */
export function lengthen(model, delta, step = 0) {
    const raw = model.length + delta * (isMiddle(model) ? 2 : 1);
    const rounded = step ? Math.round(raw / step) * step : raw;
    return { ...model, length: clamp(rounded, azimuths.LIMITS.minLength, azimuths.LIMITS.maxLength) };
}

/**
 * Het hele pad verschuiven: wat op `from` lag komt op `to`, de richting ten opzichte van het lokale
 * noorden blijft staan (een starre draaiing van de bol, dus de vorm van het pad blijft gelijk).
 */
export function move(model, from, to) {
    const [a, b] = [frameFromAzimuth(from.lng, from.lat, 0), frameFromAzimuth(to.lng, clamp(to.lat, -maxLat, maxLat), 0)];
    const carry = (p) => { const r = toRotated(a, p.lng, p.lat); return fromRotated(b, r.x, r.y); };
    return withPoints(model, model.points.map(carry));
}


// ---------------------------------------------------------------------------
// Lijnen voor de kaart
// ---------------------------------------------------------------------------

const DEGREES_PER_STEP = 2;

/** Het pad zelf, elk stuk als grootcirkel bemonsterd en op de datumlijn geknipt. */
export function pathPieces(model) {
    const tr = track(model);
    const line = [toLngLat(tr.vectors[0])];
    for (let i = 1; i < tr.vectors.length; i++) {
        const n = Math.max(1, Math.ceil((tr.at[i] - tr.at[i - 1]) / DEGREES_PER_STEP));
        for (let k = 1; k <= n; k++) line.push(toLngLat(slerp(tr.vectors[i - 1], tr.vectors[i], k / n)));
    }
    return splitLineAtAntimeridian(unwrap(line));
}


// ---------------------------------------------------------------------------
// Het pad als tekst: één punt per regel, 'lon lat' (het padbestand van tomo_path_slice -pfile)
// ---------------------------------------------------------------------------

const DECIMALS = 4;
const format = (value) => String(Number(value.toFixed(DECIMALS)));

/** De punten als tekst, één 'lon lat' per regel. */
export function toText(model) {
    return model.points.map((p) => `${format(p.lng)} ${format(p.lat)}`).join('\n');
}

//alleen een getal in gewone notatie; al het andere (ook 'NaN', 'Infinity', hex) is geen getal
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d{1,3})?$/;

/**
 * Tekst naar punten: {points} of {error}. Per regel 'lon lat', gescheiden door spaties, tabs, een komma
 * of een puntkomma. Lege regels en regels die met # beginnen tellen niet. Een derde kolom (de azimut
 * per punt in een padbestand van tomo_path_slice) wordt niet gebruikt. Met `header` (een bestand) valt
 * een eerste regel '0 0' of '0 1' weg: de kopregel van zo'n padbestand. In getypte tekst niet, want
 * daar kan '0 0' ook gewoon het eerste punt zijn. Lengtegraad -180..360, breedtegraad binnen de grenzen
 * van de kaart. Er komt niets anders uit dan getallen: de tekst zelf gaat nergens heen.
 */
export function parseText(text, { header = false } = {}) {
    if (typeof text !== 'string') return { error: 'No text' };
    if (text.length > LIMITS.maxTextLength) return { error: `Too much text: at most ${LIMITS.maxTextLength} characters` };

    const rows = [];
    const lines = text.split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line || line.startsWith('#')) continue;
        const parts = line.split(/[\s,;]+/).filter(Boolean);
        const where = `Line ${i + 1}`;
        if (parts.length < 2 || parts.length > 3) return { error: `${where}: expected a longitude and a latitude` };
        if (!parts.every((part) => NUMBER.test(part))) return { error: `${where}: not a number` };
        rows.push({ where, lng: Number(parts[0]), lat: Number(parts[1]), columns: parts.length });
    }

    //de kopregel van een padbestand: '0 0' (alleen lon lat) of '0 1' (met azimut)
    const first = rows[0];
    const hasHeader = header && first && first.columns === 2 && first.lng === 0 && (first.lat === 0 || first.lat === 1);
    const data = hasHeader ? rows.slice(1) : rows;

    for (const row of data) {
        if (row.lng < -180 || row.lng > 360) return { error: `${row.where}: longitude must be between -180 and 360` };
        if (row.lat < -maxLat || row.lat > maxLat) return { error: `${row.where}: latitude must be between -${maxLat} and ${maxLat}` };
    }
    if (data.length > LIMITS.maxPoints) return { error: `Too many points: at most ${LIMITS.maxPoints}` };

    const points = tidyPoints(data.map((row) => ({ lat: row.lat, lng: row.lng })));
    if (points.length < LIMITS.minPoints) return { error: `A path needs at least ${LIMITS.minPoints} different points` };
    return { points };
}
