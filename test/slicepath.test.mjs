// De geometrie van het Slices-werkblad: wisselen van padtype, de gebaren op de hele figuur en de
// coördinaatvelden.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as paths from '../src/shared/geo/slicepath.js';
import * as lines from '../src/shared/geo/sliceline.js';
import * as arcs from '../src/shared/geo/slicearc.js';
import { makeArc as lines_arc } from '../src/shared/geo/sliceazimuth.js';
import { angularDistance, bearing, normalizeAngle } from '../src/shared/geo/sphere.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const samePoint = (p, q, eps = 1e-6) => near(p.lat, q.lat, eps) && near(normalizeAngle(p.lng - q.lng), 0, eps);
const length = (s) => angularDistance(s.p1.lng, s.p1.lat, s.p2.lng, s.p2.lat);

const series = (pathType, count = 4) => ({ pathType, profileCount: count });

//een volledig geplaatste geometrie boven de Egeïsche Zee, als testmateriaal
function fixture() {
    const a = { p1: { lat: 38.5, lng: 20 }, p2: { lat: 34, lng: 26.5 } };
    const b = { p1: { lat: 36, lng: 29 }, p2: { lat: 32, lng: 34 } };
    const curve = { a: structuredClone(a), b: structuredClone(b) };
    return paths.sanitizeSliceGeometry({ simple: a, line: { a, b }, curve: { ...curve, ...lines.straightControls(curve) } });
}


test('sanitize: drie padtypen, niet geplaatst is null, de curve begint recht', () => {
    const g = fixture();
    assert.deepEqual(Object.keys(g), ['simple', 'azimuth', 'line', 'curve', 'lineAzimuth', 'curveAzimuth', 'rotate', 'path']);
    assert.ok(g.curve.c1 && g.curve.c2);

    //kapotte invoer wordt null, geldige invoer blijft staan; een reeks zonder B is niet geplaatst
    const fixed = paths.sanitizeSliceGeometry({ simple: { p1: { lat: 'x' } }, line: { a: { p1: { lat: 10, lng: 10 }, p2: { lat: 12, lng: 14 } } } });
    assert.equal(fixed.simple, null);
    assert.equal(fixed.line, null);
    assert.equal(fixed.curve, null);
    assert.deepEqual(paths.sanitizeSliceGeometry(null), { simple: null, azimuth: null, line: null, curve: null, lineAzimuth: null, curveAzimuth: null, rotate: null, path: null });
    assert.ok(paths.hasPlacement(g, 'curve') && !paths.hasPlacement(fixed, 'simple'));

    //zonder plaatsing: niets te tekenen, lege velden, geen afgeleide regels
    assert.equal(paths.activeModel(null, series('line')), null);
    assert.deepEqual(paths.profilesOf(null, { pathType: 'simple' }), []);
    assert.deepEqual(paths.sliceToFields(null, { pathType: 'simple' }), {});
    assert.deepEqual(paths.sliceDerived(null, series('curve')), []);
    assert.deepEqual(paths.fieldsToSlice({ startLat: 1 }, null, { pathType: 'simple' }), paths.sanitizeSliceGeometry(null));
});

test('seedPathType neemt de plaatsing mee; een reekstype zonder B blijft leeg', () => {
    const g = fixture();
    const moved = { ...g, simple: { p1: { lat: 0, lng: 0 }, p2: { lat: 0, lng: 10 } } };

    const line = paths.seedPathType(moved, 'simple', 'line');
    assert.deepEqual(line.line.a, moved.simple);
    assert.deepEqual(line.line.b, g.line.b, 'van simpel houdt de reeks zijn eigen B');

    const curve = paths.seedPathType(line, 'line', 'curve');
    assert.deepEqual(curve.curve.a, moved.simple);
    assert.deepEqual(curve.curve.b, g.line.b);
    const straight = lines.straightControls(curve.curve);
    assert.ok(samePoint(curve.curve.c1, straight.c1) && samePoint(curve.curve.c2, straight.c2), 'de curve begint recht');

    assert.deepEqual(paths.seedPathType(curve, 'curve', 'simple').simple, moved.simple);
    assert.deepEqual(paths.seedPathType(g, 'line', 'line'), g);

    //alleen een enkele doorsnede geplaatst: de reeks heeft geen B en blijft null (de pagina tekent hem nieuw)
    const onlySimple = paths.sanitizeSliceGeometry({ simple: moved.simple });
    assert.equal(paths.seedPathType(onlySimple, 'simple', 'line').line, null);
    assert.deepEqual(paths.seedPathType(onlySimple, 'line', 'simple'), onlySimple, 'van een niet-geplaatst type valt er niets over te nemen');
    //draw new vult het type dat nog leeg is en laat de rest staan
    const drawn = paths.sliceWithin({ lat: 10, lng: 20, latSpan: 30, lngSpan: 60 }, onlySimple, 'line');
    assert.ok(drawn.line && drawn.line.a && drawn.line.b);
    assert.deepEqual(drawn.simple, onlySimple.simple);
});

test('profilesOf: één doorsnede of de geïnterpoleerde reeks', () => {
    const g = fixture();
    assert.equal(paths.profilesOf(g, { pathType: 'simple' }).length, 1);
    const five = paths.profilesOf(g, series('curve', 5));
    assert.equal(five.length, 5);
    const sameProfile = (s, t) => samePoint(s.p1, t.p1) && samePoint(s.p2, t.p2);
    assert.ok(sameProfile(five[0], g.curve.a) && sameProfile(five[4], g.curve.b));
});

test('flipDirection ruilt begin en eind', () => {
    const g = fixture();
    assert.deepEqual(paths.flipDirection(g.simple, 'simple'), { p1: g.simple.p2, p2: g.simple.p1 });
    const flipped = paths.flipDirection(paths.activeModel(g, series('curve')), 'curve');
    assert.deepEqual(flipped.a, { p1: g.curve.a.p2, p2: g.curve.a.p1 });
    assert.deepEqual(flipped.c1, g.curve.c1, 'controlepunten blijven staan');
});

test('reverseSeries ruilt A en B, bij een curve ook de hendels', () => {
    const g = fixture();
    const line = paths.reverseSeries(paths.activeModel(g, series('line')));
    assert.deepEqual(line.a, g.line.b);
    assert.deepEqual(line.b, g.line.a);
    assert.equal(line.count, 4, 'aantal blijft staan');
    const curve = paths.reverseSeries(paths.activeModel(g, series('curve')));
    assert.deepEqual([curve.a, curve.b, curve.c1, curve.c2], [g.curve.b, g.curve.a, g.curve.c2, g.curve.c1]);
    assert.deepEqual(paths.reverseSeries(curve), paths.activeModel(g, series('curve')), 'twee keer omkeren is de oude reeks');
    //de doorsnedes van de omgekeerde reeks zijn dezelfde, in omgekeerde volgorde
    const forward = lines.interpolate(paths.activeModel(g, series('curve')));
    const backward = lines.interpolate(curve);
    forward.forEach((s, i) => {
        const t = backward[backward.length - 1 - i];
        assert.ok(samePoint(s.p1, t.p1) && samePoint(s.p2, t.p2), `profiel ${i}`);
    });
});

test('equalizeLengths geeft het andere profiel dezelfde lengte, om zijn eigen midden', () => {
    const model = paths.activeModel(fixture(), series('line'));
    const before = lines.describe(model.b);
    const equal = paths.equalizeLengths(model, 'a');
    assert.ok(near(length(equal.b), length(model.a)));
    const after = lines.describe(equal.b);
    assert.ok(samePoint(after.center, before.center) && near(after.azimuth, before.azimuth));
});

test('moveFigure en rotateFigure zijn star: lengtes en onderlinge afstanden blijven', () => {
    const model = paths.activeModel(fixture(), series('curve'));
    const gap = (m) => angularDistance(m.a.p1.lng, m.a.p1.lat, m.b.p2.lng, m.b.p2.lat);

    const moved = paths.moveFigure(model, 'curve', { lat: -20, lng: 150 });
    assert.ok(samePoint(paths.figureCentre(moved, 'curve'), { lat: -20, lng: 150 }, 1e-4));
    assert.ok(near(length(moved.a), length(model.a)) && near(length(moved.b), length(model.b)));
    assert.ok(near(gap(moved), gap(model)));
    assert.equal(moved.count, 4, 'het aantal gaat ongemoeid mee');

    const centre = paths.figureCentre(model, 'curve');
    const turned = paths.rotateFigure(model, 'curve', 90);
    assert.ok(samePoint(paths.figureCentre(turned, 'curve'), centre, 1e-4));
    assert.ok(near(gap(turned), gap(model)));
    //de richting van het middelpunt van de figuur naar het midden van A draait precies mee
    const toA = (m) => { const a = lines.describe(m.a).center; return bearing(centre.lng, centre.lat, a.lng, a.lat); };
    assert.ok(near(normalizeAngle(toA(turned) - toA(model) - 90), 0, 1e-4));

    const one = paths.rotateFigure(fixture().simple, 'simple', 180);
    assert.ok(samePoint(one.p1, fixture().simple.p2, 1e-6), 'een halve slag is omdraaien');
});

test('sliceWithin zet een figuur midden in het kaartbeeld', () => {
    const view = { lat: 10, lng: 20, latSpan: 30, lngSpan: 60 };
    const one = paths.sliceWithin(view, null, 'simple').simple;
    assert.ok(near(length(one), 20) && near(one.p1.lat, one.p2.lat, 1e-6) && one.p1.lng < one.p2.lng);
    //een reeks staat een kwartslag gedraaid: profielen zuid-noord, A west van B
    const curve = paths.sliceWithin(view, null, 'curve').curve;
    assert.ok(curve.a.p1.lng < curve.b.p1.lng && curve.c1);
    assert.ok(curve.a.p1.lat < curve.a.p2.lat && near(curve.a.p1.lng, curve.a.p2.lng, 1e-6));
    assert.ok(near(length(curve.a), 10));
    //vlak bij de pool schuift het middelpunt op zodat de uiteinden binnen ±80° blijven
    const polar = paths.sliceWithin({ lat: 85, lng: 0, latSpan: 60, lngSpan: 60 }, null, 'line').line;
    assert.ok(polar.a.p2.lat <= 80.001 && polar.a.p1.lat < polar.a.p2.lat);
});

test('coördinaatvelden: lezen, schrijven en afgeleide regels', () => {
    const g = fixture();
    assert.deepEqual(paths.sliceFields({ pathType: 'simple' }).map((f) => f.key), ['startLat', 'startLng', 'endLat', 'endLng']);
    assert.equal(paths.sliceFields(series('line')).length, 8);

    assert.deepEqual(paths.sliceToFields(g, { pathType: 'simple' }), { startLat: 38.5, startLng: 20, endLat: 34, endLng: 26.5 });
    assert.equal(paths.sliceToFields(g, series('line')).bEndLng, 34);

    const typed = paths.fieldsToSlice({ endLat: 30 }, g, { pathType: 'simple' });
    assert.deepEqual(typed.simple, { p1: g.simple.p1, p2: { lat: 30, lng: 26.5 } });
    assert.deepEqual(typed.line, g.line, 'de andere padtypen blijven staan');

    const degenerate = paths.fieldsToSlice({ endLat: 38.5, endLng: 20 }, g, { pathType: 'simple' });
    assert.deepEqual(degenerate.simple, g.simple, 'een doorsnede van lengte nul wordt geweigerd');

    const b = paths.fieldsToSlice({ bStartLat: 40 }, g, series('curve'));
    assert.equal(b.curve.b.p1.lat, 40);
    assert.deepEqual(b.curve.c1, g.curve.c1);

    //de curve heeft ook velden voor zijn controlepunten; getypt komen ze (binnen de breedtegrenzen) in het model
    assert.deepEqual(paths.sliceFields(series('curve')).map((f) => f.key).slice(8), ['control1Lat', 'control1Lng', 'control2Lat', 'control2Lng']);
    assert.equal(paths.sliceToFields(g, series('curve')).control1Lat, g.curve.c1.lat);
    const c = paths.fieldsToSlice({ control2Lat: 95, control2Lng: 190 }, g, series('curve'));
    assert.deepEqual(c.curve.c2, { lat: 89, lng: -170 });
    assert.deepEqual(c.curve.c1, g.curve.c1);
    assert.equal(paths.sliceToFields(g, series('line')).control1Lat, undefined, 'een rechte reeks niet');

    //"always equal": een getypt eindpunt van B geeft A dezelfde lengte, om zijn eigen midden
    const linked = paths.fieldsToSlice({ bEndLat: 30 }, g, { ...series('line'), linkedLength: true });
    const lengthOf = (s) => lines.describe(s).length;
    assert.ok(Math.abs(lengthOf(linked.line.a) - lengthOf(linked.line.b)) < 1e-6);
    assert.notEqual(lengthOf(linked.line.a), lengthOf(g.line.a), 'A is meeveranderd');
    assert.deepEqual(lines.describe(linked.line.a).center, lines.describe(g.line.a).center);

    assert.deepEqual(paths.sliceDerived(g, { pathType: 'simple' }).map((d) => d.label), ['length']);
    assert.deepEqual(paths.sliceDerived(g, series('line')).map((d) => d.label), ['length A', 'length B', 'spacing']);
    assert.match(paths.sliceDerived(g, { pathType: 'simple' })[0].text, /^\d+\.\d° ≈ \d+ km$/);
});

test('sanitize: een net te korte of te lange doorsnede gaat naar de grens, niet weg (grepen crashten op null)', () => {
    const a = { p1: { lat: 10, lng: 10 }, p2: { lat: 12, lng: 14 } };
    //een eindpunt op het andere gesleept: de lengte komt door afronding net onder het minimum
    const short = { ...a, ...arcs.dragEndpoint(a, 'end', a.p1.lng, a.p1.lat) };
    assert.ok(lines.describe(short).length < arcs.LIMITS.minLength);
    const fixed = paths.sanitizeSliceGeometry({ simple: short, line: { a: short, b: a } });
    assert.ok(fixed.simple && fixed.line, 'blijft geplaatst');
    assert.ok(Math.abs(lines.describe(fixed.line.a).length - arcs.LIMITS.minLength) < 1e-6);

    const long = { p1: { lat: 0, lng: 0 }, p2: { lat: 0, lng: 179.5 } };
    const fixedLong = paths.sanitizeSliceGeometry({ simple: long });
    assert.ok(Math.abs(lines.describe(fixedLong.simple).length - arcs.LIMITS.maxLength) < 1e-6);

    //getypt blijft streng: een te korte doorsnede in de velden verandert niets
    const typed = paths.fieldsToSlice({ endLat: 10, endLng: 10 }, { simple: a }, { pathType: 'simple' });
    assert.deepEqual(typed.simple, a);
});


// ---------------------------------------------------------------------------
// De enkele doorsnede als punt + azimut + lengte (modus 'azimuth')
// ---------------------------------------------------------------------------

const azimuthParams = { pathType: 'simple', sliceInput: 'azimuth' };

test('modeOf: met sliceInput azimuth heeft elk padtype zijn eigen modus', () => {
    assert.equal(paths.modeOf({ pathType: 'simple', sliceInput: 'points' }), 'simple');
    assert.equal(paths.modeOf({ pathType: 'simple' }), 'simple');
    assert.equal(paths.modeOf(azimuthParams), 'azimuth');
    assert.equal(paths.modeOf({ pathType: 'line', sliceInput: 'azimuth' }), 'lineAzimuth');
    assert.equal(paths.modeOf({ pathType: 'curve', sliceInput: 'azimuth' }), 'curveAzimuth');
    assert.equal(paths.modeOf({ pathType: 'curve', sliceInput: 'points' }), 'curve');
    for (const mode of ['simple', 'line', 'curve', 'azimuth', 'lineAzimuth', 'curveAzimuth']) assert.equal(paths.modeOf(paths.paramsOf(mode)), mode);
});

test('wisselen naar punt + azimut + lengte en terug neemt de lijn over', () => {
    const g = fixture();
    const there = paths.seedPathType(g, 'simple', 'azimuth');
    assert.ok(samePoint(there.azimuth.point, g.simple.p1));
    assert.ok(near(there.azimuth.length, length(g.simple)));
    assert.deepEqual(there.simple, g.simple, 'de eindpunten blijven bewaard');

    const back = paths.seedPathType(there, 'azimuth', 'simple');
    assert.ok(samePoint(back.simple.p1, g.simple.p1) && samePoint(back.simple.p2, g.simple.p2));

    //niet geplaatst: er valt niets over te nemen
    const empty = paths.sanitizeSliceGeometry(null);
    assert.equal(paths.seedPathType(empty, 'simple', 'azimuth').azimuth, null);
    assert.equal(paths.seedPathType(empty, 'azimuth', 'simple').simple, null);
});

test('terug naar eindpunten kort een lijn langer dan 179° in; een reeks neemt hem over als profiel A', () => {
    const long = { ...fixture(), azimuth: { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 } };
    const back = paths.seedPathType(long, 'azimuth', 'simple');
    assert.ok(near(length(back.simple), 179));
    assert.ok(samePoint(back.simple.p1, { lat: 10, lng: 20 }));
    assert.ok(near(bearing(20, 10, back.simple.p2.lng, back.simple.p2.lat), 45), 'dezelfde richting');
    assert.equal(back.azimuth.length, 270, 'de azimutvorm zelf blijft bewaard');

    const line = paths.seedPathType(long, 'azimuth', 'line');
    assert.ok(samePoint(line.line.a.p1, { lat: 10, lng: 20 }));
    const fromLine = paths.seedPathType(line, 'line', 'azimuth');
    assert.ok(near(fromLine.azimuth.length, 179) && near(fromLine.azimuth.azimuth, 45));
});

test('activeModel, velden en afgeleide regels in de azimutvorm', () => {
    const g = { ...fixture(), azimuth: { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 } };
    assert.deepEqual(paths.activeModel(g, azimuthParams), { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 });
    assert.deepEqual(paths.profilesOf(g, azimuthParams), [g.azimuth], 'het model zelf, in zijn eigen vorm');
    assert.deepEqual(paths.sliceFields(azimuthParams).map((f) => f.key), ['pointLat', 'pointLng', 'azimuth', 'length']);
    assert.deepEqual(paths.sliceToFields(g, azimuthParams), { pointLat: 10, pointLng: 20, azimuth: 45, length: 270 });

    const typed = paths.fieldsToSlice({ length: 360, azimuth: 90 }, g, azimuthParams);
    assert.deepEqual(typed.azimuth, { point: { lat: 10, lng: 20 }, azimuth: 90, length: 360 });
    assert.deepEqual(typed.simple, g.simple, 'de andere vormen blijven staan');

    //buiten de grenzen of geen getal: de doorsnede blijft zoals hij was
    for (const bad of [{ length: 361 }, { length: 0.1 }, { azimuth: -5 }, { azimuth: 400 }, { pointLat: 95 }, { pointLng: 200 }, { length: NaN }]) {
        assert.deepEqual(paths.fieldsToSlice(bad, g, azimuthParams).azimuth, g.azimuth, JSON.stringify(bad));
    }

    const derived = paths.sliceDerived(g, azimuthParams);
    assert.deepEqual(derived.map((d) => d.label), ['length', 'end']);
    assert.match(derived[0].text, /^270\.0° ≈ 30021 km$/);

    //niet geplaatst: lege velden, geen regels, typen doet niets
    const empty = paths.sanitizeSliceGeometry(null);
    assert.deepEqual(paths.sliceToFields(empty, azimuthParams), {});
    assert.deepEqual(paths.sliceDerived(empty, azimuthParams), []);
    assert.equal(paths.fieldsToSlice({ length: 90 }, empty, azimuthParams).azimuth, null);
});

test('sanitize trekt de azimutvorm binnen de grenzen; kapot wordt null', () => {
    const tidy = (azimuth) => paths.sanitizeSliceGeometry({ azimuth }).azimuth;
    assert.deepEqual(tidy({ point: { lat: 95, lng: 190 }, azimuth: -90, length: 500 }), { point: { lat: 89, lng: -170 }, azimuth: 270, length: 360 });
    assert.equal(tidy({ point: { lat: 0, lng: 0 }, azimuth: 0, length: 0 }).length, 0.5);
    assert.equal(tidy({ point: { lat: 0, lng: 0 }, azimuth: 'x', length: 10 }), null);
    assert.equal(tidy({ azimuth: 0, length: 10 }), null);
});

test('sliceWithin en flipDirection in de azimutvorm', () => {
    const drawn = paths.sliceWithin({ lat: 10, lng: 20, latSpan: 30, lngSpan: 60 }, null, 'azimuth');
    assert.ok(near(drawn.azimuth.length, 20) && drawn.simple === null);
    const mid = arcs.at({ ...lines_arc(drawn.azimuth) }, 10);
    assert.ok(samePoint(mid, { lat: 10, lng: 20 }, 1e-6), 'midden in het kaartbeeld');

    const model = { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 };
    const flipped = paths.flipDirection(model, 'azimuth');
    assert.ok(near(flipped.length, 270));
    const again = paths.flipDirection(flipped, 'azimuth');
    assert.ok(samePoint(again.point, model.point, 1e-6) && near(again.azimuth, 45, 1e-6), 'twee keer omdraaien is de oude lijn');
});


// ---------------------------------------------------------------------------
// Reeksen met profielen als punt + azimut + lengte (modi 'lineAzimuth' en 'curveAzimuth')
// ---------------------------------------------------------------------------

const azSeries = (pathType, count = 4, more = {}) => ({ pathType, sliceInput: 'azimuth', profileCount: count, ...more });
const endOf = (profile) => arcs.at(lines_arc(profile), profile.length);
//dezelfde lijn? beginpunt, richting en lengte
const sameLine = (s, t, eps = 1e-6) => samePoint(s.point, t.point, eps) && near(normalizeAngle(s.azimuth - t.azimuth), 0, eps) && near(s.length, t.length, eps);

function azFixture() {
    const a = { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 };
    const b = { point: { lat: 5, lng: 40 }, azimuth: 60, length: 300 };
    return paths.sanitizeSliceGeometry({ ...fixture(), lineAzimuth: { a, b }, curveAzimuth: { a, b } });
}

test('sanitize: reeksen in de azimutvorm; de curve begint recht tussen de beginpunten', () => {
    const g = azFixture();
    assert.deepEqual(g.lineAzimuth.a, { point: { lat: 10, lng: 20 }, azimuth: 45, length: 270 });
    const straight = lines.straightControls(g.curveAzimuth);
    assert.ok(samePoint(g.curveAzimuth.c1, straight.c1) && samePoint(g.curveAzimuth.c2, straight.c2));
    //de controlepunten liggen op de grootcirkel van beginpunt A naar beginpunt B
    const d = (p, q) => angularDistance(p.lng, p.lat, q.lng, q.lat);
    const [pa, pb] = [g.curveAzimuth.a.point, g.curveAzimuth.b.point];
    assert.ok(near(d(pa, g.curveAzimuth.c1) + d(g.curveAzimuth.c1, pb), d(pa, pb), 1e-6));

    //een reeks zonder geldige B is niet geplaatst; waarden buiten de grenzen worden bijgetrokken
    assert.equal(paths.sanitizeSliceGeometry({ lineAzimuth: { a: g.lineAzimuth.a } }).lineAzimuth, null);
    const wild = paths.sanitizeSliceGeometry({ lineAzimuth: { a: { point: { lat: 95, lng: 190 }, azimuth: -90, length: 500 }, b: g.lineAzimuth.b } });
    assert.deepEqual(wild.lineAzimuth.a, { point: { lat: 89, lng: -170 }, azimuth: 270, length: 360 });
});

test('profilesOf in de azimutvorm: de reeks in dezelfde vorm, eerste en laatste zijn A en B', () => {
    const g = azFixture();
    for (const pathType of ['line', 'curve']) {
        const mode = paths.modeOf(azSeries(pathType));
        const five = paths.profilesOf(g, azSeries(pathType, 5));
        assert.equal(five.length, 5);
        assert.ok(sameLine(five[0], g[mode].a) && sameLine(five[4], g[mode].b), pathType);
        //de lengte loopt lineair van 270 naar 300
        assert.ok(near(five[2].length, 285));
    }
});

test('wisselen van invoervorm bij een reeks: A en B blijven dezelfde lijnen', () => {
    const g = fixture();
    const there = paths.seedPathType(g, 'line', 'lineAzimuth');
    for (const name of ['a', 'b']) {
        assert.ok(samePoint(there.lineAzimuth[name].point, g.line[name].p1), name);
        assert.ok(samePoint(endOf(there.lineAzimuth[name]), g.line[name].p2), name);
    }
    assert.deepEqual(there.line, g.line, 'de vorm met eindpunten blijft bewaard');
    const back = paths.seedPathType(there, 'lineAzimuth', 'line');
    assert.ok(samePoint(back.line.a.p1, g.line.a.p1) && samePoint(back.line.b.p2, g.line.b.p2));

    //bij een curve schuiven de controlepunten mee met hun anker: van het midden naar het beginpunt
    const curve = paths.seedPathType(g, 'curve', 'curveAzimuth');
    const mid = lines.describe(g.curve.a).center;
    assert.ok(near(curve.curveAzimuth.c1.lat - g.curve.c1.lat, g.curve.a.p1.lat - mid.lat));
    assert.ok(near(curve.curveAzimuth.c1.lng - g.curve.c1.lng, g.curve.a.p1.lng - mid.lng));

    //niet geplaatst: er valt niets over te nemen
    const empty = paths.sanitizeSliceGeometry(null);
    assert.equal(paths.seedPathType(empty, 'line', 'lineAzimuth').lineAzimuth, null);
    assert.equal(paths.seedPathType(empty, 'lineAzimuth', 'line').line, null);
});

test('terug naar eindpunten kort profielen langer dan 179° in', () => {
    const back = paths.seedPathType(azFixture(), 'lineAzimuth', 'line');
    assert.ok(near(length(back.line.a), 179) && near(length(back.line.b), 179));
    assert.ok(samePoint(back.line.a.p1, { lat: 10, lng: 20 }));
    assert.ok(near(bearing(20, 10, back.line.a.p2.lng, back.line.a.p2.lat), 45), 'dezelfde richting');
    assert.equal(back.lineAzimuth.a.length, 270, 'de azimutvorm zelf blijft bewaard');
});

test('wisselen van padtype binnen de azimutvorm', () => {
    const g = { ...azFixture(), azimuth: { point: { lat: -5, lng: 100 }, azimuth: 10, length: 200 } };
    const line = paths.seedPathType(g, 'azimuth', 'lineAzimuth');
    assert.deepEqual(line.lineAzimuth.a, g.azimuth);
    assert.deepEqual(line.lineAzimuth.b, g.lineAzimuth.b, 'van de enkele doorsnede houdt de reeks zijn eigen B');

    const curve = paths.seedPathType(line, 'lineAzimuth', 'curveAzimuth');
    assert.deepEqual([curve.curveAzimuth.a, curve.curveAzimuth.b], [g.azimuth, g.lineAzimuth.b]);
    const straight = lines.straightControls(curve.curveAzimuth);
    assert.ok(samePoint(curve.curveAzimuth.c1, straight.c1), 'de curve begint recht');

    assert.deepEqual(paths.seedPathType(curve, 'curveAzimuth', 'azimuth').azimuth, g.azimuth);
    //zonder eigen B blijft het reekstype leeg (de pagina tekent het nieuw)
    const only = paths.sanitizeSliceGeometry({ azimuth: g.azimuth });
    assert.equal(paths.seedPathType(only, 'azimuth', 'lineAzimuth').lineAzimuth, null);
});

test('moveFigure en rotateFigure in de azimutvorm zijn star', () => {
    const model = paths.activeModel(azFixture(), azSeries('curve'));
    const gap = (m) => { const [p, q] = [m.a.point, endOf(m.b)]; return angularDistance(p.lng, p.lat, q.lng, q.lat); };

    const moved = paths.moveFigure(model, 'curveAzimuth', { lat: -20, lng: 150 });
    assert.ok(samePoint(paths.figureCentre(moved, 'curveAzimuth'), { lat: -20, lng: 150 }, 1e-4));
    assert.ok(moved.a.length === 270 && moved.b.length === 300 && moved.count === 4);
    assert.ok(near(gap(moved), gap(model), 1e-6));

    const centre = paths.figureCentre(model, 'curveAzimuth');
    const turned = paths.rotateFigure(model, 'curveAzimuth', 90);
    assert.ok(samePoint(paths.figureCentre(turned, 'curveAzimuth'), centre, 1e-4));
    assert.ok(near(gap(turned), gap(model), 1e-6));
    //een hele slag in vier stappen is de oude figuur
    let round = model;
    for (let i = 0; i < 4; i++) round = paths.rotateFigure(round, 'curveAzimuth', 90);
    assert.ok(sameLine(round.a, model.a, 1e-5) && sameLine(round.b, model.b, 1e-5) && samePoint(round.c1, model.c1, 1e-5));
});

test('flipDirection, reverseSeries en equalizeLengths in de azimutvorm', () => {
    const model = paths.activeModel(azFixture(), azSeries('curve'));
    const flipped = paths.flipDirection(model, 'curveAzimuth');
    assert.ok(samePoint(flipped.a.point, endOf(model.a), 1e-6) && samePoint(endOf(flipped.a), model.a.point, 1e-6));
    assert.ok(near(flipped.b.length, 300));
    const again = paths.flipDirection(flipped, 'curveAzimuth');
    assert.ok(sameLine(again.a, model.a) && sameLine(again.b, model.b) && samePoint(again.c1, model.c1), 'twee keer omdraaien is de oude figuur');

    const reversed = paths.reverseSeries(model);
    assert.deepEqual([reversed.a, reversed.b, reversed.c1, reversed.c2], [model.b, model.a, model.c2, model.c1]);

    const equal = paths.equalizeLengths(model, 'a');
    assert.deepEqual(equal.b, { ...model.b, length: 270 }, 'B houdt zijn beginpunt en richting');
});

test('sliceWithin in de azimutvorm: dezelfde twee lijnen als met eindpunten', () => {
    const view = { lat: 10, lng: 20, latSpan: 30, lngSpan: 60 };
    const points = paths.sliceWithin(view, null, 'curve').curve;
    const drawn = paths.sliceWithin(view, null, 'curveAzimuth');
    assert.equal(drawn.curve, null);
    for (const name of ['a', 'b']) {
        assert.ok(samePoint(drawn.curveAzimuth[name].point, points[name].p1) && samePoint(endOf(drawn.curveAzimuth[name]), points[name].p2), name);
    }
    assert.ok(drawn.curveAzimuth.c1 && paths.sliceWithin(view, null, 'lineAzimuth').lineAzimuth.c1 === undefined);
});

test('coördinaatvelden van een reeks in de azimutvorm', () => {
    const g = azFixture();
    const keys = ['aPointLat', 'aPointLng', 'aAzimuth', 'aLength', 'bPointLat', 'bPointLng', 'bAzimuth', 'bLength'];
    assert.deepEqual(paths.sliceFields(azSeries('line')).map((f) => f.key), keys);
    assert.deepEqual(paths.sliceFields(azSeries('curve')).map((f) => f.key), [...keys, 'control1Lat', 'control1Lng', 'control2Lat', 'control2Lng']);
    assert.equal(paths.sliceFields(azSeries('line'))[3].label, 'A length (°)');

    const fields = paths.sliceToFields(g, azSeries('curve'));
    assert.deepEqual([fields.aPointLat, fields.aAzimuth, fields.bLength, fields.control1Lat], [10, 45, 300, g.curveAzimuth.c1.lat]);
    assert.equal(paths.sliceToFields(g, azSeries('line')).control1Lat, undefined);

    const typed = paths.fieldsToSlice({ bLength: 360, aAzimuth: 90 }, g, azSeries('line'));
    assert.deepEqual(typed.lineAzimuth, { a: { ...g.lineAzimuth.a, azimuth: 90 }, b: { ...g.lineAzimuth.b, length: 360 } });
    assert.deepEqual(typed.curveAzimuth, g.curveAzimuth, 'de andere vormen blijven staan');

    //buiten de grenzen: het profiel blijft zoals het was
    for (const bad of [{ aLength: 361 }, { bAzimuth: -5 }, { aPointLat: 95 }, { bLength: NaN }]) {
        assert.deepEqual(paths.fieldsToSlice(bad, g, azSeries('line')).lineAzimuth, g.lineAzimuth, JSON.stringify(bad));
    }
    const c = paths.fieldsToSlice({ control2Lat: 95, control2Lng: 190 }, g, azSeries('curve'));
    assert.deepEqual(c.curveAzimuth.c2, { lat: 89, lng: -170 });

    //"always equal": een getypte lengte van B geldt ook voor A
    const linked = paths.fieldsToSlice({ bLength: 120 }, g, azSeries('line', 4, { linkedLength: true }));
    assert.deepEqual([linked.lineAzimuth.a.length, linked.lineAzimuth.b.length], [120, 120]);

    assert.deepEqual(paths.sliceDerived(g, azSeries('line')).map((d) => d.label), ['length A', 'length B', 'spacing']);
    assert.match(paths.sliceDerived(g, azSeries('line'))[0].text, /^270\.0° ≈ 30021 km$/);

    //niet geplaatst
    const empty = paths.sanitizeSliceGeometry(null);
    assert.deepEqual(paths.sliceToFields(empty, azSeries('line')), {});
    assert.equal(paths.fieldsToSlice({ aLength: 90 }, empty, azSeries('line')).lineAzimuth, null);
});
