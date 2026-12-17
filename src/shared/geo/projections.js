// Mollweide, Robinson, Hammer, Winkel-Tripel en de poolkaarten voor de werkbladkaart
// (workbench/map_projections.js): heen en terug, in meters op een bol met de straal van Web Mercator,
// zodat een zoomniveau van Leaflet dezelfde schaal houdt als de OSM-tiles. Mollweide volgens Snyder
// (1987) p. 251; Robinson via de tabel van Robinson (1974), lineair geïnterpoleerd (proj4 legt een spline
// door dezelfde tabel; op de kaart is dat verschil onzichtbaar). Hammer volgens Snyder (1993) p. 130-131
// (Lambert azimutaal oppervlaktegetrouw met gehalveerde lengte, x verdubbeld); Winkel-Tripel is het
// gemiddelde van Aitoff en de equidistante cilinderprojectie met standaardparallel acos(2/π) (Snyder
// 1993 p. 231-232), terug met Newton. Hammer en Winkel-Tripel zijn de projecties die P voor een globale
// layer-plot kent (-mappr ha en wIII). De poolkaarten zijn azimutaal equidistant: de pool in het midden,
// de straal evenredig met de afstand tot de pool, de andere pool als buitenrand (Snyder p. 195).
//
// Elke projectie: forward(lat, lng) geeft [x, y] voor elke invoer, ook buiten ±180 (de tools houden lijnen
// doorlopend over de datumgrens). inverse(x, y) geeft [lat, lng] voor elk punt, ook buiten de wereldrand:
// dan ligt lng buiten ±180 of is de breedte geklemd. contains(x, y) zegt of een punt binnen de wereld ligt
// (de rand zelf hoort erbij, ook na afronding), hasLng(x, y) of inverse er een bepaalde lengte geeft, en
// outline(step) geeft de wereldrand als [lat, lng]-punten. centred() zet de middenmeridiaan ergens anders
// dan op 0°; bij een poolkaart (pole gezet) is er geen kaartrand op een meridiaan.

export const R = 6378137;

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

//de keuzes in het paneel (params/common.js); mercator is de ingebouwde CRS van Leaflet
export const MAP_PROJECTIONS = [
    { value: 'mercator', label: 'Mercator' },
    { value: 'robinson', label: 'Robinson' },
    { value: 'mollweide', label: 'Mollweide' },
    { value: 'hammer', label: 'Hammer' },
    { value: 'winkel3', label: 'Winkel Tripel' },
    { value: 'polar', label: 'Polar' },
];

//de pool in het midden van de poolkaart (het kind "Pole" in het paneel)
export const MAP_POLES = [
    { value: 90, label: 'north pole' },
    { value: -90, label: 'south pole' },
];

//de paneelkeuze (met de pool) → de sleutel in PROJECTIONS; mercator en onbekende keuzes blijven zoals ze zijn
export function projectionKey(projection, pole = 90) {
    if (projection !== 'polar') return projection;
    return Number(pole) < 0 ? 'polar_south' : 'polar_north';
}

//de middenmeridiaan van de wereldkaarten (dezelfde keuzes als paleolatitude.org)
export const MAP_CENTRES = [
    { value: 0, label: '0E (Africa/Europe)' },
    { value: 90, label: '90E (Asia)' },
    { value: 180, label: '180E (Pacific)' },
    { value: 270, label: '270E (Americas)' },
];

const MOLL_X = 2 * Math.SQRT2 / Math.PI;   //x = MOLL_X · R · λ · cos θ
const MOLL_Y = Math.SQRT2;                   //y = MOLL_Y · R · sin θ

export const mollweide = pseudocylindrical({
    key: 'mollweide',
    bounds: [MOLL_X * Math.PI * R, MOLL_Y * R],

    forward(lat, lng) {
        const theta = mollTheta(clampLat(lat) * RAD);
        return [MOLL_X * R * (lng * RAD) * Math.cos(theta), MOLL_Y * R * Math.sin(theta)];
    },

    inverse(x, y) {
        const s = clamp(y / (MOLL_Y * R), -1, 1);
        const theta = Math.asin(s);
        const lat = Math.asin(clamp((2 * theta + Math.sin(2 * theta)) / Math.PI, -1, 1)) * DEG;
        const cos = Math.cos(theta);
        //op de polen is de lengte onbepaald: x ≈ 0 is de pool zelf, daarbuiten ligt het punt buiten de wereld
        const lng = cos < 1e-12 ? (Math.abs(x) < 1e-6 ? 0 : Math.sign(x) * 360) : clamp(x / (MOLL_X * R * cos) * DEG, -360, 360);
        return [lat, lng];
    },
});

//2θ + sin 2θ = π sin φ, met Newton op θ' = 2θ; op de polen staat de afgeleide op nul, daar is θ bekend
function mollTheta(phi) {
    if (Math.abs(phi) >= Math.PI / 2 - 1e-12) return Math.sign(phi) * Math.PI / 2;
    const target = Math.PI * Math.sin(phi);
    let t = phi;
    for (let i = 0; i < 20; i++) {
        const d = (t + Math.sin(t) - target) / (1 + Math.cos(t));
        t -= d;
        if (Math.abs(d) < 1e-12) break;
    }
    return t / 2;
}

//Robinson: per 5° breedte de relatieve lengte van de parallel (PLEN) en de afstand tot de evenaar (PDFC)
const ROBIN_STEP = 5;
const ROBIN_PLEN = [1.0000, 0.9986, 0.9954, 0.9900, 0.9822, 0.9730, 0.9600, 0.9427, 0.9216, 0.8962,
    0.8679, 0.8350, 0.7986, 0.7597, 0.7186, 0.6732, 0.6213, 0.5722, 0.5322];
const ROBIN_PDFC = [0.0000, 0.0620, 0.1240, 0.1860, 0.2480, 0.3100, 0.3720, 0.4340, 0.4958, 0.5571,
    0.6176, 0.6769, 0.7346, 0.7903, 0.8435, 0.8936, 0.9394, 0.9761, 1.0000];
const ROBIN_X = 0.8487;   //x = ROBIN_X · R · PLEN · λ
const ROBIN_Y = 1.3523;   //y = ROBIN_Y · R · PDFC

export const robinson = pseudocylindrical({
    key: 'robinson',
    bounds: [ROBIN_X * Math.PI * R, ROBIN_Y * R],

    forward(lat, lng) {
        const a = Math.abs(clampLat(lat));
        return [ROBIN_X * R * lerpTable(ROBIN_PLEN, a) * (lng * RAD), Math.sign(lat) * ROBIN_Y * R * lerpTable(ROBIN_PDFC, a)];
    },

    inverse(x, y) {
        const pdfc = clamp(Math.abs(y) / (ROBIN_Y * R), 0, 1);
        const a = invertTable(ROBIN_PDFC, pdfc);
        const lng = clamp(x / (ROBIN_X * R * lerpTable(ROBIN_PLEN, a)) * DEG, -360, 360);
        return [Math.sign(y) * a, lng];
    },
});

//tabelwaarde op breedte a (graden, 0..90), lineair tussen de stappen
function lerpTable(table, a) {
    const i = Math.min(Math.floor(a / ROBIN_STEP), table.length - 2);
    const f = a / ROBIN_STEP - i;
    return table[i] + (table[i + 1] - table[i]) * f;
}

//de breedte waarbij een stijgende tabel de waarde v bereikt
function invertTable(table, v) {
    let i = 0;
    while (i < table.length - 2 && table[i + 1] < v) i++;
    return (i + (v - table[i]) / (table[i + 1] - table[i])) * ROBIN_STEP;
}

//de wereld van Mollweide en Robinson: tussen de polen (|y| ≤ ymax) en tussen de meridianen ±180, de
//rand zelf meegerekend
function pseudocylindrical(projection) {
    const [xmax, ymax] = projection.bounds;
    return {
        ...projection,
        contains: (x, y) => Math.abs(y) <= ymax && Math.abs(x) <= xmax + 1e-6 && Math.abs(projection.inverse(x, y)[1]) <= 180 + 1e-9,
        hasLng: (x, y) => Math.abs(y) <= ymax,
        outline: meridianOutline,
    };
}

//de wereldrand van een kaart tussen de meridianen ±180: van de zuidpool omhoog langs -180 en langs 180
//weer omlaag (een pool is een punt of een rechte lijn, daar hoeven geen tussenpunten)
function meridianOutline(step) {
    const out = [];
    for (let lat = -90; lat < 90; lat += step) out.push([lat, -180]);
    out.push([90, -180]);
    for (let lat = 90; lat > -90; lat -= step) out.push([lat, 180]);
    out.push([-90, 180]);
    return out;
}

//Hammer: x = 2√2 R cos φ sin(λ/2) / D, y = √2 R sin φ / D, met D = √(1 + cos φ cos(λ/2)). De wereld is
//dezelfde ellips als die van Mollweide, de parallellen zijn bogen. De formules lopen door tot λ = ±360
//(de ellips met halve assen 4R en 2R), zodat inverse net buiten de wereldrand vloeiend doorloopt; nog
//verder naar buiten is er geen punt meer en geeft inverse lng ±360.
const HAMMER_X = 2 * Math.SQRT2;
const HAMMER_Y = Math.SQRT2;

export const hammer = {
    key: 'hammer',
    bounds: [HAMMER_X * R, HAMMER_Y * R],

    forward(lat, lng) {
        const phi = clampLat(lat) * RAD;
        const half = clamp(lng, -360, 360) * RAD / 2;
        const d = Math.sqrt(Math.max(1 + Math.cos(phi) * Math.cos(half), 1e-24));
        return [HAMMER_X * R * Math.cos(phi) * Math.sin(half) / d, HAMMER_Y * R * Math.sin(phi) / d];
    },

    inverse(x, y) {
        const X = x / R, Y = y / R;
        const z2 = Math.max(1 - X * X / 16 - Y * Y / 4, 0);
        const z = Math.sqrt(z2);
        const lat = Math.asin(clamp(z * Y, -1, 1)) * DEG;
        //buiten de grote ellips (z = 0): lng ±360 aan de kant van x
        const lng = z2 === 0 ? (X < 0 ? -360 : 360) : 2 * Math.atan2(z * X, 2 * (2 * z2 - 1)) * DEG;
        return [lat, lng];
    },

    contains: (x, y) => (x / (HAMMER_X * R)) ** 2 + (y / (HAMMER_Y * R)) ** 2 <= 1 + 1e-9,
    hasLng: (x, y) => (x / R) ** 2 / 16 + (y / R) ** 2 / 4 < 1,
    outline: meridianOutline,
};

//Winkel-Tripel: x = R/2 · (λ cos φ1 + 2 cos φ sin(λ/2) / sinc α), y = R/2 · (φ + sin φ / sinc α), met
//α = acos(cos φ cos(λ/2)) en cos φ1 = 2/π. De polen zijn rechte lijnen (|x| ≤ R op y = ±πR/2), de
//parallellen en de meridianen bogen.
const WINKEL_COS1 = 2 / Math.PI;
const WINKEL_YMAX = Math.PI / 2;

//op de eenheidsbol, in radialen; ook net buiten het domein gedefinieerd (voor de afgeleiden van Newton)
function winkelRaw(phi, lam) {
    const cosPhi = Math.cos(phi);
    const alpha = Math.acos(clamp(cosPhi * Math.cos(lam / 2), -1, 1));
    const sinc = alpha < 1e-9 ? 1 : Math.sin(alpha) / alpha;
    return [(lam * WINKEL_COS1 + 2 * cosPhi * Math.sin(lam / 2) / sinc) / 2, (phi + Math.sin(phi) / sinc) / 2];
}

//Er is geen gesloten inverse: Newton in twee veranderlijken met numerieke afgeleiden, de stap begrensd
//en φ en λ geklemd op het domein van de formules (|λ| < 360). Binnen de wereld is dat op 1e-12 rad
//nauwkeurig in een handvol stappen. Geeft ook terug hoe ver het gevonden punt van (X, Y) af ligt:
//buiten de wereld kan er geen punt zijn, en dan zegt die afstand dat.
const WINKEL_LAM_MAX = 2 * Math.PI - 1e-3;
const WINKEL_H = 1e-6;

function winkelSolve(X, Y) {
    const phiMax = Math.PI / 2;
    let phi = clamp(Y, -phiMax, phiMax);
    let lam = clamp(X / (1 + Math.PI / 2) * Math.PI, -Math.PI, Math.PI);
    let miss = Infinity;
    for (let i = 0; i < 40; i++) {
        const [fx, fy] = winkelRaw(phi, lam);
        const ex = fx - X, ey = fy - Y;
        miss = Math.hypot(ex, ey);
        if (miss < 1e-13) break;
        const [xp, yp] = winkelRaw(phi + WINKEL_H, lam), [xm, ym] = winkelRaw(phi - WINKEL_H, lam);
        const [xl, yl] = winkelRaw(phi, lam + WINKEL_H), [xk, yk] = winkelRaw(phi, lam - WINKEL_H);
        const a = (xp - xm) / (2 * WINKEL_H), b = (xl - xk) / (2 * WINKEL_H);   //∂x/∂φ, ∂x/∂λ
        const c = (yp - ym) / (2 * WINKEL_H), d = (yl - yk) / (2 * WINKEL_H);   //∂y/∂φ, ∂y/∂λ
        const det = a * d - b * c;
        if (Math.abs(det) < 1e-12) break;
        let dPhi = (ex * d - ey * b) / det, dLam = (ey * a - ex * c) / det;
        const size = Math.max(Math.abs(dPhi) / 0.5, Math.abs(dLam) / 1, 1);
        dPhi /= size; dLam /= size;
        const nextPhi = clamp(phi - dPhi, -phiMax, phiMax), nextLam = clamp(lam - dLam, -WINKEL_LAM_MAX, WINKEL_LAM_MAX);
        if (Math.abs(nextPhi - phi) < 1e-14 && Math.abs(nextLam - lam) < 1e-14) break;
        phi = nextPhi; lam = nextLam;
    }
    return { phi, lam, miss };
}

//inverse en contains vragen kort na elkaar hetzelfde punt (het tile-plan): de laatste oplossing onthouden
let winkelLast = null;
function winkelAt(x, y) {
    if (!winkelLast || winkelLast.x !== x || winkelLast.y !== y) winkelLast = { x, y, ...winkelSolve(x / R, y / R) };
    return winkelLast;
}

export const winkel3 = {
    key: 'winkel3',
    bounds: [(1 + Math.PI / 2) * R, WINKEL_YMAX * R],

    forward(lat, lng) {
        const [x, y] = winkelRaw(clampLat(lat) * RAD, clamp(lng, -360, 360) * RAD);
        return [x * R, y * R];
    },

    inverse(x, y) {
        //op en voorbij de poollijn: de pool, met de lengte van de poollijn (x = R λ/π)
        if (Math.abs(y) >= WINKEL_YMAX * R) return [Math.sign(y) * 90, clamp(x / R * 180, -360, 360)];
        const { phi, lam } = winkelAt(x, y);
        return [phi * DEG, lam * DEG];
    },

    contains(x, y) {
        if (Math.abs(y) > WINKEL_YMAX * R + 1e-6) return false;
        if (Math.abs(y) >= WINKEL_YMAX * R) return Math.abs(x) <= R + 1e-6;
        const { lam, miss } = winkelAt(x, y);
        return Math.abs(lam) <= Math.PI + 1e-9 && miss < 1e-9;
    },
    hasLng: (x, y) => Math.abs(y) <= WINKEL_YMAX * R,
    outline: meridianOutline,
};

//Azimutaal equidistant op een pool (90 of -90): r = R · (hoekafstand tot de pool), de lengte als hoek
//rond het midden. Noord: 0° onderaan en oost tegen de klok in (de bol van boven gezien); zuid: 0°
//bovenaan en oost met de klok mee (van onderen gezien). De andere pool is de cirkel r = πR, net zo
//breed als de Mercator-wereld, zodat de zoomniveaus overeenkomen.
function polar(pole) {
    const sign = Math.sign(pole);
    const rmax = Math.PI * R;
    return {
        key: pole > 0 ? 'polar_north' : 'polar_south',
        pole,
        bounds: [rmax, rmax],

        forward(lat, lng) {
            const r = R * (90 - sign * clampLat(lat)) * RAD;
            return [r * Math.sin(lng * RAD), -sign * r * Math.cos(lng * RAD)];
        },

        inverse(x, y) {
            const r = Math.min(Math.hypot(x, y), rmax);
            const lat = clampLat(sign * (90 - r / R * DEG));
            //op de pool zelf is de lengte onbepaald
            const lng = r < 1e-9 ? 0 : Math.atan2(x, -sign * y) * DEG;
            return [lat, lng];
        },

        contains: (x, y) => Math.hypot(x, y) <= rmax + 1e-6,
        hasLng: () => true,
        outline(step) {
            const out = [];
            for (let lng = -180; lng < 180; lng += step) out.push([-pole, lng]);
            return out;
        },
    };
}

export const polarNorth = polar(90);
export const polarSouth = polar(-90);

export const PROJECTIONS = { mollweide, robinson, hammer, winkel3, polar_north: polarNorth, polar_south: polarSouth };

//heeft een projectiekeuze een instelbare middenmeridiaan (het kind "Map centre" in het paneel)?
export function centrable(key) {
    return Boolean(PROJECTIONS[key]) && !PROJECTIONS[key].pole;
}

//dezelfde projectie met de middenmeridiaan op lon0 (graden): de wereld loopt dan van lon0-180 tot
//lon0+180. forward verwacht een lengte in die wereld; inverse geeft hem doorlopend terug (het tile-plan
//rekent met de buren van een punt, die mogen niet springen). Een poolkaart heeft geen middenmeridiaan.
export function centred(projection, lon0 = 0) {
    lon0 = wrapLng(lon0);
    if (lon0 === 0 || projection.pole) return projection;
    return {
        key: projection.key,
        bounds: projection.bounds,
        lon0,
        forward: (lat, lng) => projection.forward(lat, lng - lon0),
        inverse: (x, y) => {
            const [lat, lng] = projection.inverse(x, y);
            return [lat, lng + lon0];
        },
        contains: projection.contains,
        hasLng: projection.hasLng,
        outline: (step) => projection.outline(step).map(([lat, lng]) => [lat, lng + lon0]),
    };
}

//lng in -180..180; ±180 zelf blijft staan, zodat een stuk dat precies op de rand eindigt niet naar de
//andere kant springt
export function wrapLng(lng) {
    if (lng > 180) return lng - 360 * Math.ceil((lng - 180) / 360);
    if (lng < -180) return lng + 360 * Math.ceil((-180 - lng) / 360);
    return lng;
}

//ligt het geprojecteerde punt binnen de wereld (de ellips, de Robinson- of Winkel-vorm, de schijf)?
export function contains(projection, x, y) {
    return projection.contains(x, y);
}

function clampLat(lat) {
    return clamp(lat, -90, 90);
}

function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
}
