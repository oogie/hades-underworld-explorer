// Het tile-plan van de herprojecterende tile layer (workbench/map_projections.js): welke OSM-tiles (Web
// Mercator) een doel-tile in Mollweide of Robinson nodig heeft, en per cel van de doel-tile de affiene
// afbeelding naar de samengestelde bron. Rekenwerk zonder DOM, en daardoor los te testen.
//
// De tile is verdeeld in cellen van `cell` px. Per cel wordt de afbeelding doelpixel → bronpixel benaderd
// met één affiene transformatie, kleinste kwadraten over de vier hoeken (dezelfde aanpak als ol/reproj,
// met vierkante cellen in plaats van driehoeken: een rechthoekige clip valt op pixelranden en geeft geen
// naden); waar die benadering te grof is (bij de polen) gaat een cel in vieren. Een hoek gaat van
// doelpixel → projectiecoördinaat (de affiene transformatie van Leaflets CRS, dezelfde als
// EPSG:3857) → lat/lng (inverse projectie) → Mercator-pixel op het bronzoomniveau. Dat niveau volgt de
// fijnste schaal in de tile, begrensd door maxSources. Boven ±85° heeft OSM niets; de laag zet daar een
// rand van `margin` px met de bovenste rij uitgerekt (poolzee, Antarctica), en de breedte loopt daar
// zonder knik in (capOffset).
//
// Staat de middenmeridiaan niet op 0°, dan loopt de naad van Mercator (±180°) midden door de kaart; op een
// poolkaart loopt hij als straal van de pool naar de rand. De lengtes worden daarom doorlopend gemaakt:
// per tile rond een referentie (zodat de bronkolommen van een tile aansluiten) en per cel rond de eerste
// hoek (zodat een cel op de naad niet de hele wereld overspant). De bronkolommen lopen dan door voorbij de
// wereldbreedte; de laag haalt zo'n kolom modulo de wereldbreedte op (fx). Buiten de wereldrand clipt de
// laag op worldOutline(), dus wat een cel daarbuiten tekent doet er niet toe.

import { R } from './projections.js';

export const MERCATOR_MAX_LAT = 85.0511287798;
const TWO_PI_R = 2 * Math.PI * R;
const SRC = 256;   //OSM-tiles zijn 256 px

export function planTile({ projection, coords, tileSize = 256, cell = 16, minCell = 4, tolerance = 0.5, margin = 128, maxSourceZoom = 12, maxSources = 16 }) {
    const { x, y, z } = coords;
    const S = 256 * Math.pow(2, z);   //Leaflet: CRS.scale(zoom), los van de tile size
    const per = tileSize / cell;        //cellen per rij
    let ref;                            //poolkaart: de lengte waar de tile omheen doorlopend gemaakt wordt

    //een hoek: tile-pixel → projectiecoördinaat → lat/lng, met of hij binnen de wereld ligt en of de
    //lengte er bepaald is
    const sample = (px, py) => {
        const X = ((x * tileSize + px) / S - 0.5) * TWO_PI_R;
        const Y = (0.5 - (y * tileSize + py) / S) * TWO_PI_R;
        const [lat, lng] = projection.inverse(X, Y);
        return { lat, lng: ref === undefined ? lng : unwrapTo(lng, ref), inside: projection.contains(X, Y), hasLng: projection.hasLng(X, Y) };
    };

    const corners = [];                 //(per + 1)² hoeken
    for (let j = 0; j <= per; j++) {
        for (let i = 0; i <= per; i++) corners.push(sample(i * cell, j * cell));
    }
    if (!corners.some((c) => c.inside)) return null;
    //een poolkaart geeft de lengte als hoek (-180..180) en springt op de naad: rond de eerste binnenhoek
    //doorlopend maken (Mollweide en Robinson geven hem al doorlopend)
    if (projection.pole) {
        ref = corners.find((c) => c.inside).lng;
        for (const c of corners) c.lng = unwrapTo(c.lng, ref);
    }

    //de cellen met wereld erin: één hoek binnen is genoeg (de uitstulping van de rand binnen een cel
    //zonder binnenhoek is een fractie van een pixel); hoeken als [00, 10, 01, 11]
    const cells = [];
    for (let j = 0; j < per; j++) {
        for (let i = 0; i < per; i++) {
            const c = [corners[j * (per + 1) + i], corners[j * (per + 1) + i + 1], corners[(j + 1) * (per + 1) + i], corners[(j + 1) * (per + 1) + i + 1]];
            if (c.some((k) => k.inside)) cells.push({ x: i * cell, y: j * cell, size: cell, corners: c });
        }
    }

    let zoom = clamp(z - Math.round(Math.log2(scaleAt(corners, per, cell, z))), 0, maxSourceZoom);
    for (;;) {
        const plan = assemble(cells, zoom, margin, { sample, minCell, tolerance });
        if (plan.sources.length <= maxSources || zoom === 0) return { zoom, margin, ...plan };
        zoom--;
    }
}

//hoeveel Mercator-pixels (op zoom z) één doelpixel beslaat: per binnenhoek de grootste van de twee
//richtingen, en over de tile de kleinste daarvan, zodat de bron nergens grover is dan het doel (bij de
//pool drukt de ene kant van een tile veel sterker samen dan de andere)
function scaleAt(corners, per, cell, z) {
    const S = 256 * Math.pow(2, z);
    let m = Infinity;
    corners.forEach((c, k) => {
        if (!c.inside) return;
        const i = k % (per + 1), j = (k - i) / (per + 1);
        const here = mercator(c, S);
        let local = 0;
        for (const [di, dj] of [[1, 0], [0, 1]]) {
            for (const sign of [1, -1]) {
                const ii = i + sign * di, jj = j + sign * dj;
                if (ii < 0 || ii > per || jj < 0 || jj > per) continue;
                const other = corners[jj * (per + 1) + ii];
                if (!other.inside) continue;
                const there = mercator(other, S);
                local = Math.max(local, Math.hypot(there[0] - here[0], there[1] - here[1]) / cell);
                break;
            }
        }
        if (local > 0) m = Math.min(m, local);
    });
    return Number.isFinite(m) ? m : 1;
}

//De bron-tiles (de omhullende van de hoeken, geklemd op de wereld) en per cel de affiene afbeelding
//doelpixel → pixel in de samengestelde bron: [a, b, c, d, e, f] als in canvas (sx = a·x + c·y + e,
//sy = b·x + d·y + f). Wijkt het midden van een cel meer dan `tolerance` doelpixels af van zijn affiene
//benadering (bij de polen, waar Mercator sterk kromt), dan gaat de cel in vieren, tot minCell.
function assemble(cells, zoom, margin, { sample, minCell, tolerance }) {
    const S = SRC * Math.pow(2, zoom);
    const tiles = Math.pow(2, zoom);

    //de bronpixel van een hoek, de lengte doorlopend rond ref (een cel op de naad van Mercator); boven
    //±85° in de rand
    const source = (k, ref) => {
        const lng = ref === undefined ? k.lng : unwrapTo(k.lng, ref);
        const [mx, my] = mercator({ lat: k.lat, lng }, S);
        const cap = Math.abs(k.lat) > MERCATOR_MAX_LAT ? capOffset(Math.abs(k.lat) - MERCATOR_MAX_LAT, S, margin) : 0;
        return [mx, k.lat > 0 ? my - cap : my + cap];
    };

    const fitted = [];
    const fit = (c) => {
        const ref = c.corners.find((k) => k.hasLng)?.lng;
        const src = c.corners.map((k) => source(k, ref));
        const m = affine(c, src);
        const h = c.size / 2;
        //helemaal boven ±85° is de bron de uitgerekte randrij: daar valt niets te verfijnen
        if (c.size > minCell && !c.corners.every((k) => Math.abs(k.lat) > MERCATOR_MAX_LAT)) {
            const mid = sample(c.x + h, c.y + h);
            if (mid.hasLng) {
                const [tx, ty] = source(mid, ref);
                const [ax, ay] = [m[0] * (c.x + h) + m[2] * (c.y + h) + m[4], m[1] * (c.x + h) + m[3] * (c.y + h) + m[5]];
                const scale = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;   //bronpixels per doelpixel
                if (Math.hypot(ax - tx, ay - ty) > tolerance * scale) {
                    const [c00, c10, c01, c11] = c.corners;
                    const top = sample(c.x + h, c.y), left = sample(c.x, c.y + h), right = sample(c.x + c.size, c.y + h), bottom = sample(c.x + h, c.y + c.size);
                    fit({ x: c.x, y: c.y, size: h, corners: [c00, top, left, mid] });
                    fit({ x: c.x + h, y: c.y, size: h, corners: [top, c10, mid, right] });
                    fit({ x: c.x, y: c.y + h, size: h, corners: [left, mid, c01, bottom] });
                    fit({ x: c.x + h, y: c.y + h, size: h, corners: [mid, right, bottom, c11] });
                    return;
                }
            }
        }
        fitted.push({ x: c.x, y: c.y, size: c.size, corners: c.corners, src, m });
    };
    cells.forEach(fit);

    //omhullende van de hoeken met een bepaalde lengte (voorbij de polen van Mollweide is die er niet); de
    //kolommen mogen buiten 0..tiles vallen (de naad van Mercator, hoeken net buiten de wereldrand): fx
    //haalt ze modulo de wereldbreedte op, en de laag clipt op de wereldrand
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of fitted) {
        c.src.forEach(([sx, sy], k) => {
            if (!c.corners[k].hasLng) return;
            minX = Math.min(minX, sx); maxX = Math.max(maxX, sx);
            minY = Math.min(minY, sy); maxY = Math.max(maxY, sy);
        });
    }
    //over de naad kan een kolom twee keer nodig zijn (fx gelijk); maxSources houdt het aantal in toom
    const tx0 = Math.floor(minX / SRC), tx1 = Math.floor(maxX / SRC);
    const ty0 = clamp(Math.floor(minY / SRC), 0, tiles - 1), ty1 = clamp(Math.floor(maxY / SRC), 0, tiles - 1);
    const sources = [];
    for (let ty = ty0; ty <= ty1; ty++) {
        for (let tx = tx0; tx <= tx1; tx++) {
            const fx = ((tx % tiles) + tiles) % tiles;
            sources.push({ x: tx, y: ty, z: zoom, fx, key: `${zoom}/${fx}/${ty}` });
        }
    }

    const out = fitted.map(({ x, y, size, m }) => ({ x, y, size, toSource: [m[0], m[1], m[2], m[3], m[4] - tx0 * SRC, m[5] - ty0 * SRC + margin] }));
    return { sources, origin: { x: tx0, y: ty0 }, columns: tx1 - tx0 + 1, rows: ty1 - ty0 + 1, cells: out };
}

//affiene benadering van een cel: s = o + a·u + b·v met u, v in 0..1 over de cel; kleinste kwadraten over
//de vier hoeken (s00, s10, s01, s11), als canvas-matrix in bronpixels
function affine({ x: x0, y: y0, size }, s) {
    const a = [(s[1][0] - s[0][0] + s[3][0] - s[2][0]) / 2, (s[1][1] - s[0][1] + s[3][1] - s[2][1]) / 2];
    const b = [(s[2][0] - s[0][0] + s[3][0] - s[1][0]) / 2, (s[2][1] - s[0][1] + s[3][1] - s[1][1]) / 2];
    const mean = [0, 1].map((k) => (s[0][k] + s[1][k] + s[2][k] + s[3][k]) / 4);
    const o = [mean[0] - (a[0] + b[0]) / 2, mean[1] - (a[1] + b[1]) / 2];
    //sx = o + a·(x − x0)/size + b·(y − y0)/size
    const A = a[0] / size, B = a[1] / size, C = b[0] / size, D = b[1] / size;
    return [A, B, C, D, o[0] - A * x0 - C * y0, o[1] - B * x0 - D * y0];
}

//hoe ver (px) een breedte d graden voorbij ±85° in de rand wijst: met de helling van Mercator op 85°,
//zonder knik, en dan afvlakkend naar de randbreedte. Met een knik slaat de affiene benadering van een
//cel over de 85°-grens door tot buiten de rand, en dat stuk blijft dan leeg.
function capOffset(d, S, margin) {
    const slope = S / (360 * Math.cos(MERCATOR_MAX_LAT * Math.PI / 180));   //px per graad op 85°
    return margin * (1 - Math.exp(-slope * d / margin));
}

//de lengte in de wereld rond ref (binnen 180° ervan)
function unwrapTo(lng, ref) {
    return lng + 360 * Math.round((ref - lng) / 360);
}

//Web Mercator-pixel op een wereld van S pixels breed; de lengte doorlopend (x buiten 0..S voorbij de
//naad), de breedte geklemd op wat OSM dekt
function mercator({ lat, lng }, S) {
    const phi = clamp(lat, -MERCATOR_MAX_LAT, MERCATOR_MAX_LAT) * Math.PI / 180;
    return [(lng + 180) / 360 * S, (0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI)) * S];
}

//de wereldrand (projection.outline: de meridianen lon0 ± 180 van pool tot pool, of de cirkel van de
//andere pool) in pixels van de doel-tile, om op te clippen; de stap volgt het zoomniveau zodat een koorde
//hooguit een pixel van de boog afwijkt
export function worldOutline(projection, coords, tileSize = 256) {
    const { x, y, z } = coords;
    const S = 256 * Math.pow(2, z);
    const step = clamp(Math.sqrt(5.4e4 / S), 0.2, 5);
    return projection.outline(step).map(([lat, lng]) => {
        const [X, Y] = projection.forward(lat, lng);
        return [(0.5 + X / TWO_PI_R) * S - x * tileSize, (0.5 - Y / TWO_PI_R) * S - y * tileSize];
    });
}

function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
}
