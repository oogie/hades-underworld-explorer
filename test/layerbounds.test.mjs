// De layer-meetkunde, verdeeld over drie modules. Ze worden hier tot één naamruimte
// samengevoegd.
import * as sphere from '../src/shared/geo/sphere.js';
import * as anti from '../src/shared/geo/antimeridian.js';
import * as bounds from '../src/shared/geo/layerbounds.js';

const G = {...sphere, ...anti, ...bounds};

let fails = 0;
const f = (n) => n.toFixed(4);
const check = (msg, cond) => {
    console.log((cond ? '  ok   ' : ' FAIL  ') + msg);
    if (!cond) fails++;
};

// --- heen en weer omrekenen sluit rond, ook vlak bij de pool
const fr = G.makeFrame(12, 45, 30);
for (const [lng, lat] of [[12, 45], [0, 0], [-70, -33], [150, 61], [12, 89], [-179, -85]]) {
    const r = G.toRotated(fr, lng, lat);
    const back = G.fromRotated(fr, r.x, r.y);
    check(`roundtrip ${lng},${lat}`,
        Math.abs(back.lng - lng) < 1e-9 && Math.abs(back.lat - lat) < 1e-9);
}

// --- het middelpunt landt exact op de oorsprong
const o = G.toRotated(fr, 12, 45);
check('middelpunt -> (0,0)', Math.abs(o.x) < 1e-12 && Math.abs(o.y) < 1e-12);

// --- op de evenaar zonder rotatie is het een echte rechthoek
const fe = G.makeFrame(0, 0, 0);
check('op de evenaar exact rechthoekig',
    G.corners(fe, 20, 10).every((c) =>
        Math.abs(Math.abs(c.lng) - 20) < 1e-9 && Math.abs(Math.abs(c.lat) - 10) < 1e-9));

// --- ijkwaarden op 45N (met de hand doorgerekend)
const f45 = G.makeFrame(0, 45, 0);
const c45 = G.corners(f45, 20, 10);
console.log('\n  hoekpunten 45N, 40x20 graden:');
c45.forEach((c) => console.log(`     lng ${f(c.lng)}   lat ${f(c.lat)}`));
check('rechtsboven = 32.36 / 51.00',
    Math.abs(c45[2].lng - 32.3595) < 1e-3 && Math.abs(c45[2].lat - 51.0009) < 1e-3);
check('rechtsonder = 23.43 / 32.11',
    Math.abs(c45[1].lng - 23.4322) < 1e-3 && Math.abs(c45[1].lat - 32.1123) < 1e-3);
check('gemiddelde hoekbreedte wijkt af van het middelpunt',
    Math.abs((c45[1].lat + c45[2].lat) / 2 - 45) > 3);

// --- een hoekpunt terugvoeren geeft de oorspronkelijke afmetingen
const d = G.dragCorner(f45, c45[2].lng, c45[2].lat);
check(`dragCorner reproduceert a=20 b=10 (kreeg ${f(d.a)}, ${f(d.b)})`,
    Math.abs(d.a - 20) < 1e-9 && Math.abs(d.b - 10) < 1e-9);

// --- zijgreep verandert maar een afmeting
const mids = G.edgeMidpoints(f45, 20, 10);
const de = G.dragEdge(f45, 0, mids[0].lng, mids[0].lat);
check('dragEdge rechts geeft alleen a', de.a !== undefined && de.b === undefined
    && Math.abs(de.a - 20) < 1e-9);
const dn = G.dragEdge(f45, 1, mids[1].lng, mids[1].lat);
check('dragEdge boven geeft alleen b', dn.b !== undefined && dn.a === undefined
    && Math.abs(dn.b - 10) < 1e-9);

// --- midden van de bovenrand ligt wel exact b graden noordelijker
const top = G.fromRotated(f45, 0, 10);
check(`midden bovenrand = 55N (kreeg ${f(top.lat)})`, Math.abs(top.lat - 55) < 1e-9);

// --- rotatiegreep: vastpakken en meteen loslaten mag niets veranderen, ongeacht
//     waar precies je hem vastpakt (de greep zweeft immers buiten de hoek)
for (const rot of [0, 25, -40, 90]) {
    const fx = G.makeFrame(10, 45, rot);
    for (const [dlng, dlat] of [[0, 0], [3, -2], [-1, 5]]) {
        const anchor = G.anchorCorner(fx, 20, 10);
        const grabAt = {lng: anchor.lng + dlng, lat: anchor.lat + dlat};
        const grab = G.rotationGrab(fx, grabAt.lng, grabAt.lat);
        const got = G.rotationFrom(fx, grab, grabAt.lng, grabAt.lat);
        check(`rotatie stabiel bij ${rot} graden, greep +${dlng}/${dlat} (kreeg ${f(got)})`,
            Math.abs(G.normalizeAngle(got - rot)) < 1e-9);
    }
}

// --- rotatie draait de goede kant op en met de juiste grootte: de greep naar de
//     plek slepen waar de hoek bij r+delta zou liggen moet r+delta opleveren
for (const [start, delta] of [[0, 10], [0, -25], [30, 40], [-70, 15]]) {
    const from = G.makeFrame(10, 45, start);
    const grabAt = G.anchorCorner(from, 20, 10);
    check('snapRotation rondt op 15° af en houdt -180..180', G.snapRotation(38) === 45 && G.snapRotation(-7.4) === 0 && G.snapRotation(178) === 180 && G.snapRotation(-178) === 180 && G.snapRotation(100, 90) === 90);
    const sp = G.snapPatch({ lat: 45.4, lng: -179.7, a: 12.3, b: 4.8 });
    check('snapPatch: middelpunt en 2a/2b op hele graden', sp.lat === 45 && sp.lng === 180 && sp.a === 12.5 && sp.b === 5
        && G.snapPatch({ a: 180 }).a === 180 && G.snapPatch({ b: 0.1 }).b === 0.5);
    const sp5 = G.snapPatch({ lat: 47, lng: 12.4, a: 12.3, b: 0.3 }, 5);
    check('snapPatch met stap 5: middelpunt en maten op vijftallen, minstens één stap', sp5.lat === 45 && sp5.lng === 10 && sp5.a === 12.5 && sp5.b === 2.5);
    const sph = G.snapPatch({ lat: 47.3, lng: 12.4 }, 0.5);
    check('snapPatch met stap 0.5', sph.lat === 47.5 && sph.lng === 12.5);
    check('snapStep: 10° bij zoom 2, dan 5, 2, 1 (zoom 5 en 6), 0.5 bij 7, 0.25 vanaf 8', [1, 2, 2.4, 3, 4, 5, 6, 7, 8, 12].map((z) => G.snapStep(z)).join() === '10,10,10,5,2,1,1,0.5,0.25,0.25');
    const grab = G.rotationGrab(from, grabAt.lng, grabAt.lat);
    const target = G.anchorCorner(G.makeFrame(10, 45, start + delta), 20, 10);
    const got = G.rotationFrom(from, grab, target.lng, target.lat);
    check(`rotatie ${start} + ${delta} -> ${G.normalizeAngle(start + delta)} (kreeg ${f(got)})`,
        Math.abs(G.normalizeAngle(got - start - delta)) < 1e-9);
}

// --- rotatie is een starre draaiing van de vorm
const D = Math.PI / 180;
const rotX = (p, r) => {
    const c = Math.cos(r * D), s = Math.sin(r * D);
    return [p[0], c * p[1] - s * p[2], s * p[1] + c * p[2]];
};
const uv = (lng, lat) => [
    Math.cos(lat * D) * Math.cos(lng * D),
    Math.cos(lat * D) * Math.sin(lng * D),
    Math.sin(lat * D),
];
for (const r of [15, 45, 90, -60]) {
    const base = G.corners(G.makeFrame(0, 0, 0), 20, 10);
    const rot = G.corners(G.makeFrame(0, 0, r), 20, 10);
    check(`rotatie ${r} graden is een starre draaiing`, base.every((p, i) => {
        const q = rotX(uv(p.lng, p.lat), r);
        const t = uv(rot[i].lng, rot[i].lat);
        return Math.abs(q[0] - t[0]) < 1e-12 && Math.abs(q[1] - t[1]) < 1e-12
            && Math.abs(q[2] - t[2]) < 1e-12;
    }));
}

// --- omtrek: gesloten en zonder sprong over de datumgrens
const ol = G.outline(G.makeFrame(178, 20, 15), 20, 10, 24);
check('omtrek is gesloten',
    Math.abs(ol[0].lat - ol[ol.length - 1].lat) < 1e-12
    && Math.abs(ol[0].lng - ol[ol.length - 1].lng) < 1e-12);
check('omtrek springt niet over de datumgrens',
    ol.every((p, i) => i === 0 || Math.abs(p.lng - ol[i - 1].lng) < 180));

// --- bij de datumgrens moeten grepen en omtrek aan dezelfde kant blijven
const fdl = G.makeFrame(178, 20, 15);
const near = (p) => Math.abs(p.lng - 178) < 180;
check('hoekgrepen blijven bij het middelpunt', G.corners(fdl, 20, 10).every(near));
check('zijgrepen blijven bij het middelpunt', G.edgeMidpoints(fdl, 20, 10).every(near));
check("ankerhoek blijft bij het middelpunt", near(G.anchorCorner(fdl, 20, 10)));

// --- de richting waarin een greep naar buiten wijst. Vanuit het middelpunt is die bij
//     een vak dat de bol rond loopt niet te bepalen: de greep ligt er dan 180 graden
//     vandaan en beide kanten zijn even ver. De richting wordt daarom van vlakbij
//     bepaald en moet vloeiend meedraaien met de rotatie.
const outward = (frame, a, b) => {
    const corner = G.anchorCorner(frame, a, b);
    const inset = G.anchorInset(frame, a, b);
    return Math.atan2(corner.lat - inset.lat, corner.lng - inset.lng) * 180 / Math.PI;
};
let biggestTurn = 0;
let sameWorld = true;
let previous = null;
for (let rot = -20; rot <= 20; rot += 0.5) {
    const frame = G.makeFrame(50.69, 1.01, rot);
    const corner = G.anchorCorner(frame, 180, 106.74 / 2);
    const inset = G.anchorInset(frame, 180, 106.74 / 2);
    if (Math.abs(corner.lng - inset.lng) >= 180) sameWorld = false;

    const now = outward(frame, 180, 106.74 / 2);
    if (previous !== null) {
        biggestTurn = Math.max(biggestTurn, Math.abs(G.normalizeAngle(now - previous)));
    }
    previous = now;
}
check('greep en binnenpunt liggen altijd in dezelfde wereld', sameWorld);
check(`buitenrichting draait vloeiend mee, geen omklap (grootste stap ${f(biggestTurn)} graden)`,
    biggestTurn < 20);

// ook bij een klein vak moet er richting overblijven: het binnenpunt mag niet met de
// greep samenvallen
const tiny = G.makeFrame(10, 45, 20);
const tinyCorner = G.anchorCorner(tiny, G.LIMITS.minHalf, G.LIMITS.minHalf);
const tinyInset = G.anchorInset(tiny, G.LIMITS.minHalf, G.LIMITS.minHalf);
check('bij het kleinste vak liggen greep en binnenpunt nog uit elkaar',
    Math.hypot(tinyCorner.lat - tinyInset.lat, tinyCorner.lng - tinyInset.lng) > 0);

// de insets volgen dezelfde volgorde als de grepen waar ze bij horen
const fin = G.makeFrame(10, 45, 25);
check('elke hoekgreep heeft een binnenpunt in dezelfde wereld',
    G.cornerInsets(fin, 20, 10).every((p, i) =>
        Math.abs(p.lng - G.corners(fin, 20, 10)[i].lng) < 180));
check('elke zijgreep heeft een binnenpunt in dezelfde wereld',
    G.edgeInsets(fin, 20, 10).every((p, i) =>
        Math.abs(p.lng - G.edgeMidpoints(fin, 20, 10)[i].lng) < 180));
check('omtrek blijft bij het middelpunt', G.outline(fdl, 20, 10, 24).every(near));
console.log(`\n  bij lng 178: hoekpunten op lng ` +
    G.corners(fdl, 20, 10).map((c) => f(c.lng)).join(', '));

// --- knippen op de datumlijn
const inWorld = (p) => p.lng >= -180.000001 && p.lng <= 180.000001;
const onSeam = (p) => Math.abs(Math.abs(p.lng) - 180) < 1e-6;

// de clip verwacht een echte polygoon, dus zonder het herhaalde sluitpunt
const closedRing = (frame, a, b) => G.outline(frame, a, b, 24).slice(0, -1);

// een gebied dat de datumlijn niet raakt blijft een enkel stuk
const plain = closedRing(G.makeFrame(10, 45, 0), 20, 10);
const plainPieces = G.clipRingToWorlds(plain);
check('gebied zonder datumlijn blijft een stuk', plainPieces.length === 1);
check('dat stuk is onveranderd', plainPieces[0].length === plain.length
    && plainPieces[0].every(inWorld));

// een gebied dat er wel overheen valt wordt in tweeen geknipt
const seamRing = closedRing(G.makeFrame(178, 20, 0), 20, 10);
const seamPieces = G.clipRingToWorlds(seamRing);
check(`gebied over de datumlijn geeft twee stukken (kreeg ${seamPieces.length})`,
    seamPieces.length === 2);
check('alle punten liggen binnen -180..180', seamPieces.every((s) => s.every(inWorld)));
// anders dan bij een padknip is elk stuk al een gesloten polygoon: het is langs de
// datumlijn dichtgemaakt, dus daar liggen twee verse hoekpunten op
check('elk stuk is langs de datumlijn dichtgemaakt',
    seamPieces.every((s) => s.filter(onSeam).length >= 2));
check('de twee stukken liggen aan weerszijden',
    seamPieces.some((s) => s.every((p) => p.lng >= 0))
    && seamPieces.some((s) => s.every((p) => p.lng <= 0)));
check('elk stuk heeft genoeg punten om te vullen',
    seamPieces.every((s) => s.length >= 3));
check('er gaan geen punten verloren',
    seamPieces.reduce((n, s) => n + s.length, 0) >= seamRing.length);
console.log(`\n  over de datumlijn: stukken van ${seamPieces.map((s) => s.length).join(' en ')} punten`);

// ook bij de andere kant van de naad, en bij een gedraaid gebied
for (const [lng, rot] of [[-178, 0], [180, 0], [176, 35], [-175, -50]]) {
    const parts = G.clipRingToWorlds(closedRing(G.makeFrame(lng, 30, rot), 18, 9));
    check(`lng ${lng}, rotatie ${rot}: ${parts.length} stuk(ken), alles binnen de wereld`,
        parts.length >= 1 && parts.every((s) => s.every(inWorld) && s.length >= 3));
}

// --- het getekende vlak moet exact het echte gebied zijn
//     Waarheid: een punt hoort erbij als zijn geroteerde coordinaten binnen het vak
//     vallen. Getekend: valt het punt binnen een van de polygoonstukken. Die twee
//     moeten overal gelijk zijn, ook over de datumlijn en rond de polen.
function inPolygon(pt, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const yi = ring[i].lat, xi = ring[i].lng;
        const yj = ring[j].lat, xj = ring[j].lng;
        if ((yi > pt.lat) !== (yj > pt.lat)
            && pt.lng < ((xj - xi) * (pt.lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

// een vlak is [buitenring, ...gaten]; even-odd, net als wat Leaflet tekent
const inShape = (pt, rings) => rings.reduce((v, r) => v !== inPolygon(pt, r), false);

// ligt het punt in een van de vlakken?
const inFill = (pt, shapes) => shapes.some((s) => inShape(pt, s));

function areaMatches(label, frame, a, b) {
    const shapes = G.fillPieces(frame, a, b, 48);
    let tested = 0, wrong = 0;

    for (let lat = -89; lat <= 89; lat += 1.5) {
        for (let lng = -179; lng <= 179; lng += 1.5) {
            const r = G.toRotated(frame, lng, lat);
            const dx = Math.abs(r.x) - a;
            const dy = Math.abs(r.y) - b;
            // punten vlak op de rand overslaan: daar is discretisatie onvermijdelijk
            if (Math.abs(dx) < 1 || Math.abs(dy) < 1) continue;
            tested++;
            if ((dx < 0 && dy < 0) !== inFill({lat, lng}, shapes)) wrong++;
        }
    }

    check(`${label}: ${shapes.length} vlak(ken), ${wrong}/${tested} punten fout`, wrong === 0);
}

areaMatches('gewoon gebied', G.makeFrame(10, 45, 0), 20, 10);
areaMatches('over de datumlijn', G.makeFrame(178, 20, 0), 20, 10);
areaMatches('gedraaid gebied', G.makeFrame(-100, 30, 35), 18, 9);
areaMatches('noordpool omsloten', G.makeFrame(0, 80, 0), 20, 20);
areaMatches('noordpool omsloten en gedraaid', G.makeFrame(40, 75, 55), 25, 25);
areaMatches('zuidpool omsloten', G.makeFrame(0, -80, 0), 20, 20);

// --- brede vakken waarvan de omtrek de datumlijn meer dan eens kruist. De poolkap
//     moet dan in het echte vlak belanden en niet in de flintertjes aan weerszijden
//     van de lijn, anders komt de vulling binnenstebuiten. Tegelijk scheert hier een
//     rand op een halve graad langs de pool, waar een gelijkmatige bemonstering een
//     koorde van 150 graden lengte zou overhouden.
areaMatches('breed vak, drie datumlijn-kruisingen',
    G.makeFrame(97.73, 0.70, 8.56), 178.00 / 2, 174.55 / 2);
areaMatches('breed vak, sterk gedraaid',
    G.makeFrame(143.44, 1.40, 163.86), 178.00 / 2, 148.07 / 2);

// --- vakken breder dan een halve bol, waar beide polen erbinnen kunnen vallen. De
//     omtrek windt dan niet rond maar sluit, en het gebied ligt er juist buiten:
//     de hele kaart is de buitenring en de omtrek is het gat.
areaMatches('beide polen binnen', G.makeFrame(20, 10, 30), 280 / 2, 140 / 2);
areaMatches('beide polen binnen, bijna de hele bol', G.makeFrame(-100, -45, 120), 358 / 2, 178 / 2);
areaMatches('beide polen binnen, over de datumlijn', G.makeFrame(178, 5, 70), 320 / 2, 120 / 2);
// breed maar te laag: de polen vallen er nog buiten, dus geen gat
areaMatches('breed en laag, geen pool binnen', G.makeFrame(20, 10, 30), 358 / 2, 20 / 2);

// --- de bol helemaal rond: geen vierhoek meer maar een band om de gekantelde
//     evenaar, met twee losse kleincirkels als rand. Altijd de hele kaart min de
//     twee kappen erbuiten -- of die kappen nu een pool bevatten of niet.
areaMatches('360 rond, band om de evenaar', G.makeFrame(0, 0, 0), 180, 40 / 2);
areaMatches('360 rond, gekanteld', G.makeFrame(20, 10, 30), 180, 60 / 2);
areaMatches('360 rond, over de datumlijn', G.makeFrame(178, 5, 70), 180, 80 / 2);
areaMatches('360 rond, sterk gekanteld', G.makeFrame(-100, -45, 120), 180, 20 / 2);
// zo hoog dat beide polen in de band vallen: dan winden de kaprandjes niet
areaMatches('360 rond, polen in de band', G.makeFrame(20, 10, 30), 180, 170 / 2);

const full = G.fillPieces(G.makeFrame(20, 10, 30), 180, 60 / 2, 48);
check(`360 rond geeft een vlak met gaten (kreeg ${full.length} vlak(ken) `
    + `van ${full.map((s) => s.length).join('+')} ring(en))`,
    full.length === 1 && full[0].length > 2);
check('360 rond: het middelpunt valt in de band', inFill({lat: 10, lng: 20}, full));
check('360 rond: een punt in de kap blijft leeg', (() => {
    const f = G.makeFrame(20, 10, 30);
    return !inFill(G.fromRotated(f, 90, 40), full);   // ruim voorbij b = 30
})());
check('360 rond: de rand is twee losse cirkels, geen vierhoek',
    G.outlinePieces(G.makeFrame(0, 0, 0), 180, 20, 24).length >= 2);
// een band die de hele kaart rond loopt heeft op elke lengtegraad vulling
check('360 rond: op elke lengtegraad ligt vulling', (() => {
    const f = G.makeFrame(20, 10, 30);
    const shapes = G.fillPieces(f, 180, 60 / 2, 48);
    for (let lng = -179; lng <= 179; lng += 7) {
        let raak = false;
        for (let lat = -89; lat <= 89 && !raak; lat += 0.5) {
            if (inFill({lat, lng}, shapes)) raak = true;
        }
        if (!raak) return false;
    }
    return true;
})());

// --- de klikzone naar 360: de halve breedte haalt 180 alleen exact op de antipode,
//     dus vlak ervoor klikt hij door
const fsnap = G.makeFrame(20, 10, 30);
const widthAt = (x) => {
    const p = G.fromRotated(fsnap, x, -20);
    return 2 * G.dragCorner(fsnap, p.lng, p.lat).a;
};
check(`greep op x=170 geeft 340 graden (kreeg ${f(widthAt(170))})`,
    Math.abs(widthAt(170) - 340) < 1e-6);
check(`greep op x=179.2 blijft eronder: 358.4 graden (kreeg ${f(widthAt(179.2))})`,
    Math.abs(widthAt(179.2) - 358.4) < 1e-6);
check(`greep op x=179.6 klikt door naar 360 (kreeg ${f(widthAt(179.6))})`,
    Math.abs(widthAt(179.6) - 360) < 1e-6);
check(`greep op de antipode geeft 360 (kreeg ${f(widthAt(180))})`,
    Math.abs(widthAt(180) - 360) < 1e-6);

const bothPoles = G.fillPieces(G.makeFrame(20, 10, 30), 280 / 2, 140 / 2, 48);
check(`beide polen binnen geeft een vlak met gaten (kreeg ${bothPoles.length} vlak(ken) `
    + `van ${bothPoles.map((s) => s.length).join('+')} ring(en))`,
    bothPoles.length === 1 && bothPoles[0].length > 1);
check('het middelpunt valt in de vulling', inFill({lat: 10, lng: 20}, bothPoles));
check('een punt net buiten het vak blijft leeg', (() => {
    const f = G.makeFrame(20, 10, 30);
    const out = G.fromRotated(f, 175, 0);   // net voorbij de zijrand op a = 140
    return !inFill(out, bothPoles);
})());

// --- een pool die nog nipt buiten het gebied valt. De omtrek loopt dan met rechte
//     koorden vlak langs de pool en windt daardoor toch een volle 360 graden rond;
//     zonder poolkap slaat de vulling binnenstebuiten. Bewust op 24 stappen getoetst:
//     bij een fijnere resolutie krimpt het foute bandje en valt deze invoer niet
//     meer op. (window 45 10 77.02 68.99 36.77 / -gp 10 45 53.2273 -wi 1 -38.51 -34.49 38.51 34.49)
const graze = G.makeFrame(10, 45, 36.77);
const grazeShapes = G.fillPieces(graze, 38.51, 34.495, 24);
check('pool nipt buiten het gebied: middelpunt wordt toch gevuld',
    inFill({lat: 45, lng: 10}, grazeShapes));
check('pool nipt buiten het gebied: een punt ver erbuiten blijft leeg',
    !inFill({lat: 60, lng: -123}, grazeShapes));

// --- vulling en rand zijn gescheiden: de sluitnaad rond een omsloten pool moet
//     wel meevullen maar mag niet als lijn meegetekend worden
const fpole = G.makeFrame(0, 80, 0);
const atPole = (p) => Math.abs(Math.abs(p.lat) - 90) < 1e-9;

const bareRing = G.outline(fpole, 20, 20, 24);
check('rand rond een pool sluit niet (windt 360 graden rond)',
    Math.abs(bareRing[bareRing.length - 1].lng - bareRing[0].lng - 360) < 1e-6);
check('rand rond een pool raakt de pool zelf niet', !bareRing.some(atPole));

check('vulling rond een pool bevat wel de poolkap',
    G.fillPieces(fpole, 20, 20, 24).some((s) => s.some((r) => r.some(atPole))));
check('randlijn rond een pool bevat de kap juist niet',
    !G.outlinePieces(fpole, 20, 20, 24).some((s) => s.some(atPole)));

// de randlijn mag ook geen segment hebben dat pal over een meridiaan terugloopt:
// dat is als naad zichtbaar
const borderParts = G.outlinePieces(fpole, 20, 20, 48);
check('randlijn heeft geen verticale naad', borderParts.every((s) =>
    s.every((p, i) => i === 0
        || Math.abs(p.lng - s[i - 1].lng) > 1e-9
        || Math.abs(p.lat - s[i - 1].lat) < 1e-9)));

check('pooldetectie: gewoon gebied heeft geen pool',
    G.enclosedPole(G.makeFrame(10, 45, 0), 20, 10) === 0);
check('pooldetectie: noordpool',
    G.enclosedPole(G.makeFrame(0, 80, 0), 20, 20) === 90);
check('pooldetectie: zuidpool',
    G.enclosedPole(G.makeFrame(0, -80, 0), 20, 20) === -90);

// --- de dikke bovenrand: hoort op de rand van het gebied te liggen, aan de kant
//     die in het plaatje bovenaan komt (hoogste geroteerde breedtegraad)
const ftop = G.makeFrame(10, 45, 25);
const tline = G.topEdge(ftop, 20, 10, 24);
// n is een grofraster: waar de lengtegraad hard loopt komen er punten bij
check('bovenrand heeft minstens n+1 punten', tline.length >= 25);
check('bovenrand ligt op de rand van het vak', tline.every((p) => {
    const r = G.toRotated(ftop, p.lng, p.lat);
    return Math.abs(r.y - 10) < 1e-9 && Math.abs(r.x) <= 20 + 1e-9;
}));
const tlast = tline[tline.length - 1];
check('bovenrand loopt van hoek tot hoek',
    Math.abs(G.toRotated(ftop, tline[0].lng, tline[0].lat).x + 20) < 1e-9
    && Math.abs(G.toRotated(ftop, tlast.lng, tlast.lat).x - 20) < 1e-9);

// hij hoort samen te vallen met de bovenrand van de omtrek zelf
const oring = G.outline(ftop, 20, 10, 24);
check('bovenrand valt samen met de omtrek',
    tline.every((p) => oring.some((q) =>
        Math.abs(q.lat - p.lat) < 1e-9 && Math.abs(q.lng - p.lng) < 1e-9)));

// een open lijn mag bij het knippen niet rondgesloten worden
const seamTop = G.topEdge(G.makeFrame(178, 20, 0), 20, 10, 24);
const seamParts = G.splitLineAtAntimeridian(seamTop);
check(`bovenrand over de datumlijn wordt geknipt (${seamParts.length} stukken)`,
    seamParts.length === 2);
check('geknipte bovenrand blijft binnen de wereld',
    seamParts.every((s) => s.every(inWorld) && s.length >= 2));
check('geknipte bovenrand verliest geen punten',
    seamParts.reduce((n, s) => n + s.length, 0) === seamTop.length + 2);
check('open lijn zonder datumlijn blijft een stuk',
    G.splitLineAtAntimeridian(tline).length === 1);

// Een regionaal sessiemodel krijgt bij activatie een layer-vak dat volledig
// binnen zijn conservatieve geografische dekking ligt.
const eurCoverage = {x1: 20.593722, y1: 31.868431, x2: 43.580041, y2: 43.663032};
const fitted = G.fitModelWithinBounds(eurCoverage);
const fittedOutline = G.outline(G.makeFrame(fitted.lng, fitted.lat, fitted.rotation), fitted.a, fitted.b, 16);
check('regionaal sessiemodel krijgt een passend layer-vak', fittedOutline.every((point) =>
    point.lng >= eurCoverage.x1 && point.lng <= eurCoverage.x2 &&
    point.lat >= eurCoverage.y1 && point.lat <= eurCoverage.y2));

console.log(fails === 0 ? '\nALLE TESTS OK' : `\n${fails} TEST(S) GEFAALD`);
process.exit(fails === 0 ? 0 : 1);
