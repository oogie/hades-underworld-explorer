// De reeks doorsnedes langs een rechte lijn: middelpunt, hoek met het pad en booglengte
// worden elk apart geinterpoleerd tussen de twee eindprofielen.

import * as sphere from '../src/shared/geo/sphere.js';
import * as arcs from '../src/shared/geo/slicearc.js';
import * as lines from '../src/shared/geo/sliceline.js';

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

const model = {
    a: {p1: {lat: 38.5, lng: 20}, p2: {lat: 34, lng: 26.5}},
    b: {p1: {lat: 36, lng: 29}, p2: {lat: 32, lng: 34}},
    count: 5,
};


// --- ontleden en terugbouwen is rond
const d = lines.describe(model.a);
const rebuilt = lines.fromCenter(d.center, d.azimuth, d.length);
check('describe -> fromCenter geeft dezelfde doorsnede terug',
    samePoint(rebuilt.p1, model.a.p1, 1e-8) && samePoint(rebuilt.p2, model.a.p2, 1e-8));
check('het middelpunt ligt halverwege de boog',
    near(arcs.project(arcs.makeArc(model.a), d.center.lng, d.center.lat).x,
        d.length / 2, 1e-9));


// --- de reeks begint en eindigt op de getekende profielen
const series = lines.interpolate(model);
check(`de reeks heeft ${model.count} doorsnedes`, series.length === model.count);
check('de eerste is exact eindprofiel a',
    samePoint(series[0].p1, model.a.p1, 1e-8)
    && samePoint(series[0].p2, model.a.p2, 1e-8));
check('de laatste is exact eindprofiel b',
    samePoint(series[series.length - 1].p1, model.b.p1, 1e-8)
    && samePoint(series[series.length - 1].p2, model.b.p2, 1e-8));


// --- de drie grootheden lopen gelijkmatig op
const steps = series.map(lines.describe);
const da = lines.describe(model.a);
const db = lines.describe(model.b);

check('de booglengtes lopen lineair van a naar b', steps.every((s, i) => {
    const t = i / (series.length - 1);
    return near(s.length, da.length + t * (db.length - da.length), 1e-8);
}));

const line = lines.path(model);

// de hoek van een doorsnede met het pad: haar azimut min de richting van het pad in haar midden
const pathAngle = (s) => {
    const x = arcs.project(line, s.center.lng, s.center.lat).x;
    const ahead = arcs.at(line, x + 1e-6);
    return sphere.normalizeAngle(s.azimuth - sphere.bearing(s.center.lng, s.center.lat, ahead.lng, ahead.lat));
};
const angleA = pathAngle(da);
const angleB = pathAngle(db);
check(`de hoek met het pad loopt lineair van a naar b (${f(angleA)} -> ${f(angleB)})`, steps.every((s, i) => {
    const t = i / (series.length - 1);
    return angleNear(pathAngle(s), angleA + t * sphere.normalizeAngle(angleB - angleA), 1e-5);
}));
check('de middelpunten liggen op het pad tussen de twee middens',
    steps.every((s) => near(arcs.project(line, s.center.lng, s.center.lat).y, 0, 1e-8)));

check('de middelpunten liggen op gelijke afstanden', steps.every((s, i) => {
    const t = i / (series.length - 1);
    return near(arcs.project(line, s.center.lng, s.center.lat).x, t * line.length, 1e-8);
}));

check(`stapgrootte = pad / (aantal - 1) (${f(lines.stepDegrees(model))} graden)`,
    near(lines.stepDegrees(model), line.length / (model.count - 1), 1e-9));


// --- de azimut draait de korte kant om, ook over noord heen
// Lineair interpoleren van 330 naar 30 zou de wereld rondgaan; met de plotsoftware zelf
// moet daarvoor met de hand 330 -> -30 worden geschreven.
const over = {
    a: lines.fromCenter({lat: 40, lng: 10}, 350, 8),
    b: lines.fromCenter({lat: 42, lng: 16}, 10, 8),
    count: 3,
};
// (ten opzichte van noord niet precies 0: het pad zelf draait een fractie van een graad bij)
const overAz = lines.interpolate(over).map((one) => lines.describe(one).azimuth);
check(`azimut 350 -> 10 gaat via 0, niet via 180 (kreeg ${overAz.map(f).join(', ')})`,
    angleNear(overAz[1], 0, 0.1));

// en dezelfde draaiing de andere kant op
const back = {a: over.b, b: over.a, count: 3};
check('en omgekeerd net zo',
    angleNear(lines.interpolate(back).map((o) => lines.describe(o).azimuth)[1], 0, 0.1));


// --- over de pool: de hoek met het pad telt, niet de azimut vanaf noord
// Een lint van A (oostwaarts, lng 20) naar B (westwaarts, lng -160) over de zuidpool: op de
// kaart liggen beide links-rechts, en elk tussenprofiel hoort loodrecht op het pad te blijven.
// Ten opzichte van noord zou de draaiing 180 graden zijn en zou noord bij de pool omklappen.
const overPole = {
    a: lines.fromCenter({lat: -40, lng: 20}, 90, 40),
    b: lines.fromCenter({lat: -40, lng: -160}, 270, 40),
    count: 9,
};
const poleSw = lines.sweep(overPole);
check(`over de pool draait de hoek met het pad niet (${f(poleSw.angle)}, draaiing ${f(poleSw.turn)})`,
    near(poleSw.angle, -90, 1e-6) && near(poleSw.turn, 0, 1e-6));
// elk eindpunt ligt dan op 20 graden van het pad, aan een vaste kant: p1 links, p2 rechts
const poleLine = lines.path(overPole);
// (het pad loopt zuidwaarts, dus het westelijke begin p1 ligt rechts: y negatief)
check('elk tussenprofiel staat loodrecht op het pad, p1 rechts en p2 links',
    lines.interpolate(overPole).every((one) =>
        near(arcs.project(poleLine, one.p1.lng, one.p1.lat).y, -20, 1e-6)
        && near(arcs.project(poleLine, one.p2.lng, one.p2.lat).y, 20, 1e-6)));

// langs de pool: A oost, B west, het pad
// scheert op een paar graden langs de zuidpool. De omhullenden horen gladde lijnen te zijn, geen
// waaier die om de pool heen zwiept.
const alongPole = {
    a: {p1: {lat: -34.59, lng: -8.88}, p2: {lat: -32.04, lng: 41.18}},
    b: {p1: {lat: -37.46, lng: -156.8}, p2: {lat: -38.65, lng: 149.78}},
    count: 9,
};
const alongEdges = lines.edgePieces(alongPole);
const biggestStep = (pieces) => Math.max(...pieces.flat().slice(1).map((p, i) => {
    const q = pieces.flat()[i];
    return sphere.angularDistance(q.lng, q.lat, p.lng, p.lat);
}));
const alongStep = Math.max(biggestStep(alongEdges.start), biggestStep(alongEdges.end));
check(`langs de pool blijven de omhullenden glad (grootste stap ${f(alongStep)} graden)`,
    alongStep < 3);


// --- ongelijke lengtes (tomo_path_slice kent die niet; de app rekent de reeks zelf uit)
const grow = {
    a: lines.fromCenter({lat: 40, lng: 10}, 90, 6),
    b: lines.fromCenter({lat: 40, lng: 30}, 90, 18),
    count: 3,
};
const growLengths = lines.interpolate(grow).map((one) => lines.describe(one).length);
check(`de lengte groeit mee van 6 naar 18 (kreeg ${growLengths.map(f).join(', ')})`,
    near(growLengths[0], 6, 1e-8) && near(growLengths[1], 12, 1e-8)
    && near(growLengths[2], 18, 1e-8));


// --- het aantal blijft binnen wat de knoppen aanbieden
check('aantal 2 geeft alleen de twee eindprofielen',
    lines.interpolate({...model, count: 2}).length === 2);
check('aantal 6 geeft zes doorsnedes',
    lines.interpolate({...model, count: 6}).length === 6);
check('te klein wordt opgetrokken naar 2',
    lines.interpolate({...model, count: 1}).length === lines.LIMITS.minCount);
check('geen bovengrens: 400 blijft 400',
    lines.interpolate({...model, count: 400}).length === 400);


// --- de omhullenden: de lijnen door alle begin- en alle eindpunten
const edges = lines.edgePieces(model);
const flat = (pieces) => pieces.reduce((all, one) => all.concat(one), []);
const edgeStart = flat(edges.start);
const edgeEnd = flat(edges.end);

check('de omhullende begint op het beginpunt van a',
    samePoint(edgeStart[0], model.a.p1, 1e-8)
    && samePoint(edgeEnd[0], model.a.p2, 1e-8));
check('en eindigt op dat van b',
    samePoint(edgeStart[edgeStart.length - 1], model.b.p1, 1e-8)
    && samePoint(edgeEnd[edgeEnd.length - 1], model.b.p2, 1e-8));

// elk punt van de omhullende hoort een eindpunt van een doorsnede te zijn: de
// afstand tot het bijbehorende middelpunt is de halve booglengte daar
const sw = lines.sweep(model);
check('elk punt ligt op het uiteinde van een doorsnede', edgeStart.every((p, i) => {
    const one = lines.profileAt(sw, i / (edgeStart.length - 1));
    return samePoint(p, one.p1, 1e-8);
}));

// hij mag niet meebewegen met het aantal doorsnedes: hij hoort het oppervlak bij
// oneindig veel doorsnedes te tonen
check('de omhullende hangt niet van het aantal doorsnedes af',
    JSON.stringify(lines.edgePieces({...model, count: 2}))
        === JSON.stringify(lines.edgePieces({...model, count: 6})));


// --- tekenen en uitvoer
check('elk profiel levert minstens een stuk om te tekenen',
    lines.profilePieces(series).length >= series.length);
check('het pad levert een stuk op', lines.pathPieces(model).length === 1);


// ---------------------------------------------------------------------------
// De curve-variant
// ---------------------------------------------------------------------------

// controlepunten op de rechte lijn -> de curve is exact die rechte lijn.
const straight = {...model, ...lines.straightControls(model), count: 5};

check('rechte controlepunten geven dezelfde doorsnedes als de lijn-modus',
    lines.interpolate(straight).every((one, i) =>
        samePoint(one.p1, series[i].p1, 1e-5) && samePoint(one.p2, series[i].p2, 1e-5)));
check('de padlengte klopt dan ook met de rechte lijn',
    near(lines.seriesLength(straight), lines.path(model).length, 1e-4));

// een echte curve: controlepunten van de as af trekken
const curved = {
    a: {p1: {lat: 38.5, lng: 20}, p2: {lat: 34, lng: 26.5}},
    b: {p1: {lat: 36, lng: 29}, p2: {lat: 32, lng: 34}},
    c1: {lat: 40, lng: 24},
    c2: {lat: 33, lng: 27},
    count: 5,
};
const cseries = lines.interpolate(curved);

check('de curve-reeks begint exact op eindprofiel a',
    samePoint(cseries[0].p1, curved.a.p1, 1e-6)
    && samePoint(cseries[0].p2, curved.a.p2, 1e-6));
check('en eindigt exact op eindprofiel b',
    samePoint(cseries[cseries.length - 1].p1, curved.b.p1, 1e-6)
    && samePoint(cseries[cseries.length - 1].p2, curved.b.p2, 1e-6));

// het pad buigt echt af: langer dan de rechte verbinding tussen de middens
const chord = sphere.angularDistance(
    lines.describe(curved.a).center.lng, lines.describe(curved.a).center.lat,
    lines.describe(curved.b).center.lng, lines.describe(curved.b).center.lat);
check(`de curve is langer dan de koorde (${f(lines.seriesLength(curved))} > ${f(chord)})`,
    lines.seriesLength(curved) > chord + 1e-6);

// de middelpunten liggen op gelijke *booglengte* langs de curve. Koorden tussen
// opeenvolgende middens zijn daarvoor geen goede maat (die krimpen in een bocht);
// meet daarom hun positie langs de getekende curve zelf.
const centers = cseries.map((one) => lines.describe(one).center);
const poly = lines.pathPieces(curved).flat();
const polyCum = [0];
for (let i = 1; i < poly.length; i++) {
    polyCum.push(polyCum[i - 1]
        + sphere.angularDistance(poly[i - 1].lng, poly[i - 1].lat, poly[i].lng, poly[i].lat));
}
const total = polyCum[polyCum.length - 1];

const nearestOnPoly = (c) => {
    let best = 0, bd = Infinity;
    poly.forEach((v, i) => {
        const dd = sphere.angularDistance(v.lng, v.lat, c.lng, c.lat);
        if (dd < bd) {bd = dd; best = i;}
    });
    return best;
};
const fracs = centers.map((c) => polyCum[nearestOnPoly(c)] / total);
check(`de middelpunten liggen op gelijke booglengte (${fracs.map(f).join(', ')})`,
    fracs.every((fr, i) => Math.abs(fr - i / (centers.length - 1)) < 5e-3));

// de hoek met het pad interpoleert tussen die van de twee eindprofielen; de richting van
// het pad komt hier uit de getekende curve (120 stukjes), dus de toets is zo grof als die bemonstering
const curveAngle = (one, i) => {
    const d = lines.describe(one);
    const k = Math.min(nearestOnPoly(d.center), poly.length - 2);
    return sphere.normalizeAngle(d.azimuth - sphere.bearing(poly[k].lng, poly[k].lat, poly[k + 1].lng, poly[k + 1].lat));
};
const cAngleA = curveAngle(cseries[0]);
const cAngleB = curveAngle(cseries[cseries.length - 1]);
check(`de hoek met de curve loopt lineair tussen de eindprofielen (${f(cAngleA)} -> ${f(cAngleB)})`,
    cseries.every((one, i) => {
        const t = i / (cseries.length - 1);
        return angleNear(curveAngle(one), cAngleA + t * sphere.normalizeAngle(cAngleB - cAngleA), 1.5);
    }));

// een controlepunt dat de datumnaad van het gekantelde stelsel oversteekt mag geen
// sprong in het pad geven. x in dat stelsel is een hoek die op +-180 rondloopt; zonder
// ontvouwen springt een controlepunt daar ~360 graden naar de verre tak en trekt de
// curve de lange kant om de bol. Dit is de opstelling die dat uitlokt: een lange a-b-
// basislijn en een controlepunt er ver naast, vlak bij de naad.
const seam = {
    a: lines.fromCenter({lat: -29.38, lng: -150.34}, 175.34, 92.47),
    b: lines.fromCenter({lat: 1.29, lng: 57.10}, 146.31, 86.78),
    c2: {lat: 34.84, lng: 28.87},
    count: 6,
};
const seamLen = (lat) => lines.seriesLength({...seam, c1: {lat, lng: -20.4}});
const seamJumps = [];
for (let lat = -33; lat < -27; lat += 0.5) {
    seamJumps.push(Math.abs(seamLen(lat + 0.5) - seamLen(lat)));
}
const maxJump = Math.max(...seamJumps);
check(`de padlengte blijft continu over de naad (grootste stap ${f(maxJump)} graden)`,
    maxJump < 2);

// tweede naadgeval, nu voor c2: een controlepunt bijna antipodaal aan het midden van
// het a-b-segment (x = span/2 - 180). Een aanpak met unwrappen heeft daar een
// branch-cut waar de padlengte omklapt; de sferische bezier kent zo'n cut niet.
const seam2 = {
    a: lines.fromCenter({lat: -27.74, lng: -100}, 171.96, 103.36),
    b: lines.fromCenter({lat: 2.11, lng: 104.76}, 151.55, 120.50),
    c1: {lat: 17.31, lng: -43.59},
    count: 6,
};
const seam2Len = (lat) => lines.seriesLength({...seam2, c2: {lat, lng: -6.5}});
const seam2Jumps = [];
for (let lat = 30; lat < 34; lat += 0.5) {
    seam2Jumps.push(Math.abs(seam2Len(lat + 0.5) - seam2Len(lat)));
}
const maxJump2 = Math.max(...seam2Jumps);
check(`de padlengte blijft continu over de c2-naad (grootste stap ${f(maxJump2)} graden)`,
    maxJump2 < 2);

// de bezier-hendels haken aan de twee middelpunten
const anchors = lines.controlAnchors(curved);
check('de hendel van c1 haakt aan het midden van a',
    samePoint(anchors.c1, lines.describe(curved.a).center, 1e-9));
check('de hendel van c2 haakt aan het midden van b',
    samePoint(anchors.c2, lines.describe(curved.b).center, 1e-9));



// --- reeksen met profielen als beginpunt + azimut + lengte: het anker is het beginpunt
const sameLine = (s, t, eps = 1e-9) => samePoint(s.point, t.point, eps) && angleNear(s.azimuth, t.azimuth, eps) && near(s.length, t.length, eps);
const azModel = {
    a: {point: {lat: 10, lng: 20}, azimuth: 45, length: 90},
    b: {point: {lat: 5, lng: 40}, azimuth: 75, length: 360},
    count: 7,
};
const azSeries = lines.interpolate(azModel);
check('azimutvorm: zeven profielen, elk als {point, azimuth, length}',
    azSeries.length === 7 && azSeries.every((s) => s.point && s.p1 === undefined));
check('azimutvorm: eerste en laatste zijn de eindprofielen',
    sameLine(azSeries[0], azModel.a) && sameLine(azSeries[6], azModel.b));
check('azimutvorm: de lengte loopt lineair van 90 naar 360 (ook door 270)',
    azSeries.every((s, i) => near(s.length, 90 + 45 * i)) && near(azSeries[4].length, 270));

// de beginpunten liggen op gelijke afstand op de grootcirkel van beginpunt A naar beginpunt B
const dist = (p, q) => sphere.angularDistance(p.lng, p.lat, q.lng, q.lat);
const azSpan = dist(azModel.a.point, azModel.b.point);
check('azimutvorm: het pad loopt door de beginpunten, in gelijke stappen',
    azSeries.every((s, i) => near(dist(azModel.a.point, s.point), azSpan * i / 6, 1e-9))
    && near(lines.seriesLength(azModel), azSpan) && near(lines.stepDegrees(azModel), azSpan / 6));
check('azimutvorm: de hoek met het pad draait gelijkmatig (kortste draaiing)',
    (() => {
        const sw = lines.sweep(azModel);
        return sw.azimuthForm && Math.abs(sw.turn) <= 180
            && sameLine(lines.profileAt(sw, 0.5), azSeries[3]);
    })());
check('azimutvorm: het middelpunt van de reeks is het beginpunt van het middelste profiel',
    samePoint(lines.seriesCenter(azModel), azSeries[3].point));

// een lint loodrecht op een pad over de noordpool blijft loodrecht (parallel transport)
const polar = {
    a: {point: {lat: 60, lng: 0}, azimuth: 90, length: 200},
    b: {point: {lat: 60, lng: 180}, azimuth: 270, length: 200},
    count: 5,
};
const polarSeries = lines.interpolate(polar);
check('azimutvorm over de pool: het middelste profiel begint op de pool en geen profiel draait om',
    near(polarSeries[2].point.lat, 90, 1e-4)
    && near(Math.abs(lines.sweep(polar).turn), 0, 1e-6)
    && sameLine(polarSeries[4], polar.b, 1e-6));

// over de datumgrens: beginpunten aan weerszijden van 180
const dateline = {
    a: {point: {lat: 0, lng: 170}, azimuth: 0, length: 300},
    b: {point: {lat: 0, lng: -170}, azimuth: 0, length: 300},
    count: 3,
};
check('azimutvorm over de datumgrens: het middelste profiel begint op 180',
    samePoint(lines.interpolate(dateline)[1].point, {lat: 0, lng: 180}, 1e-9));

// een waaier: beide profielen vanuit hetzelfde punt
const fan = {a: {point: {lat: 20, lng: 30}, azimuth: 10, length: 100}, b: {point: {lat: 20, lng: 30}, azimuth: 100, length: 100}, count: 4};
check('azimutvorm, zelfde beginpunt: een waaier om dat punt',
    lines.interpolate(fan).every((s, i) => samePoint(s.point, fan.a.point, 1e-9) && angleNear(s.azimuth, 10 + 30 * i, 1e-6)));

// de curve: recht begonnen is hij gelijk aan de rechte reeks; lijnen voor de kaart bestaan
const azCurve = {...azModel, ...lines.straightControls(azModel)};
const azCurveSeries = lines.interpolate(azCurve);
check('azimutvorm, curve: een rechte curve geeft dezelfde reeks als de lijn',
    azCurveSeries.every((s, i) => sameLine(s, azSeries[i], 1e-4)));
check('azimutvorm, curve: eerste en laatste zijn de eindprofielen',
    sameLine(azCurveSeries[0], azModel.a, 1e-6) && sameLine(azCurveSeries[6], azModel.b, 1e-6));
const azAnchors = lines.controlAnchors(azCurve);
check('azimutvorm: de hendels haken aan de beginpunten',
    samePoint(azAnchors.c1, azModel.a.point) && samePoint(azAnchors.c2, azModel.b.point));
const azEdges = lines.edgePieces(azCurve);
const inWorld = (pieces) => pieces.length > 0 && pieces.every((piece) => piece.every((p) => Number.isFinite(p.lat) && p.lng >= -180 - 1e-9 && p.lng <= 180 + 1e-9));
check('azimutvorm: omhullenden en profiellijnen liggen binnen de kaart, ook bij 360 graden',
    inWorld(azEdges.start) && inWorld(azEdges.end) && inWorld(lines.profilePieces(azSeries)) && inWorld(lines.pathPieces(azCurve)));

console.log(fails === 0 ? '\nALLE TESTS OK' : `\n${fails} TEST(S) GEFAALD`);
process.exit(fails === 0 ? 0 : 1);
