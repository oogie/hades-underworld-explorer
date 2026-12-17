// Het venster van een layer-plot als één object {lat, lng, a, b, rotation}: middelpunt, halve
// afmetingen in graden en de draaiing. Kaartgereedschap en coördinaatvelden schrijven hetzelfde
// object; hier staan de grenzen, de globale presets en de vertaling naar het jobcontract.

import { makeFrame, normalizeAngle, clamp } from './sphere.js';
import { LIMITS, corners } from './layerbounds.js';


//er is geen vaste beginplek: het eerste venster komt van "new bounds" (windowWithin) zodra de
//kaart er is. Dit is alleen de terugval voor een veld dat geen getal is.
const FALLBACK = { lat: 45, lng: 10, a: 20, b: 10, rotation: 0 };

//alles op twee decimalen: zo staat het in de velden en zo gaat het naar de backend, dus kaart, velden
//en plot zeggen hetzelfde
const round2 = (value) => Math.round(value * 100) / 100;

//getypte, gesleepte of geladen waarden binnen de grenzen trekken en op twee decimalen afronden; wat geen
//getal is valt terug op FALLBACK
export function sanitizeWindow(input) {
    const num = (key) => round2(Number.isFinite(input?.[key]) ? input[key] : FALLBACK[key]);
    const a = clamp(Math.abs(num('a')), LIMITS.minHalf, LIMITS.maxHalfWidth);

    return {
        lat: clamp(num('lat'), -LIMITS.maxLat, LIMITS.maxLat),
        lng: round2(normalizeAngle(num('lng'))),
        a: a >= LIMITS.snapFull ? LIMITS.maxHalfWidth : a,
        b: clamp(Math.abs(num('b')), LIMITS.minHalf, LIMITS.maxHalfHeight),
        rotation: round2(normalizeAngle(num('rotation'))),
    };
}

//een nieuw venster midden in het kaartbeeld: een kwart van wat er te zien is
export function windowWithin(view) {
    return sanitizeWindow({
        lat: view.lat,
        lng: view.lng,
        a: view.lngSpan / 4,
        b: view.latSpan / 4,
        rotation: 0,
    });
}

//hoekpunten in de volgorde van het plaatje: linksonder, rechtsonder, rechtsboven, linksboven
export function windowCorners(window) {
    const frame = makeFrame(window.lng, window.lat, window.rotation);
    return corners(frame, window.a, window.b).map((p) => ({ lat: p.lat, lng: normalizeAngle(p.lng) }));
}


//vaste projectiemiddelpunten voor globale layers; 'free' leest middelpunt en draaiing uit het venster.
//Precies op de pool (±90) tekent P een leeg plaatje (azimut ongedefinieerd), op 89.9 niet.
export const GLOBAL_VIEWS = [
    { value: 'atlantic', label: 'Atlantic', lng: 0, lat: 0, rotation: 0 },
    { value: 'pacific', label: 'Pacific', lng: 180, lat: 0, rotation: 0 },
    { value: 'northpole', label: 'North pole', lng: 0, lat: 89.9, rotation: 0 },
    { value: 'southpole', label: 'South pole', lng: 0, lat: -89.9, rotation: 0 },
    { value: 'free', label: 'free: set centre and rotation' },
];

//de projectie van een globale layer-plot (plot.mapProjection in het jobcontract; P: -mappr ca, ha, wIII).
//Hammer en Winkel-Tripel tekent P alleen voor de hele bol, een venster blijft dus equirectangulair.
export const GLOBAL_PROJECTIONS = [
    { value: 'equirectangular', label: 'equirectangular' },
    { value: 'hammer', label: 'Hammer' },
    { value: 'winkel3', label: 'Winkel Tripel' },
];

//de projectie die bij deze params in de job hoort: alleen globaal en alleen een bekende keuze, anders
//equirectangulair (een instellingenbestand of een oude creatie kan iets anders bevatten)
export function plotProjection({ mode, globalProjection }) {
    if (mode !== 'global') return 'equirectangular';
    return GLOBAL_PROJECTIONS.some((p) => p.value === globalProjection) ? globalProjection : 'equirectangular';
}

export function globalCentre(globalView, window) {
    const preset = GLOBAL_VIEWS.find((view) => view.value === globalView && view.lng !== undefined);
    if (preset) return { lng: preset.lng, lat: preset.lat, rotation: preset.rotation };

    const free = sanitizeWindow(window);
    return { lng: free.lng, lat: free.lat, rotation: free.rotation };
}

//het `layer`-blok van het jobcontract (zonder depth en interpolation): P wil een middelpunt met
//azimut en een venster in het gekantelde stelsel; globaal is dat de hele bol
export function toLayerFields({ mode, globalView }, window) {
    const round = round2;

    if (mode === 'global') {
        const centre = globalCentre(globalView, window);
        return {
            xazp: round(centre.lng), yazp: round(centre.lat), azp: round(90 - centre.rotation),
            x1: -180, y1: -90, x2: 180, y2: 90,
        };
    }

    const w = sanitizeWindow(window);
    return {
        xazp: round(w.lng), yazp: round(w.lat), azp: round(90 - w.rotation),
        x1: round(-w.a), y1: round(-w.b), x2: round(w.a), y2: round(w.b),
    };
}


//de velden in het parameterpaneel: hele breedte en hoogte in plaats van halve afmetingen; leeg
//zolang er nog geen venster is
export function windowToFields(window) {
    if (!window) return {};
    const w = sanitizeWindow(window);
    return { lat: w.lat, lng: w.lng, width: 2 * w.a, height: 2 * w.b, rotation: w.rotation };
}

export function fieldsToWindow(fields, current) {
    const w = sanitizeWindow(current);
    return sanitizeWindow({
        lat: fields.lat ?? w.lat,
        lng: fields.lng ?? w.lng,
        a: fields.width !== undefined ? fields.width / 2 : w.a,
        b: fields.height !== undefined ? fields.height / 2 : w.b,
        rotation: fields.rotation ?? w.rotation,
    });
}
