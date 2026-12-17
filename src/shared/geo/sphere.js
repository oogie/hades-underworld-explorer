// Bolmeetkunde en het gekantelde coordinatenstelsel dat P gebruikt.
//
// Conventie, uit de P-documentatie (plot/P/info/g-info/gp):
//   Het middelpunt (lng0, lat0) wordt de oorsprong van een nieuw stelsel. De
//   grootcirkel door dat punt met azimut 'az' wordt de nieuwe evenaar, waarbij de
//   richting 'az' het nieuwe Oosten is. 'gp 0 0 90' is het conventionele stelsel.
//
// Beide gereedschappen (layers en slices) rekenen in dit stelsel. Bij een layer is de
// evenaar de middellijn van het gebied en meet y de afstand er loodrecht op; bij
// een slice is de evenaar de doorsnede zelf en meet x de booglengte erlangs.
//
// Dit bestand bevat alleen meetkunde: geen kaart, geen model, geen P-vlaggen.

const D = Math.PI / 180;
const R = 180 / Math.PI;

export const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

export const cross = (u, v) => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
];

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const norm = (u) => Math.sqrt(dot(u, u));

/** lon/lat in graden -> eenheidsvector. x wijst naar (0,0), z naar de noordpool. */
export function unit(lng, lat) {
    const a = lng * D;
    const b = lat * D;
    return [Math.cos(b) * Math.cos(a), Math.cos(b) * Math.sin(a), Math.sin(b)];
}

/** eenheidsvector -> lon/lat in graden. Het omgekeerde van unit(). */
export function toLngLat(v) {
    return {
        lng: Math.atan2(v[1], v[0]) * R,
        lat: Math.asin(clamp(v[2], -1, 1)) * R,
    };
}

/**
 * Sferische lineaire interpolatie: het punt op fractie t over de grootcirkel van
 * eenheidsvector u naar v. De bouwsteen voor gladde curves op de bol -- anders dan
 * interpoleren in een hoek-coordinaat kent slerp geen naad die op +-180 rondloopt.
 */
export function slerp(u, v, t) {
    const o = Math.acos(clamp(dot(u, v), -1, 1));
    // (bijna) samenvallend: lineair volstaat en voorkomt delen door ~0
    if (o < 1e-9) return u.map((c, i) => c + (v[i] - c) * t);
    const s = Math.sin(o);
    const a = Math.sin((1 - t) * o) / s;
    const b = Math.sin(t * o) / s;
    return [a * u[0] + b * v[0], a * u[1] + b * v[1], a * u[2] + b * v[2]];
}


// ---------------------------------------------------------------------------
// Het gekantelde stelsel
// ---------------------------------------------------------------------------

/**
 * Bouwt het stelsel waarvan de nieuwe evenaar de grootcirkel door (lng0, lat0)
 * met azimut 'az' is. Dit is de vorm die P verwacht (-gp xaz yaz az).
 */
export function frameFromAzimuth(lng0, lat0, az) {
    const A = az * D;
    const a = lng0 * D;
    const b = lat0 * D;

    // lokale oost- en noordrichting in het middelpunt
    const east = [-Math.sin(a), Math.cos(a), 0];
    const north = [-Math.sin(b) * Math.cos(a), -Math.sin(b) * Math.sin(a), Math.cos(b)];

    const ex = unit(lng0, lat0);                                     // nieuwe oorsprong
    const ey = [0, 1, 2].map((i) => Math.sin(A) * east[i] + Math.cos(A) * north[i]); // nieuw Oost
    const ez = cross(ex, ey);                                        // nieuwe noordpool

    return {ex, ey, ez, lng0, lat0, az, rotation: 90 - az};
}

/**
 * Zelfde stelsel, maar uitgedrukt in de schermrotatie die de layer-UI aanhoudt:
 * 0 = de horizontale as van het vak wijst pal oost, oplopend draait tegen de klok in.
 */
export function makeFrame(lng0, lat0, rotation) {
    return frameFromAzimuth(lng0, lat0, 90 - rotation);
}

/** echte lon/lat -> gekanteld stelsel. x loopt langs de nieuwe evenaar, y staat er loodrecht op. */
export function toRotated(frame, lng, lat) {
    const p = unit(lng, lat);
    return {
        x: Math.atan2(dot(p, frame.ey), dot(p, frame.ex)) * R,
        y: Math.asin(clamp(dot(p, frame.ez), -1, 1)) * R,
    };
}

/** gekanteld stelsel -> echte lon/lat */
export function fromRotated(frame, x, y) {
    const X = x * D;
    const Y = y * D;
    const p = [0, 1, 2].map((i) =>
        Math.cos(Y) * Math.cos(X) * frame.ex[i] +
        Math.cos(Y) * Math.sin(X) * frame.ey[i] +
        Math.sin(Y) * frame.ez[i]
    );
    return {
        lng: Math.atan2(p[1], p[0]) * R,
        lat: Math.asin(clamp(p[2], -1, 1)) * R,
    };
}

/**
 * Het punt op 'deg' graden booglengte langs de evenaar van het stelsel, gerekend
 * vanaf de oorsprong in de richting van de azimut. Negatief loopt de andere kant op.
 * Hiermee is de grootcirkel zelf te belopen zonder aparte formule.
 */
export function alongEquator(frame, deg) {
    return fromRotated(frame, deg, 0);
}


// ---------------------------------------------------------------------------
// Hoeken en afstanden
// ---------------------------------------------------------------------------

/** Begin-azimut van de grootcirkel van punt 1 naar punt 2, in graden vanaf noord. */
export function bearing(lng1, lat1, lng2, lat2) {
    const p1 = lat1 * D;
    const p2 = lat2 * D;
    const dl = (lng2 - lng1) * D;
    const y = Math.sin(dl) * Math.cos(p2);
    const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return Math.atan2(y, x) * R;
}

/**
 * Hoekafstand tussen twee punten in graden (0..180).
 * Via atan2 in plaats van acos: dat blijft nauwkeurig voor punten die dicht bij
 * elkaar liggen, en daar zit een slice-eindpunt tijdens het slepen geregeld.
 */
export function angularDistance(lng1, lat1, lng2, lat2) {
    const u = unit(lng1, lat1);
    const v = unit(lng2, lat2);
    return Math.atan2(norm(cross(u, v)), dot(u, v)) * R;
}

/** Normaliseert een hoek naar (-180, 180]. */
export function normalizeAngle(deg) {
    let a = deg % 360;
    if (a > 180) a -= 360;
    if (a <= -180) a += 360;
    return a;
}

/** Rondt een hoek af op stappen van 'step' graden (genormaliseerd). */
export function snapAngle(deg, step = 15) {
    return normalizeAngle(Math.round(deg / step) * step);
}

/** De rasterstap (graden) waarop grepen afronden bij een zoomniveau (Leaflet, tiles van 256 px): de kleinste
 *  stap die op het scherm minstens zijn minPx is. 20 px geeft zoom 2 → 10°, 3 → 5°, 4 → 2°, 5 → 1°; de fijne
 *  stappen vragen 40 px en komen zo een zoomniveau later: 7 → 0.5°, 8+ → 0.25°. */
export const SNAP_STEPS = [[10, 20], [5, 20], [2, 20], [1, 20], [0.5, 40], [0.25, 40]];
export function snapStep(zoom) {
    const pxPerDegree = 256 * Math.pow(2, zoom) / 360;
    const fitting = SNAP_STEPS.filter(([step, minPx]) => step * pxPerDegree >= minPx);
    return fitting.length ? fitting[fitting.length - 1][0] : SNAP_STEPS[0][0];
}

/**
 * Schuift een lengtegraad met hele omwentelingen zodat hij zo dicht mogelijk bij
 * 'ref' ligt. Nodig om grepen en omtrek aan dezelfde kant van de datumgrens te
 * houden.
 */
export function nearestLng(lng, ref) {
    return lng - 360 * Math.round((lng - ref) / 360);
}
