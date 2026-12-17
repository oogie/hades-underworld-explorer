// De geometrie van het Slices-werkblad, als één object in spec.geometry:
//
//   { simple: {p1, p2} | null, line: {a, b} | null, curve: {a, b, c1, c2} | null,
//     azimuth: {point, azimuth, length} | null, lineAzimuth: {a, b} | null, curveAzimuth: {a, b, c1, c2} | null,
//     rotate: {point, azimuth, length, sweep} | null, path: {points, length, flipped} | null }
//
// Het padtype 'rotate' is een reeks doorsnedes die om één punt draait (geo/slicerotate.js); het heeft
// maar één invoervorm en geen profiel A en B. Waar het draaipunt op de doorsnedes ligt (begin of midden)
// staat in params.rotatePivot.
// Het padtype 'path' is een reeks doorsnedes loodrecht op een pad met vrij veel punten
// (geo/slicetrack.js); ook dat heeft één invoervorm en geen profiel A en B. Waar het pad op de
// doorsnedes ligt (midden of begin) staat in params.pathAnchor.
//
// Elk padtype (params.pathType) heeft twee invoervormen (params.sliceInput): 'points', met elke doorsnede
// als twee eindpunten {p1, p2}, en 'azimuth', met elke doorsnede als beginpunt + azimut + lengte
// (geo/sliceazimuth.js, tot 360°). In `lineAzimuth` en `curveAzimuth` hebben a en b die laatste vorm, en
// loopt het pad van de reeks door hun beginpunten in plaats van hun middelpunten (geo/sliceline.js).
// De sleutel van de actieve vorm heet hier de modus (modeOf).
// Alle padtypen blijven bewaard, zodat wisselen van type (params.pathType) niets weggooit;
// het aantal profielen staat in params.profileCount. Er is geen vaste beginplek: een padtype dat
// nog nooit geplaatst is, is null en krijgt zijn figuur van "new …" (sliceWithin) midden in het
// kaartbeeld. Hier staan het overnemen van de plaatsing bij het wisselen, de gebaren op de hele
// figuur (verplaatsen, draaien, omdraaien) en de vertaling naar de coördinaatvelden in het paneel.
// De doorsnedes zelf rekenen slicearc.js en sliceline.js.

import { frameFromAzimuth, toRotated, fromRotated, angularDistance, bearing, normalizeAngle, clamp } from './sphere.js';
import * as arcs from './slicearc.js';
import * as lines from './sliceline.js';
import * as azimuths from './sliceazimuth.js';
import * as rotates from './slicerotate.js';
import * as tracks from './slicetrack.js';
import { general } from '../helpers/general.js';


export const PATH_TYPES = ['simple', 'line', 'curve', 'rotate', 'path'];

//per padtype de modus van de invoervorm beginpunt + azimut + lengte
const AZIMUTH_MODES = { simple: 'azimuth', line: 'lineAzimuth', curve: 'curveAzimuth' };
const PATH_TYPE_OF = { azimuth: 'simple', lineAzimuth: 'line', curveAzimuth: 'curve' };

//de sleutel in de geometrie van de vorm die bij deze params actief is
export function modeOf(params) {
    return (params.sliceInput === 'azimuth' && AZIMUTH_MODES[params.pathType]) || params.pathType;
}

//ligt in deze modus elke doorsnede vast als beginpunt + azimut + lengte?
export const isAzimuthMode = (mode) => mode in PATH_TYPE_OF;
//het padtype van een modus, en de modus van hetzelfde padtype in de andere invoervorm
export const pathTypeOf = (mode) => PATH_TYPE_OF[mode] || mode;
const pointsMode = (mode) => pathTypeOf(mode);
const azimuthMode = (mode) => AZIMUTH_MODES[pathTypeOf(mode)];
//de params die bij een modus horen (het omgekeerde van modeOf)
export const paramsOf = (mode) => ({ pathType: pathTypeOf(mode), sliceInput: isAzimuthMode(mode) ? 'azimuth' : 'points' });

//één doorsnede (geen reeks)?
export const isSingleMode = (mode) => pathTypeOf(mode) === 'simple';
const isSingle = isSingleMode;
const isCurve = (mode) => pathTypeOf(mode) === 'curve';
//een reeks die om één punt draait (geen profiel A en B, één invoervorm)
export const isRotateMode = (mode) => mode === 'rotate';
//een reeks loodrecht op een pad van losse punten (geen profiel A en B, één invoervorm)
export const isPathMode = (mode) => mode === 'path';
//een reeks tussen twee eindprofielen A en B (line of curve, in een van beide invoervormen)
export const isPairMode = (mode) => !isSingle(mode) && !isRotateMode(mode) && !isPathMode(mode);

//gemiddelde omtrek van de aarde gedeeld door 360, voor de afgeleide regels in het paneel
export const KM_PER_DEGREE = 111.19;

const { maxLat, minLength, maxLength } = arcs.LIMITS;

const clonePoint = (p) => ({ lat: p.lat, lng: p.lng });
//een doorsnede in een van beide vormen
const cloneProfile = (s) => (s.point
    ? { point: clonePoint(s.point), azimuth: s.azimuth, length: s.length }
    : { p1: clonePoint(s.p1), p2: clonePoint(s.p2) });

const validPoint = (p) => Boolean(p) && Number.isFinite(p.lat) && Number.isFinite(p.lng);
const tidyPoint = (p) => ({ lat: clamp(p.lat, -maxLat, maxLat), lng: normalizeAngle(p.lng) });
const validProfile = (s) => Boolean(s) && validPoint(s.p1) && validPoint(s.p2);

const lengthOf = (s) => angularDistance(s.p1.lng, s.p1.lat, s.p2.lng, s.p2.lat);
//met een marge voor afrondfouten: precies op de grens gezet (dragEndpoint) meet soms een haar eronder
const withinLength = (s) => lengthOf(s) >= minLength - 1e-9 && lengthOf(s) <= maxLength + 1e-9;

//binnen de grenzen trekken; een doorsnede die net te kort of te lang is (afrondfouten als een eindpunt op
//het andere gesleept wordt, of een figuur tegen een pool) gaat langs zijn eigen grootcirkel naar de grens.
//Het resultaat is nooit null: de grepen op de kaart rekenen op een geldige doorsnede.
function tidyProfile(s) {
    const profile = { p1: tidyPoint(s.p1), p2: tidyPoint(s.p2) };
    if (withinLength(profile)) return profile;
    return { ...profile, ...arcs.dragEndpoint(profile, 'end', profile.p2.lng, profile.p2.lat) };
}


//geladen of getypte waarden binnen de grenzen trekken; een padtype zonder geldige doorsnede(s) wordt null
export function sanitizeSliceGeometry(input) {
    const profile = (s) => (validProfile(s) ? tidyProfile(s) : null);
    //een reeks van twee profielen, elk door `one` opgeschoond; bij een curve met zijn controlepunten
    //(ontbreken die, dan begint de curve recht)
    const series = (s, one, curve) => {
        const [a, b] = [one(s?.a), one(s?.b)];
        if (!a || !b) return null;
        if (!curve) return { a, b };
        const controls = validPoint(s.c1) && validPoint(s.c2)
            ? { c1: tidyPoint(s.c1), c2: tidyPoint(s.c2) }
            : lines.straightControls({ a, b });
        return { a, b, ...controls };
    };

    return {
        simple: profile(input?.simple),
        azimuth: azimuths.sanitize(input?.azimuth),
        line: series(input?.line, profile, false),
        curve: series(input?.curve, profile, true),
        lineAzimuth: series(input?.lineAzimuth, azimuths.sanitize, false),
        curveAzimuth: series(input?.curveAzimuth, azimuths.sanitize, true),
        rotate: rotates.sanitize(input?.rotate),
        path: tracks.sanitize(input?.path),
    };
}

//is dit padtype al eens geplaatst (getekend of getypt)?
export function hasPlacement(geometry, mode) {
    return Boolean(sanitizeSliceGeometry(geometry)[mode]);
}

//een controlepunt van een curve dat met zijn anker meeschuift (van `from` naar `to`), zoals het handvat
//van een bezier-anker met dat anker meebeweegt
export function shiftControl(control, from, to) {
    return tidyPoint({ lat: control.lat + (to.lat - from.lat), lng: control.lng + normalizeAngle(to.lng - from.lng) });
}

//een reeks waarvan de profielen veranderd zijn (andere vorm, omgedraaid): de controlepunten van een
//curve schuiven mee met het anker waar ze aan vasthaken (midden of beginpunt, lines.controlAnchors)
function carryControls(before, after) {
    if (!before.c1) return after;
    const [from, to] = [lines.controlAnchors(before), lines.controlAnchors(after)];
    return { ...after, c1: shiftControl(before.c1, from.c1, to.c1), c2: shiftControl(before.c2, from.c2, to.c2) };
}

//dezelfde figuur in de andere invoervorm, onder de modus van die vorm. Naar eindpunten wordt een lijn
//langer dan 179° ingekort (azimuths.toEndpoints). A en B blijven dezelfde lijnen; bij een reeks
//verschuiven de tussenprofielen iets, omdat het pad dan door de beginpunten loopt in plaats van de
//middelpunten (of andersom).
function convertForm(g, from) {
    const toAzimuth = !isAzimuthMode(from);
    const to = toAzimuth ? azimuthMode(from) : pointsMode(from);
    if (!g[from]) return g;

    const one = (profile) => (toAzimuth ? azimuths.fromEndpoints(profile) : azimuths.toEndpoints(profile).profile);
    if (isSingle(from)) return { ...g, [to]: one(g[from]) };
    return { ...g, [to]: carryControls(g[from], { a: one(g[from].a), b: one(g[from].b) }) };
}

//bij het wisselen van padtype neemt het nieuwe type de plaatsing over: de enkele doorsnede wordt
//profiel A van een reeks, en de twee profielen van een reeks gaan mee naar het andere reekstype.
//Vanuit de enkele doorsnede houdt de reeks zijn eigen laatste B. Is er geen B (het reekstype is nog
//nooit geplaatst), dan blijft het type null en tekent de pagina het nieuw. De curve begint altijd recht.
//Dat geldt binnen één invoervorm. Wisselt de invoervorm (convertForm), dan loopt het via de vorm met
//eindpunten: bij het verlaten van de azimutvorm wordt de figuur eerst {p1, p2} (een lijn langer dan
//179° wordt ingekort), bij het binnenkomen wordt de figuur met eindpunten omgezet.
export function seedPathType(geometry, from, to) {
    let g = sanitizeSliceGeometry(geometry);
    if (from === to || !g[from]) return g;
    //een pad van losse punten neemt niets over en geeft niets door: het houdt zijn eigen laatste plaatsing
    if (isPathMode(from) || isPathMode(to)) return g;

    //de draaireeks neemt de (eerste) doorsnede over als zijn eerste richting: het beginpunt wordt het
    //draaipunt, de draaihoek blijft die van de vorige keer. Andersom gaat de eerste richting mee als
    //doorsnede vanaf het draaipunt. Beide lopen via de enkele doorsnede als punt + azimut + lengte.
    if (isRotateMode(to)) {
        const first = (from === 'azimuth' ? g : seedPathType(g, from, 'azimuth')).azimuth;
        return first ? { ...g, rotate: rotates.sanitize({ ...first, sweep: g.rotate?.sweep ?? rotates.DEFAULT_SWEEP }) } : g;
    }
    if (isRotateMode(from)) {
        const { sweep, ...first } = g.rotate;
        const single = { ...g, azimuth: first };
        return to === 'azimuth' ? single : seedPathType(single, 'azimuth', to);
    }

    if (isAzimuthMode(from) !== isAzimuthMode(to)) {
        if (isAzimuthMode(from)) return seedPathType(convertForm(g, from), pointsMode(from), to);
        g = seedPathType(g, from, pointsMode(to));
        //alleen als het padtype met eindpunten nu geplaatst is valt er iets om te zetten
        return g[pointsMode(to)] ? convertForm(g, pointsMode(to)) : g;
    }

    const a = cloneProfile(isSingle(from) ? g[from] : g[from].a);
    if (isSingle(to)) return { ...g, [to]: a };

    const b = isSingle(from) ? g[to]?.b : g[from].b;
    if (!b) return g;

    const series = { a, b: cloneProfile(b) };
    return { ...g, [to]: isCurve(to) ? { ...series, ...lines.straightControls(series) } : series };
}

//het model van de actieve modus zoals slicearc.js/sliceline.js het verwachten: {p1, p2} of de reeks met
//aantal; null als dit padtype nog niet geplaatst is
export function activeModel(geometry, params) {
    const g = sanitizeSliceGeometry(geometry);
    const mode = modeOf(params);
    if (!g[mode]) return null;
    if (isSingle(mode)) return g[mode];
    //de draaireeks krijgt ook mee waar het draaipunt op de doorsnedes ligt (slicerotate.js)
    if (isRotateMode(mode)) return { ...g[mode], count: params.profileCount, pivot: params.rotatePivot === 'start' ? 'start' : 'middle' };
    //het pad krijgt mee waar het op de doorsnedes ligt (slicetrack.js)
    if (isPathMode(mode)) return { ...g[mode], count: params.profileCount, anchor: params.pathAnchor === 'start' ? 'start' : 'middle' };
    return { ...g[mode], count: params.profileCount };
}

//het model terug in de geometrie, onder zijn modus (modeOf)
export function withActiveModel(geometry, mode, model) {
    const { count, pivot, anchor, ...rest } = model;
    return { ...sanitizeSliceGeometry(geometry), [mode]: rest };
}

//alle doorsnedes die er getekend worden, van A naar B, elk in de vorm van de modus: {p1, p2} of
//{point, azimuth, length}; leeg zonder plaatsing
export function profilesOf(geometry, params) {
    const model = activeModel(geometry, params);
    if (!model) return [];
    if (isRotateMode(modeOf(params))) return rotates.interpolate(model);
    if (isPathMode(modeOf(params))) return tracks.interpolate(model);
    return isSingle(modeOf(params)) ? [model] : lines.interpolate(model);
}


// ---------------------------------------------------------------------------
// Gebaren op de hele figuur
// ---------------------------------------------------------------------------

//begin en eind ruilen: dezelfde lijnen, maar links en rechts wisselen in het plaatje
//In de azimutvorm is het beginpunt het anker van een profiel: bij een reeks loopt het pad daarna door de
//oude eindpunten, en de controlepunten van een curve schuiven daarheen mee.
export function flipDirection(model, pathType) {
    if (isPathMode(pathType)) return tracks.flip(model);
    if (pathType === 'azimuth') return azimuths.flip(model);
    if (pathType === 'simple') return arcs.flip(model);
    if (isAzimuthMode(pathType)) return carryControls(model, { ...model, a: azimuths.flip(model.a), b: azimuths.flip(model.b) });
    return { ...model, a: arcs.flip(model.a), b: arcs.flip(model.b) };
}

//de reeks omkeren: profiel A en B ruilen van plaats, bij een curve gaan de hendels mee (c1 hoort bij A)
//Een draaireeks draait de andere kant op en begint waar hij eindigde.
export function reverseSeries(model) {
    if (Number.isFinite(model.sweep)) return rotates.reverse(model);
    if (Array.isArray(model.points)) return tracks.reverse(model);
    const reversed = { ...model, a: model.b, b: model.a };
    return model.c1 ? { ...reversed, c1: model.c2, c2: model.c1 } : reversed;
}

//gekoppelde lengte: het andere eindprofiel krijgt de lengte van het profiel dat net veranderd is
//(met eindpunten om zijn eigen midden, in de azimutvorm vanaf zijn eigen beginpunt)
export function equalizeLengths(model, changed) {
    const other = changed === 'a' ? 'b' : 'a';
    if (model[other].point) return { ...model, [other]: { ...model[other], length: model[changed].length } };
    const d = lines.describe(model[other]);
    return { ...model, [other]: lines.fromCenter(d.center, d.azimuth, lines.describe(model[changed]).length) };
}

//het middelpunt van de figuur: van de doorsnede, of van het pad van de reeks (door de middelpunten, in
//de azimutvorm door de beginpunten)
export function figureCentre(model, pathType) {
    if (isPathMode(pathType)) return tracks.centre(model);
    if (pathType === 'azimuth') return azimuths.centre(model);
    return pathType === 'simple' ? lines.describe(model).center : lines.seriesCenter(model);
}

//elk {lat, lng} in het model door fn halen; getallen zoals count blijven staan. Een doorsnede als
//beginpunt + azimut + lengte gaat mee via zijn beginpunt en een punt even verderop op de lijn: daaruit
//volgt de azimut op de nieuwe plek (fn is een starre draaiing, dus de lijn blijft een grootcirkel)
function mapPoints(value, fn) {
    if (!value || typeof value !== 'object') return value;
    if (validPoint(value)) return fn(value);
    if (azimuths.isValid(value)) {
        const ahead = arcs.at(azimuths.makeArc(value), Math.min(value.length, 1));
        const [point, next] = [fn(value.point), fn({ lat: ahead.lat, lng: normalizeAngle(ahead.lng) })];
        return { point, azimuth: azimuths.compass(bearing(point.lng, point.lat, next.lng, next.lat)), length: value.length };
    }
    return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, mapPoints(part, fn)]));
}

//een starre draaiing van de bol: wat in stelsel `from` op (x, y) lag, komt in stelsel `to` op (x, y).
//Grootcirkels blijven grootcirkels, dus begin- en eindpunten zijn genoeg om een doorsnede mee te nemen.
function transport(from, to) {
    return (p) => {
        const r = toRotated(from, p.lng, p.lat);
        return tidyPoint(fromRotated(to, r.x, r.y));
    };
}

//de hele figuur verschuiven; de richting ten opzichte van het lokale noorden blijft staan
export function moveFigure(model, pathType, to) {
    const from = figureCentre(model, pathType);
    const centre = tidyPoint(to);
    return mapPoints(model, transport(frameFromAzimuth(from.lng, from.lat, 0), frameFromAzimuth(centre.lng, centre.lat, 0)));
}

//de hele figuur om haar middelpunt draaien, `degrees` met de klok mee
export function rotateFigure(model, pathType, degrees) {
    const c = figureCentre(model, pathType);
    return mapPoints(model, transport(frameFromAzimuth(c.lng, c.lat, 0), frameFromAzimuth(c.lng, c.lat, degrees)));
}

//een nieuwe figuur midden in het kaartbeeld: één doorsnede west-oost over een derde van de breedte; een
//reeks staat een kwartslag gedraaid, twee profielen zuid-noord naast elkaar (A west, B oost), zodat de
//reeks van links naar rechts loopt en de profielen niet met het pad van de reeks samenvallen
export function sliceWithin(view, geometry, pathType) {
    const g = sanitizeSliceGeometry(geometry);

    //de draaireeks: het draaipunt midden in beeld, de eerste richting naar het oosten, een kwartslag draaien
    if (isRotateMode(pathType)) {
        const point = { lat: clamp(view.lat, -80, 80), lng: normalizeAngle(view.lng) };
        return { ...g, rotate: rotates.sanitize({ point, azimuth: 90, length: clamp(view.lngSpan / 4, 2, 90), sweep: rotates.DEFAULT_SWEEP }) };
    }

    //het pad: drie punten west-oost door het midden van het beeld, met een flauwe knik zodat te zien is
    //dat de doorsnedes het pad volgen; de doorsnedes zelf staan er dwars op (zuid-noord)
    if (isPathMode(pathType)) {
        const lat = clamp(view.lat, -60, 60);
        const reach = clamp(view.lngSpan / 4, 2, 40);
        const bend = clamp(view.latSpan / 12, 0.5, 10);
        const points = [-reach, 0, reach].map((dx, i) => ({ lat: lat + (i === 1 ? bend : 0), lng: normalizeAngle(view.lng + dx) }));
        return { ...g, path: tracks.sanitize({ points, length: clamp(view.latSpan / 3, 2, 60), flipped: false }) };
    }

    if (isSingle(pathType)) {
        const length = clamp(view.lngSpan / 3, 2, maxLength);
        const profile = lines.fromCenter({ lat: clamp(view.lat, -80, 80), lng: normalizeAngle(view.lng) }, 90, length);
        return pathType === 'simple' ? { ...g, simple: profile } : { ...g, azimuth: azimuths.fromEndpoints(profile) };
    }

    //zuid-noord profielen blijven van de polen af: het middelpunt zo dat de uiteinden binnen ±80° liggen
    const length = clamp(view.latSpan / 3, 2, 60);
    const lat = clamp(view.lat, -(80 - length / 2), 80 - length / 2);
    const offset = clamp(view.lngSpan / 6, 1, 40);
    const profile = (lng) => lines.fromCenter({ lat, lng: normalizeAngle(lng) }, 0, length);

    //in de azimutvorm dezelfde twee lijnen, elk vanaf zijn zuidelijke punt
    const one = (lng) => (isAzimuthMode(pathType) ? azimuths.fromEndpoints(profile(lng)) : profile(lng));
    const series = { a: one(view.lng - offset), b: one(view.lng + offset) };
    return { ...g, [pathType]: isCurve(pathType) ? { ...series, ...lines.straightControls(series) } : series };
}


// ---------------------------------------------------------------------------
// De coördinaatvelden in het paneel (type 'coordinates', zie params/slice_params.js)
// ---------------------------------------------------------------------------

const POINTS = {
    simple: [['start', 'Start'], ['end', 'End']],
    series: [['aStart', 'A start'], ['aEnd', 'A end'], ['bStart', 'B start'], ['bEnd', 'B end']],
    //de curve heeft daarbij zijn twee bezier-controlepunten
    curve: [['control1', 'Control 1'], ['control2', 'Control 2']],
};

const pointsFor = (params) => (params.pathType === 'simple' ? POINTS.simple
    : params.pathType === 'curve' ? [...POINTS.series, ...POINTS.curve] : POINTS.series);

//de vorm punt + azimut + lengte: vier velden per doorsnede. Bij een reeks krijgen de sleutels het
//voorvoegsel van het profiel (aPointLat, bLength, ...) en de labels de letter
const AZIMUTH_FIELDS = [
    { key: 'pointLat', label: 'start latitude', min: -maxLat, max: maxLat, step: 0.5 },
    { key: 'pointLng', label: 'start longitude', min: -180, max: 180, step: 0.5 },
    { key: 'azimuth', label: 'azimuth (°)', min: 0, max: 360, step: 1 },
    { key: 'length', label: 'length (°)', min: azimuths.LIMITS.minLength, max: azimuths.LIMITS.maxLength, step: 1 },
];

const capital = (text) => text[0].toUpperCase() + text.slice(1);

//de velden van één doorsnede; prefix '' voor de enkele, 'a' of 'b' in een reeks
function azimuthFields(prefix) {
    return AZIMUTH_FIELDS.map((field) => (prefix
        ? { ...field, key: prefix + capital(field.key), label: `${prefix.toUpperCase()} ${field.label}` }
        : { ...field, label: capital(field.label) }));
}

function azimuthToFields(model, prefix) {
    if (!model) return {};
    const values = [model.point.lat, model.point.lng, model.azimuth, model.length];
    return Object.fromEntries(azimuthFields(prefix).map((field, index) => [field.key, values[index]]));
}

//een getypte waarde buiten de grenzen van zijn veld telt niet: de doorsnede blijft dan zoals hij was
function fieldsToAzimuth(fields, model, prefix) {
    const current = azimuthToFields(model, prefix);
    const value = ({ key, min, max }) => (Number.isFinite(fields[key]) && fields[key] >= min && fields[key] <= max ? fields[key] : current[key]);
    const [lat, lng, azimuth, length] = azimuthFields(prefix).map(value);
    return azimuths.sanitize({ point: { lat, lng }, azimuth, length }) || model;
}

const pointFields = (points) => points.flatMap(([prefix, label]) => [
    { key: `${prefix}Lat`, label: `${label} latitude`, min: -maxLat, max: maxLat, step: 0.5 },
    { key: `${prefix}Lng`, label: `${label} longitude`, min: -180, max: 180, step: 0.5 },
]);

//de draaireeks: het draaipunt, de eerste richting, de draaihoek (met teken) en de lengte van elke doorsnede
const ROTATE_FIELDS = [
    { key: 'pivotLat', label: 'Pivot latitude', min: -maxLat, max: maxLat, step: 0.5 },
    { key: 'pivotLng', label: 'Pivot longitude', min: -180, max: 180, step: 0.5 },
    { key: 'startAzimuth', label: 'Start azimuth (°)', min: 0, max: 360, step: 1 },
    { key: 'rotation', label: 'Rotation (°, negative is anticlockwise)', min: -rotates.LIMITS.maxSweep, max: rotates.LIMITS.maxSweep, step: 5 },
    { key: 'length', label: 'Length (°)', min: azimuths.LIMITS.minLength, max: azimuths.LIMITS.maxLength, step: 1 },
];

function rotateToFields(model) {
    if (!model) return {};
    return { pivotLat: model.point.lat, pivotLng: model.point.lng, startAzimuth: model.azimuth, rotation: model.sweep, length: model.length };
}

//een getypte waarde buiten de grenzen van zijn veld telt niet: de reeks blijft dan zoals hij was
function fieldsToRotate(fields, model) {
    const current = rotateToFields(model);
    const value = ({ key, min, max }) => (Number.isFinite(fields[key]) && fields[key] >= min && fields[key] <= max ? fields[key] : current[key]);
    const [lat, lng, azimuth, sweep, length] = ROTATE_FIELDS.map(value);
    return { ...model, ...(rotates.sanitize({ point: { lat, lng }, azimuth, length, sweep }) || {}) };
}

//het pad: alleen de lengte van de doorsnedes is een getal; de punten staan in het tekstvak (slicePathText)
const PATH_FIELDS = [
    { key: 'length', label: 'Profile length (°)', min: azimuths.LIMITS.minLength, max: azimuths.LIMITS.maxLength, step: 1 },
];

function fieldsToPath(fields, model) {
    const [{ min, max }] = PATH_FIELDS;
    return Number.isFinite(fields.length) && fields.length >= min && fields.length <= max ? { ...model, length: fields.length } : model;
}

//Het tekstvak met de padpunten in het paneel (type 'coordinates', def.text): alleen bij het padtype 'path'.
//read geeft de punten als tekst, één 'lon lat' per regel; write zet getypte of uit een bestand gelezen
//tekst terug in de geometrie, of geeft {error} met de regel waar het misgaat (slicetrack.parseText).
export const slicePathText = {
    label: 'Path points (longitude latitude, one point per line)',
    fileLabel: 'load path file…',
    fileTitle: 'Load a text file with one "longitude latitude" per line, such as a path file of tomo_path_slice',
    maxFileBytes: tracks.LIMITS.maxTextLength,
    showIf: (params) => isPathMode(modeOf(params)),
    read: (geometry, params) => {
        const model = activeModel(geometry, params);
        return model ? tracks.toText(model) : '';
    },
    write: (text, geometry, params, options) => {
        const parsed = tracks.parseText(text, options);
        if (parsed.error) return { error: parsed.error };
        const g = sanitizeSliceGeometry(geometry);
        //zonder eerdere plaatsing een lengte die bij het pad past
        const length = g.path?.length ?? clamp(tracks.pathLength({ points: parsed.points }) / 4, 2, 30);
        return { value: { ...g, path: tracks.sanitize({ points: parsed.points, length, flipped: g.path?.flipped }) } };
    },
};

export function sliceFields(params) {
    const mode = modeOf(params);
    if (isPathMode(mode)) return PATH_FIELDS;
    if (isRotateMode(mode)) return ROTATE_FIELDS;
    if (mode === 'azimuth') return azimuthFields('');
    if (isAzimuthMode(mode)) return [...azimuthFields('a'), ...azimuthFields('b'), ...(isCurve(mode) ? pointFields(POINTS.curve) : [])];
    return pointFields(pointsFor(params));
}

//de punten van de actieve modus in de volgorde van POINTS
function activePoints(geometry, params) {
    const model = activeModel(geometry, params);
    if (!model) return [];
    if (params.pathType === 'simple') return [model.p1, model.p2];
    const series = [model.a.p1, model.a.p2, model.b.p1, model.b.p2];
    return params.pathType === 'curve' ? [...series, model.c1, model.c2] : series;
}

//leeg zolang het padtype nog niet geplaatst is
export function sliceToFields(geometry, params) {
    const mode = modeOf(params);
    if (isPathMode(mode)) return { length: activeModel(geometry, params)?.length };
    if (isRotateMode(mode)) return rotateToFields(activeModel(geometry, params));
    if (mode === 'azimuth') return azimuthToFields(activeModel(geometry, params), '');
    if (isAzimuthMode(mode)) {
        const model = activeModel(geometry, params);
        if (!model) return {};
        const controls = isCurve(mode) ? { control1Lat: model.c1.lat, control1Lng: model.c1.lng, control2Lat: model.c2.lat, control2Lng: model.c2.lng } : {};
        return { ...azimuthToFields(model.a, 'a'), ...azimuthToFields(model.b, 'b'), ...controls };
    }
    const fields = {};
    const points = activePoints(geometry, params);
    pointsFor(params).forEach(([prefix], index) => {
        const p = points[index];
        if (!p) return;
        fields[`${prefix}Lat`] = p.lat;
        fields[`${prefix}Lng`] = p.lng;
    });
    return fields;
}

//getypte waarden terug in de geometrie; een doorsnede die te kort of te lang wordt blijft zoals hij was.
//Met "always equal" (linkedLength) krijgt het andere profiel de nieuwe lengte, net als bij slepen
export function fieldsToSlice(fields, geometry, params) {
    const mode = modeOf(params);
    if (isPathMode(mode)) {
        const model = activeModel(geometry, params);
        return model ? withActiveModel(geometry, mode, fieldsToPath(fields, model)) : sanitizeSliceGeometry(geometry);
    }
    if (isRotateMode(mode)) {
        const model = activeModel(geometry, params);
        return model ? withActiveModel(geometry, mode, fieldsToRotate(fields, model)) : sanitizeSliceGeometry(geometry);
    }
    if (mode === 'azimuth') {
        const model = activeModel(geometry, params);
        return model ? withActiveModel(geometry, 'azimuth', fieldsToAzimuth(fields, model, '')) : sanitizeSliceGeometry(geometry);
    }
    if (isAzimuthMode(mode)) return fieldsToAzimuthSeries(fields, geometry, params);
    const current = sliceToFields(geometry, params);
    const value = (key) => (Number.isFinite(fields[key]) ? fields[key] : current[key]);
    const point = ([prefix]) => ({ lat: value(`${prefix}Lat`), lng: value(`${prefix}Lng`) });
    const points = pointsFor(params).map(point);

    const model = activeModel(geometry, params);
    if (!model) return sanitizeSliceGeometry(geometry);
    const profile = (p1, p2, old) => (validProfile({ p1, p2 }) && withinLength({ p1, p2 }) ? tidyProfile({ p1, p2 }) : old);

    //een controlepunt mag overal liggen (zoals bij slepen): alleen binnen de breedtegrenzen trekken
    let next = params.pathType === 'simple'
        ? profile(points[0], points[1], model)
        : { ...model, a: profile(points[0], points[1], model.a), b: profile(points[2], points[3], model.b),
            ...(params.pathType === 'curve' ? { c1: tidyPoint(points[4]), c2: tidyPoint(points[5]) } : {}) };

    if (params.pathType !== 'simple' && params.linkedLength) {
        const changed = ['a', 'b'].find((name) => lengthOf(next[name]) !== lengthOf(model[name]));
        if (changed) next = equalizeLengths(next, changed);
    }

    return withActiveModel(geometry, params.pathType, next);
}


//een reeks in de azimutvorm: per profiel zijn vier velden, bij een curve de controlepunten (die mogen
//overal liggen, zoals bij slepen)
function fieldsToAzimuthSeries(fields, geometry, params) {
    const mode = modeOf(params);
    const model = activeModel(geometry, params);
    if (!model) return sanitizeSliceGeometry(geometry);

    let next = { ...model, a: fieldsToAzimuth(fields, model.a, 'a'), b: fieldsToAzimuth(fields, model.b, 'b') };
    if (isCurve(mode)) {
        const control = (prefix, old) => tidyPoint({
            lat: Number.isFinite(fields[`${prefix}Lat`]) ? fields[`${prefix}Lat`] : old.lat,
            lng: Number.isFinite(fields[`${prefix}Lng`]) ? fields[`${prefix}Lng`] : old.lng,
        });
        next = { ...next, c1: control('control1', model.c1), c2: control('control2', model.c2) };
    }
    if (params.linkedLength) {
        const changed = ['a', 'b'].find((name) => next[name].length !== model[name].length);
        if (changed) next = equalizeLengths(next, changed);
    }
    return withActiveModel(geometry, mode, next);
}


//onder de velden: lengte van de doorsnede(s) en bij een reeks de afstand tussen twee opeenvolgende
export function sliceDerived(geometry, params) {
    const text = (deg) => `${deg.toFixed(1)}° ≈ ${Math.round(deg * KM_PER_DEGREE)} km`;
    const model = activeModel(geometry, params);
    if (!model) return [];

    //de draaireeks: de lengte omgerekend, waar de draaiing eindigt en hoeveel er per doorsnede gedraaid wordt
    if (isRotateMode(modeOf(params))) {
        return [
            { label: 'length', text: text(model.length) },
            { label: 'end azimuth', text: `${rotates.endAzimuth(model).toFixed(1)}°` },
            { label: 'step', text: `${rotates.stepDegrees(model).toFixed(2)}° per profile` },
        ];
    }

    //het pad: hoeveel punten, hoe lang het is en hoe ver de doorsnedes uit elkaar liggen (de '-step' van tomo_path_slice)
    if (isPathMode(modeOf(params))) {
        return [
            { label: 'points', text: String(model.points.length) },
            { label: 'path', text: text(tracks.pathLength(model)) },
            { label: 'spacing', text: text(tracks.stepDegrees(model)) },
        ];
    }

    //bij punt + azimut + lengte staat de lengte al in een veld: hier de omrekening en waar de lijn uitkomt
    if (modeOf(params) === 'azimuth') {
        return [
            { label: 'length', text: text(model.length) },
            { label: 'end', text: general.formatLatLng(azimuths.endPoint(model)) },
        ];
    }

    if (params.pathType === 'simple') return [{ label: 'length', text: text(lines.describe(model).length) }];

    return [
        { label: 'length A', text: text(lines.anchorOf(model.a).length) },
        { label: 'length B', text: text(lines.anchorOf(model.b).length) },
        { label: 'spacing', text: text(lines.stepDegrees(model)) },
    ];
}
