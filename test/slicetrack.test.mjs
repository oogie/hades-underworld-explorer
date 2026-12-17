// De reeks langs een pad (slicing mode 'path', tomo_path_slice -pfile -perp): doorsnedes loodrecht op een
// pad van losse punten.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as tracks from '../src/shared/geo/slicetrack.js';
import * as paths from '../src/shared/geo/slicepath.js';
import * as arcs from '../src/shared/geo/slicearc.js';
import * as azimuths from '../src/shared/geo/sliceazimuth.js';
import { angularDistance, normalizeAngle } from '../src/shared/geo/sphere.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const samePoint = (p, q, eps = 1e-6) => angularDistance(p.lng, p.lat, q.lng, q.lat) < eps;
const turn = (a, b) => Math.abs(normalizeAngle(a - b));

//langs de evenaar naar het oosten, dan een knik naar het noorden
const corner = (extra = {}) => ({
    points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 10 }, { lat: 10, lng: 10 }],
    length: 4, flipped: false, count: 5, anchor: 'start', ...extra,
});
const straight = (extra = {}) => ({ points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 20 }], length: 6, flipped: false, count: 5, anchor: 'start', ...extra });
const params = (extra = {}) => ({ pathType: 'path', profileCount: 5, ...extra });

test('sanitize: grenzen, dubbele punten vallen weg, kapot wordt null', () => {
    assert.equal(tracks.sanitize(null), null);
    assert.equal(tracks.sanitize({ points: [{ lat: 0, lng: 0 }], length: 5 }), null);
    assert.equal(tracks.sanitize({ points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 0 }], length: 5 }), null, 'twee keer hetzelfde punt is één punt');
    assert.equal(tracks.sanitize({ ...straight(), length: 'x' }), null);

    const tidy = tracks.sanitize({ points: [{ lat: 95, lng: 370 }, { lat: 0, lng: 20 }, { lat: 0, lng: 20 }, { lat: 'x', lng: 1 }, { lat: 5, lng: 30 }], length: 900, flipped: 1 });
    assert.deepEqual(tidy.points, [{ lat: 89, lng: 10 }, { lat: 0, lng: 20 }, { lat: 5, lng: 30 }]);
    assert.equal(tidy.length, 360);
    assert.equal(tidy.flipped, true);
    //count en anchor horen niet in de geometrie
    assert.deepEqual(Object.keys(tracks.sanitize(corner())), ['points', 'length', 'flipped']);

    const many = Array.from({ length: 300 }, (_, i) => ({ lat: 0, lng: i * 0.1 }));
    assert.equal(tracks.sanitize({ points: many, length: 5 }).points.length, tracks.LIMITS.maxPoints);
    //tegenvoeters: de grootcirkel ertussen ligt niet vast, het tweede punt valt weg
    assert.equal(tracks.sanitize({ points: [{ lat: 0, lng: 0 }, { lat: 0, lng: 180 }], length: 5 }), null);
});

test('recht pad: gelijke afstanden, doorsnedes loodrecht naar rechts van de looprichting', () => {
    const series = tracks.interpolate(straight());
    assert.equal(series.length, 5);
    assert.ok(near(tracks.pathLength(straight()), 20));
    assert.ok(near(tracks.stepDegrees(straight()), 5));
    series.forEach((profile, i) => {
        assert.ok(samePoint(profile.point, { lat: 0, lng: 5 * i }), `padpunt ${i}`);
        //naar het oosten lopen: rechts is zuid
        assert.ok(turn(profile.azimuth, 180) < 1e-6, `azimut ${profile.azimuth}`);
        assert.equal(profile.length, 6);
    });
    //flipped: naar links, dus noord
    assert.ok(tracks.interpolate(straight({ flipped: true })).every((profile) => turn(profile.azimuth, 0) < 1e-6));
});

test('pad in het midden van de doorsnede: het beginpunt ligt een halve lengte terug, de lijn loopt door het padpunt', () => {
    const series = tracks.interpolate(straight({ anchor: 'middle' }));
    series.forEach((profile, i) => {
        assert.ok(samePoint(profile.point, { lat: 3, lng: 5 * i }), `begin ${i}`);
        assert.ok(samePoint(azimuths.centre(profile), { lat: 0, lng: 5 * i }), `midden ${i}`);
        assert.ok(samePoint(azimuths.endPoint(profile), { lat: -3, lng: 5 * i }), `eind ${i}`);
    });
});

test('knik: de padpunten liggen op het getekende pad, de azimut draait geleidelijk mee', () => {
    const model = corner({ count: 9 });   //stap 2.5°, de knik op s = 10 ligt op padpunt 4
    const series = tracks.interpolate(model);
    assert.ok(near(tracks.pathLength(model), 20, 1e-9));
    assert.ok(samePoint(series[0].point, { lat: 0, lng: 0 }));
    assert.ok(samePoint(series[4].point, { lat: 0, lng: 10 }));
    assert.ok(samePoint(series[8].point, { lat: 10, lng: 10 }));
    assert.ok(samePoint(series[6].point, { lat: 5, lng: 10 }));

    //ver van de knik strikt loodrecht: zuid op het eerste stuk, oost op het tweede
    assert.ok(turn(series[1].azimuth, 180) < 0.01);
    assert.ok(turn(series[7].azimuth, 90) < 0.5);
    //in de knik halverwege, en nergens een sprong groter dan de halve bocht
    assert.ok(turn(series[4].azimuth, 135) < 0.5, `in de knik ${series[4].azimuth}`);
    for (let i = 1; i < series.length; i++) assert.ok(turn(series[i].azimuth, series[i - 1].azimuth) <= 45.5, `sprong bij ${i}`);
});

test('over de datumlijn en dicht bij de pool: de padpunten blijven op het pad', () => {
    const date = tracks.interpolate({ points: [{ lat: 10, lng: 170 }, { lat: 10, lng: -170 }], length: 4, count: 3, anchor: 'start' });
    assert.ok(near(Math.abs(date[1].point.lng), 180, 1e-6));
    assert.ok(turn(date[1].azimuth, 180) < 1e-6);
    assert.equal(tracks.pathPieces({ points: [{ lat: 10, lng: 170 }, { lat: 10, lng: -170 }] }).length, 2, 'geknipt op ±180');

    const polar = tracks.interpolate({ points: [{ lat: 80, lng: 0 }, { lat: 80, lng: 180 }], length: 4, count: 3, anchor: 'start' });
    assert.ok(near(polar[1].point.lat, 90, 1e-6), 'het pad loopt recht over de pool');
});

test('gebaren: verplaatsen, invoegen, weghalen, aan het eind erbij', () => {
    const model = corner();
    assert.deepEqual(tracks.movePoint(model, 1, 12, 1).points[1], { lat: 1, lng: 12 });
    //op zijn buurman gesleept: het gebaar telt niet
    assert.equal(tracks.movePoint(model, 1, 0, 0), model);

    const inserted = tracks.insertPoint(model, 0, { lat: 2, lng: 5 });
    assert.deepEqual(inserted.points.map((p) => p.lng), [0, 5, 10, 10]);
    assert.deepEqual(tracks.appendPoint(model, { lat: 20, lng: 10 }).points.at(-1), { lat: 20, lng: 10 });
    assert.deepEqual(tracks.removePoint(model, 1).points, [model.points[0], model.points[2]]);
    assert.equal(tracks.removePoint(straight(), 0).points.length, 2, 'er blijven er twee');

    const full = { ...model, points: Array.from({ length: tracks.LIMITS.maxPoints }, (_, i) => ({ lat: 0, lng: i * 0.5 })) };
    assert.equal(tracks.appendPoint(full, { lat: 5, lng: 5 }), full, 'vol is vol');
    assert.equal(tracks.canAdd(full), false);

    const mids = tracks.midpoints(model);
    assert.equal(mids.length, 2);
    assert.ok(samePoint(mids[0], { lat: 0, lng: 5 }) && samePoint(mids[1], { lat: 5, lng: 10 }));
});

test('reverse: dezelfde doorsnedes in omgekeerde volgorde; flip: elke doorsnede andersom', () => {
    const model = corner({ count: 6, anchor: 'middle' });
    const [forward, back] = [tracks.interpolate(model), tracks.interpolate(tracks.reverse(model))];
    forward.forEach((profile, i) => {
        const other = back[back.length - 1 - i];
        assert.ok(samePoint(profile.point, other.point, 1e-5) && turn(profile.azimuth, other.azimuth) < 1e-4, `doorsnede ${i}`);
    });

    const flipped = tracks.interpolate(tracks.flip(model));
    forward.forEach((profile, i) => {
        assert.ok(samePoint(azimuths.endPoint(profile), flipped[i].point, 1e-5), `begin en eind geruild ${i}`);
    });
});

test('lengte en verschuiven', () => {
    assert.equal(tracks.lengthen(straight(), 2).length, 8);
    assert.equal(tracks.lengthen(straight({ anchor: 'middle' }), 2).length, 10, 'in het midden groeit hij aan beide kanten');
    assert.equal(tracks.lengthen(straight(), 1000).length, azimuths.LIMITS.maxLength);
    assert.equal(tracks.firstRay(straight({ anchor: 'middle' })).length, 3);

    const moved = tracks.move(corner(), { lat: 0, lng: 0 }, { lat: 20, lng: 30 });
    assert.ok(samePoint(moved.points[0], { lat: 20, lng: 30 }));
    assert.ok(near(tracks.pathLength(moved), 20, 1e-6), 'de vorm blijft gelijk');
});

test('tekst: heen en terug, kopregel alleen uit een bestand, fouten met regelnummer', () => {
    const model = corner();
    assert.equal(tracks.toText(model), '0 0\n10 0\n10 10');
    assert.deepEqual(tracks.parseText(tracks.toText(model)).points, model.points, "'0 0' is hier gewoon het eerste punt");

    //een padbestand van tomo_path_slice: kopregel, en met '0 1' een derde kolom (azimut) die niet meedoet
    const file = '0 1\n20 38 225\n22 35.7 220\n\n# commentaar\n24\t34 190\r\n27,34,180\n29.5; 35; 170\n';
    assert.deepEqual(tracks.parseText(file, { header: true }).points, [
        { lat: 38, lng: 20 }, { lat: 35.7, lng: 22 }, { lat: 34, lng: 24 }, { lat: 34, lng: 27 }, { lat: 35, lng: 29.5 },
    ]);
    assert.deepEqual(tracks.parseText('350 10\n355 12').points, [{ lat: 10, lng: -10 }, { lat: 12, lng: -5 }], '0..360 mag ook');

    assert.match(tracks.parseText('10 10\n20 abc').error, /^Line 2: not a number/);
    assert.match(tracks.parseText('10 10\n20').error, /^Line 2: expected/);
    assert.match(tracks.parseText('10 10\n20 0x10').error, /Line 2/);
    assert.match(tracks.parseText('10 10\n20 NaN').error, /Line 2/);
    assert.match(tracks.parseText('10 10\n400 10').error, /Line 2: longitude/);
    assert.match(tracks.parseText('10 10\n20 91').error, /Line 2: latitude/);
    assert.match(tracks.parseText('10 10').error, /at least 2/);
    assert.match(tracks.parseText('x'.repeat(tracks.LIMITS.maxTextLength + 1)).error, /Too much text/);
    assert.match(tracks.parseText(Array.from({ length: 201 }, (_, i) => `${i * 0.1} 0`).join('\n')).error, /Too many points/);
    assert.match(tracks.parseText(null).error, /No text/);
});

test('in de geometrie: path naast de andere padtypen, met aantal en anker uit de params', () => {
    const geometry = paths.sanitizeSliceGeometry({ path: corner() });
    assert.deepEqual(Object.keys(geometry.path), ['points', 'length', 'flipped']);
    assert.equal(paths.sanitizeSliceGeometry({}).path, null);
    assert.equal(paths.modeOf(params({ sliceInput: 'azimuth' })), 'path', 'een pad heeft één invoervorm');
    assert.equal(paths.isPairMode('path'), false);

    const model = paths.activeModel(geometry, params({ profileCount: 7 }));
    assert.equal(model.count, 7);
    assert.equal(model.anchor, 'middle');
    assert.equal(paths.activeModel(geometry, params({ pathAnchor: 'start' })).anchor, 'start');
    assert.deepEqual(paths.withActiveModel(geometry, 'path', model).path, geometry.path);
    assert.equal(paths.profilesOf(geometry, params({ profileCount: 7 })).length, 7);
    assert.deepEqual(paths.profilesOf({}, params()), []);

    //wisselen van padtype: een pad neemt niets over en geeft niets door
    const withLine = paths.sliceWithin({ lat: 30, lng: 20, latSpan: 40, lngSpan: 80 }, geometry, 'line');
    assert.equal(paths.seedPathType(withLine, 'line', 'path').path.points.length, 3);
    assert.deepEqual(paths.seedPathType(withLine, 'path', 'line').line, withLine.line);
    assert.equal(paths.seedPathType({ line: withLine.line }, 'line', 'path').path, null);

    const placed = paths.sliceWithin({ lat: 30, lng: 20, latSpan: 40, lngSpan: 80 }, {}, 'path');
    assert.equal(placed.path.points.length, 3);
    assert.ok(paths.hasPlacement(placed, 'path'));

    assert.equal(paths.flipDirection(model, 'path').flipped, true);
    assert.deepEqual(paths.reverseSeries(model).points[0], model.points[2]);
});

test('de velden in het paneel: lengte als getal, de punten als tekst', () => {
    const geometry = paths.sanitizeSliceGeometry({ path: corner() });
    assert.deepEqual(paths.sliceFields(params()).map((field) => field.key), ['length']);
    assert.deepEqual(paths.sliceToFields(geometry, params()), { length: 4 });
    assert.equal(paths.fieldsToSlice({ length: 12 }, geometry, params()).path.length, 12);
    assert.equal(paths.fieldsToSlice({ length: 500 }, geometry, params()).path.length, 4, 'buiten de grenzen telt niet');
    assert.deepEqual(paths.sliceDerived(geometry, params()).map((line) => line.label), ['points', 'path', 'spacing']);

    const text = paths.slicePathText;
    assert.equal(text.showIf(params()), true);
    assert.equal(text.showIf({ pathType: 'curve' }), false);
    assert.equal(text.read(geometry, params()), '0 0\n10 0\n10 10');
    const written = text.write('5 5\n15 5\n15 15\n25 15', geometry, params());
    assert.equal(written.value.path.points.length, 4);
    assert.equal(written.value.path.length, 4, 'de lengte blijft');
    assert.match(text.write('5 5\nfout', geometry, params()).error, /Line 2/);
    //zonder eerdere plaatsing: een pad met een lengte die erbij past
    assert.ok(text.write('5 5\n15 5', {}, params()).value.path.length >= 2);
});
