// Het model achter een layer-gebied: middelpunt, halve afstanden en een rotatie.
//
// Dat is een-op-een wat P verwacht (-gp middelpunt+azimut, -wi het venster daaromheen).
// Het venster wordt in het gekantelde stelsel gemeten; op een gewone wereldkaart is
// dat geen rechthoek maar een gebogen vierhoek die naar de pool toe uitwaaiert.
//
// De hoek- en zijgrepen op de kaart worden uit dit model afgeleid, niet andersom.

import {
    toRotated, fromRotated, bearing, clamp, nearestLng, normalizeAngle, makeFrame, snapAngle,
} from './sphere.js';

import {
    continuousNear, unwrap, clipRingToWorlds, splitLineAtAntimeridian,
} from './antimeridian.js';


// hoekpunten in het gekantelde stelsel, met de klok mee vanaf linksonder
const CORNER_OFFSETS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];

// zijgrepen: rechts, boven, links, onder
const EDGE_OFFSETS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

// Hoeveel graden een stukje rand hoogstens mag overspannen, en hoe vaak het
// daarvoor gehalveerd mag worden. Zie 'edgePoints'.
const MAX_STEP = 2;
const MAX_DEPTH = 14;

// Halve breedte waarbij het vak de bol helemaal rond loopt: de zijranden vallen dan
// samen en het gebied is een band om de gekantelde evenaar in plaats van een
// vierhoek. Zie 'outlinePieces' en 'capPieces'.
const FULL_HALF_WIDTH = 180;


// ---------------------------------------------------------------------------
// Afgeleide punten voor de kaart
// ---------------------------------------------------------------------------

/** Zet een punt aan dezelfde kant van de datumgrens als het middelpunt van het stelsel. */
function nearCenter(frame, p) {
    return {lat: p.lat, lng: nearestLng(p.lng, frame.lng0)};
}

/** De vier hoekgrepen in echte lon/lat. Volgorde: linksonder, rechtsonder, rechtsboven, linksboven. */
export function corners(frame, a, b) {
    return CORNER_OFFSETS.map(([sx, sy]) => nearCenter(frame, fromRotated(frame, sx * a, sy * b)));
}

/** De vier zijgrepen in echte lon/lat. Volgorde: rechts, boven, links, onder. */
export function edgeMidpoints(frame, a, b) {
    return EDGE_OFFSETS.map(([sx, sy]) => nearCenter(frame, fromRotated(frame, sx * a, sy * b)));
}

/** De rechteronderhoek, waar de rotatiegreep bij hoort. */
export function anchorCorner(frame, a, b) {
    return nearCenter(frame, fromRotated(frame, a, -b));
}

// Hoe ver een greep naar binnen bekeken wordt om zijn buitenrichting te bepalen,
// als deel van de halve afmeting. Zie 'inwardOf'.
const INWARD = 0.02;

/**
 * Bij een greep het punt net binnen het vak, aan dezelfde kant van de datumgrens
 * als de greep zelf. Samen geven die twee de richting waarin de greep naar buiten
 * wijst -- nodig voor de cursor en voor waar de rotatiegreep zweeft.
 *
 * Vanuit het middelpunt kijken werkt daar niet voor. Loopt het vak (bijna) de bol
 * rond, dan ligt de greep er 180 graden vandaan en is 'van het middelpunt af' naar
 * beide kanten even waar. Van vlakbij gezien is de richting eenduidig.
 */
function inwardOf(frame, a, b, sx, sy, handle) {
    const p = fromRotated(frame, sx * a * (1 - INWARD), sy * b * (1 - INWARD));
    return {lat: p.lat, lng: nearestLng(p.lng, handle.lng)};
}

/** Bij elke hoekgreep het punt net binnen het vak. Zelfde volgorde als 'corners'. */
export function cornerInsets(frame, a, b) {
    const outer = corners(frame, a, b);
    return CORNER_OFFSETS.map(([sx, sy], i) => inwardOf(frame, a, b, sx, sy, outer[i]));
}

/** Bij elke zijgreep het punt net binnen het vak. Zelfde volgorde als 'edgeMidpoints'. */
export function edgeInsets(frame, a, b) {
    const outer = edgeMidpoints(frame, a, b);
    return EDGE_OFFSETS.map(([sx, sy], i) => inwardOf(frame, a, b, sx, sy, outer[i]));
}

/** Het punt net binnen de ankerhoek, voor de richting van de rotatiegreep. */
export function anchorInset(frame, a, b) {
    return inwardOf(frame, a, b, 1, -1, anchorCorner(frame, a, b));
}

/**
 * Een rand van het vak, uitgezet in echte lon/lat en achter 'pts' geplakt.
 *
 * Gelijkmatig bemonsteren in het gekantelde stelsel volstaat niet. Vlak bij een
 * geografische pool loopt de lengtegraad weg, en een vaste stap in het gekantelde
 * stelsel wordt daar een sprong van honderden graden: een rechte streep dwars door
 * het gebied. Meer punten helpt daar nauwelijks tegen, want de sprong zit altijd
 * net bij de pool. Daarom wordt elk stukje dat te ver springt gehalveerd tot het
 * klein genoeg is.
 */
function edgePoints(frame, x1, y1, x2, y2, n, pts) {
    const refine = (xa, ya, pa, xb, yb, pb, depth) => {
        const dLng = Math.abs(nearestLng(pb.lng, pa.lng) - pa.lng);
        const dLat = Math.abs(pb.lat - pa.lat);

        if (depth >= MAX_DEPTH || (dLng <= MAX_STEP && dLat <= MAX_STEP)) {
            pts.push(pb);
            return;
        }

        const xm = (xa + xb) / 2;
        const ym = (ya + yb) / 2;
        const pm = fromRotated(frame, xm, ym);
        refine(xa, ya, pa, xm, ym, pm, depth + 1);
        refine(xm, ym, pm, xb, yb, pb, depth + 1);
    };

    let px = x1;
    let py = y1;
    let pp = fromRotated(frame, x1, y1);

    // alleen de allereerste rand zet zijn beginpunt neer; daarna is dat steeds het
    // eindpunt van de vorige rand en zou het dubbel staan
    if (pts.length === 0) pts.push(pp);

    for (let i = 1; i <= n; i++) {
        const t = i / n;
        const x = x1 + (x2 - x1) * t;
        const y = y1 + (y2 - y1) * t;
        const p = fromRotated(frame, x, y);

        refine(px, py, pp, x, y, p, 0);
        px = x;
        py = y;
        pp = p;
    }
}

/**
 * De rand die in het geplotte beeld de bovenkant wordt: de hoogste geroteerde
 * breedtegraad, dus y = +b. De kaart markeert deze rand, zodat bij het draaien
 * zichtbaar blijft hoe het plaatje straks staat.
 */
export function topEdge(frame, a, b, n = 24) {
    const pts = [];
    edgePoints(frame, -a, b, a, b, n, pts);
    return continuousNear(pts, frame.lng0);
}

/**
 * Ligt een pool binnen het gebied? Geeft 90, -90 of 0 terug.
 *
 * Exact te bepalen in het gekantelde stelsel: de pool ligt binnen het vak als zijn
 * geroteerde coordinaten binnen de grenzen vallen.
 */
export function enclosedPole(frame, a, b) {
    for (const lat of [90, -90]) {
        const p = toRotated(frame, 0, lat);
        if (Math.abs(p.x) <= a && Math.abs(p.y) <= b) return lat;
    }
    return 0;
}

/**
 * De werkelijke, gebogen omtrek van het gebied, klaar voor Leaflet.
 * n punten per rand als grofraster; daarbinnen wordt zo nodig verder verdeeld.
 */
export function outline(frame, a, b, n = 24) {
    const pts = [];

    edgePoints(frame, -a, -b, a, -b, n, pts);
    edgePoints(frame, a, -b, a, b, n, pts);
    edgePoints(frame, a, b, -a, b, n, pts);
    edgePoints(frame, -a, b, -a, -b, n, pts);
    pts.push(pts[0]);

    // de ring aaneengesloten maken, en daarna als geheel naar de kant van het
    // middelpunt schuiven zodat hij samenvalt met de grepen
    return continuousNear(pts, frame.lng0);
}

/** Maak een ongedraaid layer-model dat met marge binnen een geografische dekking past. */
export function fitModelWithinBounds(coverage, margin = 0.85) {
    const values = coverage && ['x1', 'y1', 'x2', 'y2'].map((key) => Number(coverage[key]));
    if (!values || values.some((value) => !Number.isFinite(value)) ||
        coverage.x2 <= coverage.x1 || coverage.y2 <= coverage.y1 ||
        margin <= 0 || margin >= 1) {
        throw new Error('ongeldige geografische modeldekking');
    }
    const model = {
        lng: (coverage.x1 + coverage.x2) / 2,
        lat: (coverage.y1 + coverage.y2) / 2,
        a: (coverage.x2 - coverage.x1) / 2 *
            Math.cos((coverage.y1 + coverage.y2) / 2 * Math.PI / 180) * margin,
        b: (coverage.y2 - coverage.y1) / 2 * margin,
        rotation: 0,
    };
    const contained = () => outline(makeFrame(model.lng, model.lat, model.rotation), model.a, model.b, 16)
        .every((point) => point.lng >= coverage.x1 && point.lng <= coverage.x2 &&
            point.lat >= coverage.y1 && point.lat <= coverage.y2);
    for (let attempt = 0; attempt < 12 && !contained(); attempt += 1) {
        model.a *= 0.8;
        model.b *= 0.8;
    }
    if (!contained()) throw new Error('no safe layer window found within the model coverage');
    return model;
}

/** Een kleincirkel op geroteerde breedtegraad c, als lijn om te tekenen. */
function circle(frame, c, n) {
    const pts = [];
    edgePoints(frame, -FULL_HALF_WIDTH, c, FULL_HALF_WIDTH, c, n, pts);
    pts.push(pts[0]);
    return continuousNear(pts, frame.lng0);
}

/**
 * De randlijn om te tekenen, geknipt op de datumlijn. Dit is de meetkundige rand
 * van het gebied: omsluit het een pool, dan windt hij 360 graden rond en sluit hij
 * dus niet.
 *
 * Loopt het vak de bol helemaal rond, dan is de rand geen enkele omtrek meer maar
 * twee losse kleincirkels: de zijranden vallen dan samen en verdwijnen.
 */
export function outlinePieces(frame, a, b, n = 24) {
    if (a >= FULL_HALF_WIDTH) {
        return [
            ...splitLineAtAntimeridian(circle(frame, b, n)),
            ...splitLineAtAntimeridian(circle(frame, -b, n)),
        ];
    }
    return splitLineAtAntimeridian(outline(frame, a, b, n));
}

/**
 * Rond welke pool windt de getekende omtrek? Geeft 90, -90 of 0.
 *
 * Anders dan 'enclosedPole' kijkt dit naar de omtrek zoals hij werkelijk getekend
 * wordt, niet naar de exacte rechthoek. Dat verschil telt vlak langs een pool: de
 * rand loopt daar met rechte koorden net langs de pool, en dan windt de omtrek een
 * volle 360 graden in lengte terwijl de pool volgens de exacte toets nog nipt
 * buiten het vak valt. Zonder poolkap zou de vulling in dat grensgeval aan de
 * verkeerde kant belanden.
 *
 * De omsloten pool is de pool die (vrijwel) binnen de rechthoek valt; bij een echte
 * 360-gradenwinding is er altijd precies zo'n pool.
 */
function windedPole(frame, a, b, ring) {
    if (Math.abs(ring[ring.length - 1].lng - ring[0].lng) <= 180) return 0;

    let pole = 0;
    let least = Infinity;
    for (const lat of [90, -90]) {
        const p = toRotated(frame, 0, lat);
        // hoe diep de pool binnen het vak zit; negatief = binnen, ~0 = op de rand
        const penetration = Math.max(Math.abs(p.x) - a, Math.abs(p.y) - b);
        if (penetration < least) { least = penetration; pole = lat; }
    }
    return pole;
}

/**
 * Een plek in de ring waar hij een meridiaan precies eenmaal kruist, of 0 als die
 * er niet is.
 *
 * Daar mag de ring worden opengeknipt om over de pool gesloten te worden: de
 * sluitnaad loopt dan langs die meridiaan en snijdt de omtrek verder niet. Op een
 * willekeurige plek kan de naad dwars door de omtrek heen lopen en blijft er een
 * verkeerd gevulde lens over.
 *
 * De datumlijn krijgt voorrang. De sluitnaad loopt tweemaal over dezelfde meridiaan
 * en heeft dus geen oppervlak, maar een tekenprogramma maakt daar toch een haarlijn
 * van. Ligt de naad op de datumlijn, dan valt hij samen met de rand van de kaart en
 * verdwijnt hij bij het knippen. Binnen de vulling valt zo'n haarlijn niet op, in
 * een gat wel.
 *
 * Anders aftasten in hele graden; dat is ruim genoeg. Een omtrek die 360 graden
 * rondwindt kruist elke meridiaan een oneven aantal keren, dus er is altijd minstens
 * een kruising; alleen omtrekken die overal heen en weer wapperen hebben nergens
 * precies een, en die komen bij een rechthoek niet voor.
 */
function seamCrossing(ring) {
    const world = (lng, m) => Math.floor((lng - m) / 360);

    // de enige kruising met meridiaan m, of -1 als het er niet precies een is
    const only = (m) => {
        let count = 0;
        let at = 0;
        for (let j = 1; j < ring.length; j++) {
            if (world(ring[j].lng, m) !== world(ring[j - 1].lng, m)) {
                count++;
                at = j;
            }
        }
        return count === 1 ? at : -1;
    };

    const onSeam = only(180);
    if (onSeam >= 0) return onSeam;

    for (let i = 0; i < 360; i++) {
        // de halve graad houdt de meridiaan van de hoekpunten zelf af
        const at = only(ring[0].lng + 0.5 + i);
        if (at >= 0) return at;
    }
    return 0;
}

/**
 * De ring als echt gesloten polygoon, met de poolkap erin.
 *
 * De ring windt 360 graden rond en sluit in doorlopende lengtegraden dus niet: hij
 * eindigt 360 graden verderop dan waar hij begon. Hier wordt hij opengeknipt
 * bij 'at', naar de pool getrokken, en langs de pool teruggevoerd naar het begin.
 * De sluitnaad loopt tweemaal over dezelfde meridiaan; daarom is dit gescheiden van
 * 'outlinePieces', zodat die naad wel vult maar niet als lijn zichtbaar wordt.
 */
function withPolarCap(ring, at, pole) {
    // het herhaalde sluitpunt hoort er niet bij, en de cyclus begint opnieuw bij 'at'
    const cycle = ring.slice(0, -1);
    const pts = unwrap(cycle.slice(at).concat(cycle.slice(0, at)));

    const start = pts[0];
    const end = pts[pts.length - 1];

    // welke kant de omtrek rondloopt volgt uit de stap die de cyclus sluit: +360
    // of -360
    const winding = end.lng - start.lng + normalizeAngle(start.lng - end.lng);

    return pts.concat([
        {lat: start.lat, lng: start.lng + winding},
        {lat: pole, lng: start.lng + winding},
        {lat: pole, lng: start.lng},
    ]);
}

/**
 * Vallen beide polen binnen het gebied?
 *
 * Dat kan pas als het vak breder is dan een halve bol, en het draait de zaak om:
 * de omtrek windt dan niet rond maar sluit gewoon, en het gebied ligt juist buiten
 * die ring. Ligt er precies een pool binnen, dan windt de omtrek altijd 360 graden
 * en wordt deze functie niet aangeroepen.
 */
function enclosesBothPoles(frame, a, b) {
    return [90, -90].every((lat) => {
        const p = toRotated(frame, 0, lat);
        return Math.abs(p.x) <= a && Math.abs(p.y) <= b;
    });
}

// De hele kaart als buitenring, met de klok mee. Leaflet knijpt de polen zelf naar
// de rand die Mercator aankan. De zijkanten (lng +/-180) in stappen van 5 graden:
// in Mollweide en Robinson is de kaartrand daar een boog.
const WHOLE_MAP = [
    {lat: -90, lng: -180},
    {lat: -90, lng: 180},
    ...range(-85, 90, 5).map((lat) => ({lat, lng: 180})),            // omhoog langs de oostrand
    {lat: 90, lng: 180},
    {lat: 90, lng: -180},
    ...range(-85, 90, 5).reverse().map((lat) => ({lat, lng: -180})),  // omlaag langs de westrand
];

function range(from, to, step) {
    const out = [];
    for (let v = from; v < to; v += step) out.push(v);
    return out;
}

/**
 * De kap voorbij een geroteerde breedtegraad, als vlakken op de kaart. 'c' positief
 * geeft de kap erboven, negatief die eronder.
 *
 * Bij een vak dat de bol helemaal rond loopt zijn dit precies de twee stukken die
 * er niet bij horen. De rand ervan is een losse kleincirkel, en die krijgt dezelfde
 * behandeling als een gewone omtrek: windt hij 360 graden rond, dan ligt er een pool
 * in de kap en hoort die kap erbij.
 */
function capPieces(frame, c, n) {
    const ring = circle(frame, c, n);

    if (Math.abs(ring[ring.length - 1].lng - ring[0].lng) <= 180) {
        return clipRingToWorlds(ring.slice(0, -1));
    }

    // de pool die aan dezelfde kant van 'c' ligt als de kap zelf
    const yNorth = toRotated(frame, 0, 90).y;
    const pole = (c > 0 ? yNorth > c : yNorth < c) ? 90 : -90;

    return clipRingToWorlds(withPolarCap(ring, seamCrossing(ring), pole));
}

/**
 * De vlakken om te vullen: een lijst van [buitenring, ...gaten], alles binnen
 * -180..180. Een gat wordt uitgespaard volgens de even-oddregel, dus de richting
 * waarin de ringen lopen doet niet ter zake.
 *
 * Er zijn drie gevallen, en welk het is hangt ervan af hoeveel polen binnen het vak
 * vallen -- want dat bepaalt hoe de omtrek zich op een platte kaart gedraagt.
 *
 * Geen pool: de ring sluit gewoon en omsluit het gebied.
 *
 * Een pool: de ring windt 360 graden rond en sluit niet. De poolkap hoort erbij
 * terwijl hij in de rand niet voorkomt, en wordt hier toegevoegd vóór het knippen.
 * Die volgorde is wezenlijk: komt de kap er pas na het knippen bij, dan belandt hij
 * in de smalle stukken aan weerszijden van de datumlijn zodra de omtrek die lijn
 * meer dan eens kruist, en sluit het echte vlak zichzelf langs de meridiaan,
 * binnenstebuiten.
 *
 * Beide polen: de ring sluit weer, maar nu ligt het gebied erbuiten. Dan is de hele
 * kaart de buitenring en is de ring zelf het gat.
 *
 * Of er een poolkap bij moet, hangt bij het middelste geval af van de getekende
 * omtrek (windt hij 360 graden rond) en niet van de exacte rechthoek: vlak langs
 * een pool wijken die twee af. Zie 'windedPole'.
 *
 * Loopt het vak de bol helemaal rond, dan valt het buiten die driedeling: de
 * zijranden vallen samen en het gebied is geen vierhoek meer maar een band om de
 * gekantelde evenaar, met twee losse kleincirkels als rand. Dat is altijd de hele
 * kaart min de twee kappen erbuiten. Zie 'capPieces'.
 */
export function fillPieces(frame, a, b, n = 24) {
    if (a >= FULL_HALF_WIDTH) {
        return [[WHOLE_MAP, ...capPieces(frame, b, n), ...capPieces(frame, -b, n)]];
    }

    const ring = outline(frame, a, b, n);
    const pole = windedPole(frame, a, b, ring);

    if (pole !== 0) {
        return clipRingToWorlds(withPolarCap(ring, seamCrossing(ring), pole))
            .map((r) => [r]);
    }

    const closed = clipRingToWorlds(ring.slice(0, -1));

    return enclosesBothPoles(frame, a, b)
        ? [[WHOLE_MAP, ...closed]]
        : closed.map((r) => [r]);
}


// ---------------------------------------------------------------------------
// Sleepgebaren. Elk gebaar schrijft precies een deel van het model.
// ---------------------------------------------------------------------------

// De breedte mag verder dan de hoogte: x loopt langs de evenaar van het stelsel en
// kan de bol helemaal rond, y staat er loodrecht op en is bij 90 al aan de pool.
//
// 'snapFull' maakt de volle 360 graden haalbaar. De halve breedte is de geroteerde
// lengtegraad van de muis, en die haalt 180 alleen precies op de antipode van het
// middelpunt -- een punt, dus met de muis niet te raken. Vanaf deze waarde klikt de
// breedte daarom door naar helemaal rond: 359 graden breed en meer wordt 360. De
// breedtes daartussen zijn daardoor niet in te stellen; een ruimere zone maakt de
// sprong groter, een krappere maakt hem lastiger te raken.
export const LIMITS = {
    minHalf: 0.25,
    maxHalfWidth: FULL_HALF_WIDTH,
    maxHalfHeight: 89,
    snapFull: 179.5,
    maxLat: 89,
};

/** De halve breedte die bij een geroteerde lengtegraad hoort, inclusief de klikzone. */
function halfWidth(x) {
    const a = clamp(Math.abs(x), LIMITS.minHalf, LIMITS.maxHalfWidth);
    return a >= LIMITS.snapFull ? FULL_HALF_WIDTH : a;
}

/** Hoekgreep: symmetrisch om het middelpunt. Alle drie de andere hoeken bewegen mee. */
export function dragCorner(frame, lng, lat) {
    const {x, y} = toRotated(frame, lng, lat);
    return {
        a: halfWidth(x),
        b: clamp(Math.abs(y), LIMITS.minHalf, LIMITS.maxHalfHeight),
    };
}

/** Zijgreep: verandert maar een van de twee afmetingen. index volgt EDGE_OFFSETS. */
export function dragEdge(frame, index, lng, lat) {
    const {x, y} = toRotated(frame, lng, lat);
    const horizontal = EDGE_OFFSETS[index][0] !== 0;
    return horizontal
        ? {a: halfWidth(x)}
        : {b: clamp(Math.abs(y), LIMITS.minHalf, LIMITS.maxHalfHeight)};
}

/**
 * Rotatiegreep. Tijdens het draaien blijft 'rotatie + azimut naar de muis' constant,
 * omdat het middelpunt niet meebeweegt. Die constante wordt vastgelegd zodra de
 * greep wordt vastgepakt; daarna volgt de hoek er rechtstreeks uit.
 *
 * Dat staat los van waar de greep getekend wordt: die zweeft een vast aantal pixels
 * buiten de hoek, en dat mag de hoekberekening niet beïnvloeden.
 */
export function rotationGrab(frame, lng, lat) {
    return normalizeAngle(frame.rotation + bearing(frame.lng0, frame.lat0, lng, lat));
}

/** Nieuwe hoek uit de vastgelegde constante en de huidige muispositie. */
export function rotationFrom(frame, grab, lng, lat) {
    return normalizeAngle(grab - bearing(frame.lng0, frame.lat0, lng, lat));
}

/** Rotatie op hele stappen (Shift/Ctrl/Alt tijdens het draaien): 38° → 45°, -178° → 180°. */
export function snapRotation(deg, step = 15) {
    return snapAngle(deg, step);
}

/** De andere grepen met Shift/Ctrl/Alt: middelpunt, breedte en hoogte (2a, 2b) op het raster van 'step' graden.
 *  Een vak over de volle breedte (a = 180) blijft zoals het is. */
export function snapPatch(patch, step = 1) {
    const out = { ...patch };
    const grid = (v) => Math.round(v / step) * step;
    if ('lat' in out) out.lat = clamp(grid(out.lat), -LIMITS.maxLat, LIMITS.maxLat);
    if ('lng' in out) out.lng = normalizeAngle(grid(out.lng));
    const whole = (half, max) => clamp(Math.max(step, grid(2 * half)) / 2, LIMITS.minHalf, max);   //minstens één stap breed
    if ('a' in out && out.a < FULL_HALF_WIDTH) out.a = whole(out.a, LIMITS.maxHalfWidth);
    if ('b' in out) out.b = whole(out.b, LIMITS.maxHalfHeight);
    return out;
}

/** Centrumgreep: het middelpunt volgt de muis, afmetingen en hoek blijven. */
export function dragCenter(lng, lat) {
    return {
        lng: normalizeAngle(lng),
        lat: clamp(lat, -LIMITS.maxLat, LIMITS.maxLat),
    };
}
