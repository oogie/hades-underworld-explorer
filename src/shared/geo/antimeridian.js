// Bolmeetkunde tekenen op een platte kaart die de wereld niet herhaalt: lijnen
// doorlopend houden over de datumgrens, en ze daarna in stukken knippen die elk
// binnen -180..180 vallen.

import {nearestLng} from './sphere.js';


/**
 * Houdt de lengtegraad continu doorlopen in plaats van terugspringen bij +/-180.
 * Zonder dit trekt Leaflet een streep dwars over de wereldkaart zodra de lijn
 * de datumgrens raakt.
 */
export function unwrap(pts) {
    let off = 0;
    return pts.map((p, i) => {
        if (i > 0) {
            // vergelijk de ruwe sprong tussen twee opeenvolgende punten: de reeds
            // opgebouwde offset zit in beide en mag hier niet meetellen
            const d = p.lng - pts[i - 1].lng;
            if (d > 180) off -= 360;
            if (d < -180) off += 360;
        }
        return {lat: p.lat, lng: p.lng + off};
    });
}

/**
 * Maakt een reeks punten doorlopend en schuift hem als geheel naar de 'kopie' van
 * de wereld waarin refLng ligt. Zo vallen lijn en grepen altijd samen, ook als de
 * vorm over de datumgrens hangt.
 */
export function continuousNear(pts, refLng) {
    if (pts.length === 0) return pts;

    const line = unwrap(pts);
    const shift = nearestLng(line[0].lng, refLng) - line[0].lng;
    return shift === 0 ? line : line.map((p) => ({lat: p.lat, lng: p.lng + shift}));
}


/** In welke 'kopie' van de wereld een lengtegraad valt: 0 is lon0-180..lon0+180 (lon0: de middenmeridiaan van de kaart). */
function worldIndex(lng, lon0 = 0) {
    return Math.floor((lng - lon0 + 180) / 360);
}

/**
 * Knipt een open lijn, waarvan de lengtegraden buiten -180..180 mogen lopen, in
 * stukken die elk binnen een enkele wereld vallen. Nodig zodra de kaart de wereld
 * niet herhaalt: een lijn die over de datumlijn valt moet in tweeen getekend
 * worden, anders trekt Leaflet een streep dwars over de kaart terug. Met lon0 ligt de
 * kaartrand op lon0 +/- 180 (Mollweide en Robinson met een andere middenmeridiaan).
 */
export function splitLineAtAntimeridian(line, lon0 = 0) {
    if (line.length < 2) return [];

    const pieces = [];
    let k = worldIndex(line[0].lng, lon0);
    let current = [line[0]];

    for (let i = 0; i + 1 < line.length; i++) {
        const p = line[i];
        const q = line[i + 1];
        const kq = worldIndex(q.lng, lon0);

        if (kq !== k) {
            // grens tussen wereld k en de volgende, in doorlopende coordinaten
            const b = kq > k ? lon0 + 180 + 360 * k : lon0 - 180 + 360 * k;
            const t = (b - p.lng) / (q.lng - p.lng);
            const cut = {lat: p.lat + t * (q.lat - p.lat), lng: b};

            current.push(cut);
            pieces.push({k, pts: current});

            k = kq;
            current = [cut];
        }
        current.push(q);
    }
    pieces.push({k, pts: current});

    // elk stuk naar wereld 0 halen
    return pieces
        .filter((piece) => piece.pts.length >= 2)
        .map((piece) => piece.pts.map((p) => ({lat: p.lat, lng: p.lng - 360 * piece.k})));
}


/**
 * Verdeelt een gesloten polygoon, waarvan de lengtegraden buiten -180..180 mogen
 * lopen, over de werelden die hij beslaat -- allemaal teruggebracht naar -180..180.
 *
 * Anders dan een lijn knippen is dit een polygoonclip: elk stuk wordt langs de
 * knipmeridiaan gesloten, zodat de vulling aan de goede kant belandt.
 * Een pad knippen doet dat niet; dat laat elk stuk zichzelf sluiten, en zodra de
 * omtrek de datumlijn meer dan eens kruist vult dat de verkeerde helft van de kaart.
 *
 * De polygoon moet al echt gesloten zijn. Omsluit het gebied een pool, dan hoort de
 * poolkap er dus al in te zitten voordat er geknipt wordt. Zie 'fillPieces'. Met lon0
 * ligt de knipmeridiaan op lon0 +/- 180.
 */
export function clipRingToWorlds(ring, lon0 = 0) {
    if (ring.length < 3) return [];

    const lngs = ring.map((p) => p.lng);
    const from = worldIndex(Math.min(...lngs), lon0);
    const to = worldIndex(Math.max(...lngs), lon0);

    const pieces = [];
    for (let k = from; k <= to; k++) {
        const piece = clipToStrip(ring, lon0 - 180 + 360 * k, lon0 + 180 + 360 * k);
        if (piece.length >= 3) {
            pieces.push(piece.map((p) => ({lat: p.lat, lng: p.lng - 360 * k})));
        }
    }
    return pieces;
}

/**
 * Na het knippen en na de poolkap lopen zijden van een stuk langs een meridiaan, als
 * een enkel segment van de ene breedte naar de andere: de knipmeridiaan, de sluitnaad
 * van de kap, en bij een andere middenmeridiaan ook +/-180 midden op de kaart. Op
 * Mercator is dat een rechte lijn en vallen de naden van aangrenzende stukken precies
 * op elkaar. In Mollweide en Robinson is een meridiaan een boog, en Leaflet trekt een
 * koorde: dan blijft het vlak achter bij de kaartrand, en twee stukken met een
 * verschillend lange koorde over dezelfde meridiaan laten een wig open. Dit zet om de
 * 'step' graden breedte een punt op elk segment dat langs een meridiaan loopt, zodat
 * alle zijden de boog volgen.
 */
export function densifyMeridians(pts, step = 2) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        out.push(p);
        const q = pts[i + 1];
        if (!q || Math.abs(p.lng - q.lng) > 1e-9) continue;
        const n = Math.floor(Math.abs(q.lat - p.lat) / step);
        for (let k = 1; k <= n; k++) {
            const lat = p.lat + Math.sign(q.lat - p.lat) * k * step;
            if (Math.abs(lat - q.lat) > 1e-9) out.push({lat, lng: p.lng});
        }
    }
    return out;
}

/**
 * Sutherland-Hodgman tegen een strook lengtegraden. Een strook is convex, dus de
 * eenvoudige vorm van het algoritme volstaat: twee keer achter elkaar tegen een
 * halfvlak, waarbij elke doorsnijding met de rand als nieuw hoekpunt terugkomt.
 */
function clipToStrip(ring, lo, hi) {
    const half = (pts, inside, edge) => {
        const out = [];
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            const q = pts[(i + 1) % pts.length];
            const keep = inside(p);

            if (keep) out.push(p);
            if (keep !== inside(q)) {
                const t = (edge - p.lng) / (q.lng - p.lng);
                out.push({lat: p.lat + t * (q.lat - p.lat), lng: edge});
            }
        }
        return out;
    };

    const west = half(ring, (p) => p.lng >= lo, lo);
    return west.length === 0 ? [] : half(west, (p) => p.lng <= hi, hi);
}

/**
 * Op een poolkaart (azimutaal equidistant) is een meridiaan een rechte lijn, maar de
 * andere pool is de buitencirkel. De sluitnaad van een poolkap en de randen van de hele
 * kaart lopen als een enkel segment langs die pool (lat +/-90, een reeks lengtes), en
 * Leaflet zou er een koorde van trekken: op de nabije pool een punt (onschadelijk),
 * op de verre pool een streep dwars door de schijf in plaats van de rand. Dit zet om
 * de 'step' graden lengte een punt op elk segment dat langs een pool loopt.
 */
export function densifyPoleEdges(pts, step = 2) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        out.push(p);
        const q = pts[i + 1];
        if (!q || Math.abs(p.lat) !== 90 || q.lat !== p.lat) continue;
        const n = Math.floor(Math.abs(q.lng - p.lng) / step);
        for (let k = 1; k <= n; k++) {
            const lng = p.lng + Math.sign(q.lng - p.lng) * k * step;
            if (Math.abs(lng - q.lng) > 1e-9) out.push({lat: p.lat, lng});
        }
    }
    return out;
}
