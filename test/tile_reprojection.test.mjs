import test from 'node:test';
import assert from 'node:assert/strict';

import { planTile, worldOutline } from '../src/shared/geo/tile_reprojection.js';
import { mollweide, robinson, hammer, winkel3, polarNorth, polarSouth, centred, R } from '../src/shared/geo/projections.js';

//op zoom 3 is de wereld 2048 px; de Mollweide-ellips loopt van x ≈ 102 tot 1946 en y ≈ 564 tot 1484
const apply = ([a, b, c, d, e, f], x, y) => [a * x + c * y + e, b * x + d * y + f];
const near = (p, q, eps, msg) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) <= eps, `${msg ?? ''} ${p} vs ${q}`);

test('een tile helemaal buiten de wereld geeft null', () => {
    assert.equal(planTile({ projection: mollweide, coords: { x: 0, y: 0, z: 3 } }), null);
    assert.equal(planTile({ projection: robinson, coords: { x: 0, y: 0, z: 3 } }), null);
});

test('de tile rechtsonder het wereldmiddelpunt: zelfde zoom, de hoek valt op de Mercator-middenpixel', () => {
    const plan = planTile({ projection: mollweide, coords: { x: 4, y: 4, z: 3 } });
    assert.equal(plan.zoom, 3, 'rond de evenaar is de schaal die van Mercator');
    assert.equal(plan.cells.length, 256, 'helemaal binnen de wereld');
    assert.ok(plan.sources.some((s) => s.key === '3/4/4'));
    const first = plan.cells.find((c) => c.x === 0 && c.y === 0);
    const centre = [(4 - plan.origin.x) * 256, (4 - plan.origin.y) * 256 + plan.margin];
    near(apply(first.toSource, 0, 0), centre, 0.5, 'hoek linksboven');
    //Mollweide is smaller dan Mercator in de breedte (0,9) en hoger (1,1): 16 px rechts is ~18 bronpixels
    const [sx, sy] = apply(first.toSource, 16, 0);
    assert.ok(sx - centre[0] > 16.5 && sx - centre[0] < 19, `breedte ${sx - centre[0]}`);
    const [, sy2] = apply(first.toSource, 0, 16);
    assert.ok(sy2 - centre[1] > 13 && sy2 - centre[1] < 15.5, `hoogte ${sy2 - centre[1]}`);
    assert.equal(sy, centre[1], 'langs de evenaar blijft y gelijk');
});

test('een rand-tile heeft minder cellen en alle bronnen liggen binnen het bronraster', () => {
    const plan = planTile({ projection: mollweide, coords: { x: 0, y: 4, z: 3 } });
    assert.ok(plan.cells.length > 0 && plan.cells.length < 256, `${plan.cells.length} cellen`);
    assert.ok(!plan.cells.some((c) => c.x === 0 && c.y === 0), 'linksboven ligt buiten de ellips');
    assert.ok(plan.cells.some((c) => c.x === 240 && c.y === 0), 'rechtsboven ligt erbinnen');
    for (const s of plan.sources) {
        const tiles = 2 ** s.z;
        assert.ok(s.fx >= 0 && s.fx < tiles && s.y >= 0 && s.y < tiles, JSON.stringify(s));
    }
    assert.equal(plan.sources.length, plan.columns * plan.rows);
    assert.ok(plan.sources.length <= 16);
    assert.ok(plan.origin.x <= 0, 'de wereldrand links: de bron begint bij kolom 0 of net ervoor');
});

test('bij de pool is de bron grover: de lengtegraden drukken samen', () => {
    //zoom 4 (wereld 4096 px, ellips y van 1126 tot 2970): de tile vlak onder de noordpool
    const plan = planTile({ projection: mollweide, coords: { x: 7, y: 4, z: 4 } });
    assert.ok(plan.cells.length > 0);
    assert.ok(plan.zoom < 4, `bronzoom ${plan.zoom}`);
    assert.ok(plan.sources.length <= 16);
});

test('Robinson: de poolkap boven 85° wijst in de rand boven de bron', () => {
    const plan = planTile({ projection: robinson, coords: { x: 7, y: 4, z: 4 } });
    const top = plan.cells.reduce((best, c) => (c.y < best.y ? c : best));
    const [, sy] = apply(top.toSource, top.x + 8, top.y + 1);
    assert.equal(plan.origin.y, 0);
    assert.ok(sy >= 0 && sy < plan.margin, `sy ${sy} in de rand van ${plan.margin}`);
});

test('maxSources dwingt een grover bronzoomniveau af', () => {
    const free = planTile({ projection: robinson, coords: { x: 4, y: 4, z: 3 }, maxSources: 16 });
    const tight = planTile({ projection: robinson, coords: { x: 4, y: 4, z: 3 }, maxSources: 1 });
    assert.ok(tight.zoom < free.zoom);
    assert.equal(tight.sources.length, 1);
});

test('de wereldrand in tile-pixels: bij de midden-tile ligt hij ver buiten de tile, bij de rand-tile erdoorheen', () => {
    const centre = worldOutline(mollweide, { x: 4, y: 4, z: 3 });
    assert.ok(centre.every(([px, py]) => px < 0 || px > 256 || py < 0 || py > 256));
    const edge = worldOutline(mollweide, { x: 0, y: 4, z: 3 });
    assert.ok(edge.some(([px, py]) => px >= 0 && px <= 256 && py >= 0 && py <= 256));
    //de rand bij 180° oost ligt op de rechterkant van de ellips: x ≈ 1946 - 0·256
    const east = worldOutline(mollweide, { x: 0, y: 0, z: 3 }).find(([, py]) => Math.abs(py - 1024) < 1 && Math.abs(py - 1024) >= 0);
    assert.ok(east && Math.abs(Math.abs(east[0] - 1024) - 922) < 2, `${east}`);
});

test('rekentijd per tile blijft klein', () => {
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) planTile({ projection: mollweide, coords: { x: 4 + (i % 2), y: 3, z: 3 } });
    const ms = (performance.now() - t0) / 50;
    assert.ok(ms < 5, `${ms.toFixed(2)} ms per tile`);
});

test('middenmeridiaan 180°: de naad van Mercator ligt midden op de kaart, de bronkolommen lopen door', () => {
    const pacific = centred(mollweide, 180);
    //zoom 3, de tile links van het midden (x 3) ligt op lng 90..180, die rechts (x 4) op 180..270
    const left = planTile({ projection: pacific, coords: { x: 3, y: 4, z: 3 } });
    const right = planTile({ projection: pacific, coords: { x: 4, y: 4, z: 3 } });
    assert.ok(right.sources.every((s) => s.fx >= 0 && s.fx < 8));
    //de rechter-tile begint op lng 180 = Mercator-kolom 0 (fx), of doorlopend kolom 8 (x)
    const cell = right.cells.find((c) => c.x === 0 && c.y === 0);
    const [sx] = apply(cell.toSource, 0, 0);
    assert.ok(Math.abs(right.origin.x * 256 + sx - 2048) < 1, `linkerrand op bron-x ${right.origin.x * 256 + sx}, verwacht 2048 (de wereldbreedte)`);
    assert.ok(left.sources.some((s) => s.fx === 7), 'links van het midden: de laatste Mercator-kolom');
    //alle cellen van een tile wijzen in de samengestelde bron, niet een wereld verderop
    for (const c of right.cells) {
        const [x] = apply(c.toSource, c.x + c.size / 2, c.y + c.size / 2);
        assert.ok(x >= -1 && x <= right.columns * 256 + 1, `cel ${c.x},${c.y}: ${x}`);
    }
});

test('middenmeridiaan 90°, helemaal uitgezoomd: elke cel wijst in de samengestelde bron (geen grijze stukken)', () => {
    for (const lon0 of [90, 270]) {
        const proj = centred(mollweide, lon0);
        for (const z of [1, 2]) {
            for (let x = 0; x < 2 ** z; x++) {
                for (let y = 0; y < 2 ** z; y++) {
                    const plan = planTile({ projection: proj, coords: { x, y, z } });
                    if (!plan) continue;
                    for (const c of plan.cells) {
                        const [sx] = apply(c.toSource, c.x + c.size / 2, c.y + c.size / 2);
                        assert.ok(sx >= -1 && sx <= plan.columns * 256 + 1, `lon0 ${lon0} z${z} tile ${x},${y} cel ${c.x},${c.y}: ${sx} van ${plan.columns * 256}`);
                    }
                }
            }
        }
    }
});

//Web Mercator-pixel van een punt en terug, de breedte geklemd op 85,05°, voor de waarheid van een cel
const MAX_LAT = 85.0511287798;
function mercatorPx(lat, lng, S) {
    const phi = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI / 180;
    return [(lng + 180) / 360 * S, (0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI)) * S];
}
function mercatorInverse(px, py, S) {
    return [(2 * Math.atan(Math.exp((0.5 - py / S) * 2 * Math.PI)) - Math.PI / 2) * 180 / Math.PI, px / S * 360 - 180];
}
function greatCircle(lat1, lng1, lat2, lng2) {
    const r = Math.PI / 180;
    const d = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lng2 - lng1) * r / 2) ** 2;
    return 2 * Math.asin(Math.sqrt(d)) * R;
}

//per cel van een tile: het midden door de affiene afbeelding, terug naar lat/lng, tegen de waarheid, als
//afstand in doelpixels (onder 84°: daarboven is de bron geklemd); en of het midden in de samengestelde
//bron wijst (daarbuiten tekent de cel niets en blijft hij leeg)
function cellErrors(projection, coords, maxLat = 84) {
    const plan = planTile({ projection, coords });
    if (!plan) return [];
    const S = 256 * 2 ** coords.z, W = 256 * 2 ** plan.zoom;
    const metresPerPx = 2 * Math.PI * R / S;
    const out = [];
    for (const c of plan.cells) {
        const px = coords.x * 256 + c.x + c.size / 2, py = coords.y * 256 + c.y + c.size / 2;
        const [lat, lng] = projection.inverse((px / S - 0.5) * 2 * Math.PI * R, (0.5 - py / S) * 2 * Math.PI * R);
        if (!projection.contains(...projection.forward(lat, lng))) continue;
        const [sx, sy] = apply(c.toSource, c.x + c.size / 2, c.y + c.size / 2);
        const inCanvas = sx >= -1 && sx <= plan.columns * 256 + 1 && sy >= -1 && sy <= plan.rows * 256 + 2 * plan.margin + 1;
        let err = 0;
        if (Math.abs(lat) <= maxLat) {
            const [alat, alng] = mercatorInverse(plan.origin.x * 256 + sx, plan.origin.y * 256 + sy - plan.margin, W);
            err = greatCircle(lat, lng, alat, alng) / metresPerPx;
        }
        out.push({ cell: c, lat, err, inCanvas });
    }
    return out;
}

//de poolkaarten tot op een halve pixel (de verfijning tot 4 px); Mollweide kromt bij de polen nog sterker
//en haalt op zoom 1 anderhalve pixel
for (const [name, projection, zooms, limit] of [['polar_north', polarNorth, [1, 2, 3], 0.5], ['polar_south', polarSouth, [1, 2, 3], 0.5], ['mollweide', mollweide, [2, 3], 1.5], ['hammer', hammer, [2, 3], 1.5], ['winkel3', winkel3, [2, 3], 1.5]]) {
    test(`${name}: elke cel van elke tile op zoom ${zooms.join(', ')} wijst naar de juiste bronpixel (ook over de naad) en in de bron`, () => {
        let cells = 0;
        for (const z of zooms) {
            for (let x = 0; x < 2 ** z; x++) {
                for (let y = 0; y < 2 ** z; y++) {
                    for (const { cell, lat, err, inCanvas } of cellErrors(projection, { x, y, z })) {
                        cells++;
                        assert.ok(err <= limit, `z${z} tile ${x},${y} cel ${cell.x},${cell.y} (${lat.toFixed(1)}°): ${err.toFixed(2)} doelpixels ernaast`);
                        assert.ok(inCanvas, `z${z} tile ${x},${y} cel ${cell.x},${cell.y} (${lat.toFixed(1)}°): wijst buiten de bron`);
                    }
                }
            }
        }
        assert.ok(cells > 1000, `${cells} cellen getoetst`);
    });
}

for (const [name, projection] of [['polar_north', polarNorth], ['polar_south', polarSouth]]) {
    test(`${name}: de tile op de pool heeft een plan, de naad kost niet de hele wereldbreedte aan bronnen`, () => {
        //zoom 3: de pool ligt op pixel (1024, 1024), de hoek van de tiles 3/4; de naad (180°) loopt bij noord
        //omhoog (tiles y 2), bij zuid omlaag (tiles y 5)
        const pole = planTile({ projection, coords: { x: 4, y: 4, z: 3 } });
        assert.ok(pole && pole.cells.length >= 256, 'alle cellen, sommige in vieren');
        assert.equal(pole.cells.reduce((sum, c) => sum + c.size * c.size, 0), 256 * 256, 'de cellen dekken de tile precies');
        assert.ok(pole.sources.length <= 16);
        const seam = planTile({ projection, coords: { x: 4, y: projection.pole > 0 ? 2 : 5, z: 3 } });
        assert.ok(seam.columns <= 3, `${seam.columns} kolommen voor een tile op de naad`);
        assert.ok(seam.sources.every((s) => s.fx >= 0 && s.fx < 2 ** s.z));
        //de rand: de andere pool wijst in de rand onder (noord) of boven (zuid) de bron
        const rim = planTile({ projection, coords: { x: 4, y: projection.pole > 0 ? 7 : 0, z: 3 } });
        const area = rim.cells.reduce((sum, c) => sum + c.size * c.size, 0);
        assert.ok(rim.cells.length > 0 && area < 256 * 256, `${area} van de tile bedekt`);
    });

    test(`${name}: de wereldrand is de cirkel van de andere pool`, () => {
        //zoom 3: stap 5°, 72 punten op een straal van 1024 px rond de hoek van tile 4,4
        const rim = worldOutline(projection, { x: 4, y: 4, z: 3 });
        assert.equal(rim.length, 72);
        for (const [px, py] of rim) assert.ok(Math.abs(Math.hypot(px, py) - 1024) < 1e-6, `straal ${Math.hypot(px, py)}`);
    });
}
