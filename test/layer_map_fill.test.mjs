import test from 'node:test';
import assert from 'node:assert/strict';

import * as G from '../src/shared/geo/layerbounds.js';
import { makeFrame, toRotated } from '../src/shared/geo/sphere.js';
import { densifyMeridians, densifyPoleEdges, clipRingToWorlds } from '../src/shared/geo/antimeridian.js';
import { robinson, mollweide, hammer, winkel3, polarNorth, polarSouth, centred, wrapLng, contains } from '../src/shared/geo/projections.js';

//Een venster uit een bugmelding: bijna de hele bol, één pool erin, over de datumgrens. Wat
//map_tool.polygons met fillPieces doet, geprojecteerd en als evenodd gerasterd, tegen de waarheid
//uit toRotated. Zonder densifyMeridians laat een koorde over de meridiaan 180° (bij middelpunt 90E
//en 270E midden op de kaart) een wig open van ~7% van de kaart.
const WINDOW = { lat: -57.34, lng: 163.1, width: 312.46, height: 109.4, rotation: -37.73 };

function rasterErrors(projection, centre, { lat, lng, width, height, rotation }) {
    const frame = makeFrame(lng, lat, rotation);
    const a = width / 2, b = height / 2;
    const lon0 = wrapLng(centre);
    const proj = centred(projection, lon0);

    //wat map_tool.polygons doet: op een poolkaart alleen de zijden langs een pool verdichten
    let polygons = G.fillPieces(frame, a, b, 24);
    const densify = proj.pole ? densifyPoleEdges : densifyMeridians;
    if (lon0 && !proj.pole) polygons = polygons.flatMap((rings) => rings.flatMap((ring) => clipRingToWorlds(ring, lon0)).map((r) => [r]));
    polygons = polygons.map((rings) => rings.map((ring) => densify([...ring, ring[0]]).slice(0, -1)));
    const rings = polygons.flat().map((ring) => ring.map((p) => proj.forward(p.lat, lon0 + wrapLng(p.lng - lon0))));

    const drawn = (x, y) => {
        let c = false;
        for (const ring of rings) {
            for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const [xi, yi] = ring[i], [xj, yj] = ring[j];
                if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
            }
        }
        return c;
    };
    const W = 180, H = 90;
    let wrong = 0, total = 0;
    for (let j = 0; j < H; j++) {
        for (let i = 0; i < W; i++) {
            const x = (i + 0.5) / W * 2 * proj.bounds[0] - proj.bounds[0];
            const y = proj.bounds[1] - (j + 0.5) / H * 2 * proj.bounds[1];
            if (!contains(proj, x, y)) continue;
            const [plat, plng] = proj.inverse(x, y);
            const r = toRotated(frame, plng, plat);
            total++;
            if ((Math.abs(r.x) <= a && Math.abs(r.y) <= b) !== drawn(x, y)) wrong++;
        }
    }
    return { wrong, total };
}

for (const [name, projection] of [['robinson', robinson], ['mollweide', mollweide], ['hammer', hammer], ['winkel3', winkel3]]) {
    for (const centre of [0, 90, 180, 270]) {
        test(`layer-vulling in ${name} met middelpunt ${centre}E dekt het venster (op de rand na)`, () => {
            const { wrong, total } = rasterErrors(projection, centre, WINDOW);
            assert.ok(wrong <= 5, `${wrong} van ${total} rasterpunten fout`);
        });
    }
}

//op de poolkaarten: het venster van de bugmelding, een vak rond de pool, een vak dat beide polen omsluit
//(de hele kaart min twee kappen) en een gewoon vak zonder pool
const POLAR_WINDOWS = {
    'het venster van de bugmelding': WINDOW,
    'een vak rond de noordpool': { lat: 85, lng: 20, width: 60, height: 40, rotation: 25 },
    'een vak rond de zuidpool over de datumgrens': { lat: -80, lng: 175, width: 50, height: 30, rotation: -60 },
    'een vak met beide polen erin': { lat: 0, lng: 30, width: 70, height: 170, rotation: 10 },
    'een vak zonder pool': { lat: 40, lng: -100, width: 90, height: 50, rotation: 15 },
};
for (const [name, projection] of [['polar_north', polarNorth], ['polar_south', polarSouth]]) {
    for (const [label, window] of Object.entries(POLAR_WINDOWS)) {
        test(`layer-vulling in ${name}: ${label} dekt het venster (op de rand na)`, () => {
            const { wrong, total } = rasterErrors(projection, 0, window);
            assert.ok(wrong <= 8, `${wrong} van ${total} rasterpunten fout`);
        });
    }
}
