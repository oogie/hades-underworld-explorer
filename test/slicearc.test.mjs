// De slice-meetkunde: de twee punten van '-p x1 y1 x2 y2', die begin- en eindpunt
// van de grootcirkelboog vastleggen (README_tomo_slice_options).
//
// De ijkwaarden hieronder komen uit P's eigen gc_section, dat tomo_slice gebruikt
// om '-p' om te rekenen naar (beginpunt, azimut, booglengte).

import * as sphere from '../src/shared/geo/sphere.js';
import * as arcs from '../src/shared/geo/slicearc.js';

let fails = 0;
const f = (n) => n.toFixed(4);
const check = (msg, cond) => {
    console.log((cond ? '  ok   ' : ' FAIL  ') + msg);
    if (!cond) fails++;
};

const near = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
const angleNear = (a, b, eps = 1e-9) => Math.abs(sphere.normalizeAngle(a - b)) < eps;
const samePoint = (p, q, eps = 1e-9) =>
    near(p.lat, q.lat, eps) && angleNear(p.lng, q.lng, eps);

// een voorbeeld in de Egeïsche Zee, als -p in plaats van -a
const model = {p1: {lat: 38.5, lng: 20}, p2: {lat: 34, lng: 26.5}};
const arc = arcs.makeArc(model);


// --- de boog loopt van p1 naar p2, en de eindpunten liggen er exact op
check(`azimut = azimut p1 -> p2 (${f(arc.azimuth)})`,
    angleNear(arc.azimuth, sphere.bearing(20, 38.5, 26.5, 34)));
check(`booglengte = hoekafstand p1 -> p2 (${f(arc.length)} graden)`,
    near(arc.length, sphere.angularDistance(20, 38.5, 26.5, 34)));
check('at(0) is p1', samePoint(arcs.at(arc, 0), model.p1));
check('at(lengte) is p2', samePoint(arcs.at(arc, arc.length), model.p2));

// --- terugrekenen: op de boog is de afstand ernaast nul, en x is de booglengte
const back = arcs.project(arc, model.p2.lng, model.p2.lat);
check('p2 teruggerekend: y = 0', near(back.y, 0, 1e-9));
check('p2 teruggerekend: x = lengte', near(back.x, arc.length, 1e-9));

check('elk punt van het getekende deel ligt op de boog',
    arcs.segment(arc, 0, arc.length, 40).every((p) =>
        near(arcs.project(arc, p.lng, p.lat).y, 0, 1e-9)));


// --- ijking tegen P zelf: 'gc_section -p 20 38.5 26.5 34 0 0' geeft
//     20.00 38.50 128.68 6.91 als beginpunt, azimut en booglengte
check(`azimut komt overeen met gc_section (${f(arc.azimuth)} tegen 128.68)`,
    near(arc.azimuth, 128.68, 5e-3));
check(`booglengte komt overeen met gc_section (${f(arc.length)} tegen 6.91)`,
    near(arc.length, 6.91, 5e-3));


// --- grepen liggen op de plekken die ze voorstellen
const pos = arcs.handlePositions(arc);
check('greep begin ligt op p1', samePoint(pos.start, model.p1, 1e-9));
check('greep eind ligt op p2', samePoint(pos.end, model.p2, 1e-9));
check('greep midden ligt halverwege',
    near(arcs.project(arc, pos.center.lng, pos.center.lat).x, arc.length / 2, 1e-9));


// --- een eindpunt slepen laat het andere punt staan
const dragged = arcs.dragEndpoint(model, 'end', 30, 30);
check('slepen van het eind schrijft alleen p2',
    dragged.p2 !== undefined && dragged.p1 === undefined);
check('gesleept eindpunt landt onder de muis',
    samePoint(dragged.p2, {lat: 30, lng: 30}, 1e-9));
check('slepen van het begin laat p2 staan',
    arcs.dragEndpoint(model, 'start', 18, 40).p1 !== undefined);

// buiten de grens wordt teruggetrokken langs dezelfde richting. Het doelpunt ligt
// vlak bij het antipode van p1, dus ruim voorbij de grens van 179 graden.
const target = {lat: -38, lng: -160};
const far = arcs.dragEndpoint(model, 'end', target.lng, target.lat);
const farArc = arcs.makeArc({...model, p2: far.p2});
check(`doelpunt ligt echt te ver (${f(sphere.angularDistance(20, 38.5, target.lng, target.lat))} graden)`,
    sphere.angularDistance(20, 38.5, target.lng, target.lat) > arcs.LIMITS.maxLength);
check(`te lange doorsnede wordt begrensd op ${arcs.LIMITS.maxLength} graden `
    + `(kreeg ${f(farArc.length)})`, near(farArc.length, arcs.LIMITS.maxLength, 1e-9));
check('de aangewezen richting blijft daarbij behouden',
    angleNear(farArc.azimuth, sphere.bearing(20, 38.5, target.lng, target.lat), 1e-8));

const tiny = arcs.dragEndpoint(model, 'end', 20.001, 38.5001);
check(`te korte doorsnede wordt opgerekt tot ${arcs.LIMITS.minLength} graden`,
    near(arcs.makeArc({...model, p2: tiny.p2}).length, arcs.LIMITS.minLength, 1e-9));


// --- het midden slepen verschuift het geheel
const moved = {...model, ...arcs.dragCenter(model, 15, 45)};
const movedArc = arcs.makeArc(moved);
const movedMid = arcs.at(movedArc, movedArc.length / 2);
check('verschuiven behoudt de booglengte',
    near(movedArc.length, arc.length, 1e-9));
check('het midden landt onder de muis', samePoint(movedMid, {lat: 45, lng: 15}, 1e-9));
check('de azimut halverwege blijft staan',
    angleNear(arcs.midAzimuth(movedArc), arcs.midAzimuth(arc), 1e-8));


// --- omdraaien: dezelfde lijn, andere richting
const flipped = arcs.flip(model);
check('omdraaien wisselt begin en eind',
    samePoint(flipped.p1, model.p2) && samePoint(flipped.p2, model.p1));

const flippedArc = arcs.makeArc(flipped);
check('omdraaien laat de booglengte gelijk',
    near(flippedArc.length, arc.length, 1e-9));
check('omdraaien levert dezelfde uiteinden, omgekeerd',
    samePoint(arcs.at(flippedArc, 0), model.p2, 1e-8)
    && samePoint(arcs.at(flippedArc, flippedArc.length), model.p1, 1e-8));
check(`omdraaien keert de azimut om (${f(arc.azimuth)} -> ${f(flippedArc.azimuth)})`,
    Math.abs(sphere.normalizeAngle(flippedArc.azimuth - arc.azimuth)) > 90);


// --- over de datumlijn moet de lijn in stukken worden geknipt
const inWorld = (p) => p[1] >= -180.000001 && p[1] <= 180.000001;
const seam = arcs.makeArc({p1: {lat: 30, lng: 170}, p2: {lat: 40, lng: -165}});

const seamCore = arcs.linePieces(seam);
check(`doorsnede over de datumlijn wordt geknipt (${seamCore.length} stukken)`,
    seamCore.length === 2);
check('geknipte stukken blijven binnen de wereld',
    seamCore.every((s) => s.every((p) => inWorld([p.lat, p.lng]))));
check('elk stuk heeft genoeg punten om te tekenen',
    seamCore.every((s) => s.length >= 2));

const seamPos = arcs.handlePositions(seam);
check('grepen blijven bij elkaar aan een kant van de naad',
    Math.abs(seamPos.end.lng - seamPos.start.lng) < 180);

// een doorsnede die niet over de naad valt blijft een stuk
check('gewone doorsnede blijft een stuk', arcs.linePieces(arc).length === 1);


console.log(fails === 0 ? '\nALLE TESTS OK' : `\n${fails} TEST(S) GEFAALD`);
process.exit(fails === 0 ? 0 : 1);
