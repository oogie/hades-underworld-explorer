// De draaireeks (slicing mode 'rotate', tomo_path_slice -prot): een reeks doorsnedes om één draaipunt.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as rotates from '../src/shared/geo/slicerotate.js';
import * as paths from '../src/shared/geo/slicepath.js';
import * as arcs from '../src/shared/geo/slicearc.js';
import * as azimuths from '../src/shared/geo/sliceazimuth.js';
import { angularDistance, normalizeAngle } from '../src/shared/geo/sphere.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const samePoint = (p, q, eps = 1e-6) => angularDistance(p.lng, p.lat, q.lng, q.lat) < eps;

const model = (extra = {}) => ({ point: { lat: 36, lng: 25 }, azimuth: 30, length: 40, sweep: 90, count: 4, pivot: 'start', ...extra });
const START = { rotatePivot: 'start' };
const params = (extra = {}) => ({ pathType: 'rotate', profileCount: 4, ...extra });

test('sanitize: grenzen van de draaihoek, de richting blijft; kapot wordt null', () => {
    assert.equal(rotates.sanitize({ ...model(), sweep: 500 }).sweep, 360);
    assert.equal(rotates.sanitize({ ...model(), sweep: -500 }).sweep, -360);
    assert.equal(rotates.sanitize({ ...model(), sweep: 0 }).sweep, 1);
    assert.equal(rotates.sanitize({ ...model(), sweep: -0.2 }).sweep, -1);
    assert.equal(rotates.sanitize({ ...model(), sweep: 'x' }), null);
    assert.equal(rotates.sanitize({ sweep: 90 }), null);
    //count en pivot horen niet in de geometrie
    assert.deepEqual(Object.keys(rotates.sanitize(model())), ['point', 'azimuth', 'length', 'sweep']);
});

test('interpolate, draaipunt aan het begin: zoals -prot, eerste en laatste op az1 en az2', () => {
    const series = rotates.interpolate(model());
    assert.deepEqual(series.map((p) => p.azimuth), [30, 60, 90, 120]);
    assert.ok(series.every((p) => samePoint(p.point, model().point) && p.length === 40));
    assert.equal(rotates.stepDegrees(model()), 30);
    assert.equal(rotates.endAzimuth(model()), 120);
});

test('tegen de klok in en over noord heen', () => {
    const series = rotates.interpolate(model({ azimuth: 20, sweep: -60, count: 3 }));
    assert.deepEqual(series.map((p) => p.azimuth), [20, 350, 320]);
});

test('een hele omloop: de laatste doorsnede is niet weer de eerste', () => {
    const full = model({ azimuth: 0, sweep: 360, count: 4 });
    assert.deepEqual(rotates.interpolate(full).map((p) => p.azimuth), [0, 90, 180, 270]);
    assert.equal(rotates.stepDegrees(full), 90);
    //net geen hele omloop: gewoon van az1 tot en met az2
    assert.deepEqual(rotates.interpolate(model({ azimuth: 0, sweep: 300, count: 4 })).map((p) => p.azimuth), [0, 100, 200, 300]);
});

test('draaipunt in het midden: elke doorsnede loopt halverwege door het draaipunt, in de gevraagde richting', () => {
    for (const length of [40, 180, 300, 360]) {
        const m = model({ pivot: 'middle', length, sweep: 135 });
        rotates.interpolate(m).forEach((profile, i) => {
            assert.equal(profile.length, length);
            const arc = azimuths.makeArc(profile);
            assert.ok(samePoint(arcs.at(arc, length / 2), m.point, 1e-6), `midden bij lengte ${length}`);
            assert.ok(near(normalizeAngle(azimuths.courseAt(arc, length / 2) - (30 + 45 * i)), 0, 1e-6), `richting bij lengte ${length}`);
        });
    }
});

test('draaipunt in het midden op de evenaar, naar het noorden: het begin op de zuidpool geeft dezelfde lijn', () => {
    const m = model({ point: { lat: 0, lng: 10 }, azimuth: 0, length: 180, sweep: 90, pivot: 'middle', count: 2 });
    const [first] = rotates.interpolate(m);
    const arc = azimuths.makeArc(first);
    assert.ok(samePoint(arcs.at(arc, 90), m.point, 1e-6));
    assert.ok(samePoint(arcs.at(arc, 135), { lat: 45, lng: 10 }, 1e-6));
});

test('turn: de ene rand draait, de andere blijft; voorbij 180° door tot een hele omloop', () => {
    const start = model();
    //de laatste richting 200° verder: 290° draaien, begin blijft
    const last = rotates.turn(start, 'last', 200);
    assert.equal(last.azimuth, 30);
    assert.equal(last.sweep, 290);
    //begrensd op een hele omloop, in beide richtingen
    assert.equal(rotates.turn(start, 'last', 400).sweep, 360);
    assert.equal(rotates.turn(start, 'last', -600).sweep, -360);
    assert.deepEqual(rotates.turnRange(start, 'last'), [-450, 270]);

    //de eerste richting 50° verder: het eind blijft op 120°, er blijft 40° draaien over
    const first = rotates.turn(start, 'first', 50);
    assert.equal(first.azimuth, 80);
    assert.equal(first.sweep, 40);
    assert.equal(rotates.endAzimuth(first), 120);
    //voorbij het eind: de draairichting keert om
    const past = rotates.turn(start, 'first', 120);
    assert.equal(past.sweep, -30);
    assert.equal(rotates.endAzimuth(past), 120);
    assert.deepEqual(rotates.turnRange(start, 'first'), [-270, 450]);

    //afronden op 15°: de gedraaide rand komt op het raster
    assert.equal(rotates.endAzimuth(rotates.turn(start, 'last', 22, 15)), 135);
    assert.equal(rotates.turn(start, 'first', 22, 15).azimuth, 45);

    //met afronden is een hele omloop ook bereikbaar als de vaste rand niet op het raster ligt
    const odd = model({ azimuth: 37 });
    assert.equal(rotates.turn(odd, 'last', 270, 15).sweep, 360);
    assert.equal(rotates.turn(odd, 'last', 265, 15).sweep, 360);
    assert.equal(rotates.turn(odd, 'last', -450, 15).sweep, -360);
    assert.equal(rotates.turn(odd, 'last', 255, 15).sweep, 338);   //eind op 15: 375 - 37
    const whole = rotates.turn(odd, 'first', -270, 15);
    assert.equal(whole.sweep, 360);
    assert.equal(rotates.endAzimuth(whole), 127);
});

test('lengthen: in het midden groeit de doorsnede aan beide kanten; grenzen', () => {
    assert.equal(rotates.lengthen(model(), 10).length, 50);
    assert.equal(rotates.lengthen(model({ pivot: 'middle' }), 10).length, 60);
    assert.equal(rotates.lengthen(model(), 1000).length, 360);
    assert.equal(rotates.lengthen(model(), -1000).length, azimuths.LIMITS.minLength);
    assert.equal(rotates.lengthen(model(), 3.4, 5).length, 45);
    assert.equal(rotates.ray(model({ pivot: 'middle' })).length, 20);
});

test('reverse: andersom draaien, dezelfde doorsnedes in omgekeerde volgorde', () => {
    const back = rotates.reverse(model());
    assert.equal(back.azimuth, 120);
    assert.equal(back.sweep, -90);
    assert.deepEqual(rotates.interpolate(back).map((p) => p.azimuth), [120, 90, 60, 30]);
    assert.deepEqual(paths.reverseSeries(model()), back);
});

test('arcPieces: een boogje om het draaipunt op vaste afstand', () => {
    const pieces = rotates.arcPieces(model());
    const points = pieces.flat();
    assert.ok(points.length > 10);
    assert.ok(points.every((p) => near(angularDistance(25, 36, p.lng, p.lat), 16, 1e-6)));
});

test('slicepath: modus, model met aantal en draaipunt, en terug in de geometrie', () => {
    assert.equal(paths.modeOf(params()), 'rotate');
    //de invoervorm doet er bij rotate niet toe
    assert.equal(paths.modeOf(params({ sliceInput: 'azimuth' })), 'rotate');
    assert.ok(paths.isRotateMode('rotate') && !paths.isPairMode('rotate') && !paths.isSingleMode('rotate') && !paths.isAzimuthMode('rotate'));
    assert.ok(paths.isPairMode('line') && paths.isPairMode('curveAzimuth') && !paths.isPairMode('azimuth'));

    const g = paths.sanitizeSliceGeometry({ rotate: model() });
    assert.deepEqual(g.rotate, { point: { lat: 36, lng: 25 }, azimuth: 30, length: 40, sweep: 90 });
    assert.ok(paths.hasPlacement(g, 'rotate') && !paths.hasPlacement(g, 'simple'));

    //het midden is de standaard
    assert.equal(paths.activeModel(g, params()).pivot, 'middle');
    assert.equal(paths.activeModel(g, params(START)).pivot, 'start');
    assert.equal(paths.activeModel(g, params({ rotatePivot: 'zomaar' })).pivot, 'middle');
    assert.ok(rotates.isFullTurn(model({ sweep: -360 })) && !rotates.isFullTurn(model({ sweep: 359 })));
    assert.equal(paths.activeModel(g, params()).count, 4);
    assert.deepEqual(paths.withActiveModel(g, 'rotate', paths.activeModel(g, params())).rotate, g.rotate);

    assert.equal(paths.profilesOf(g, params()).length, 4);
    assert.deepEqual(paths.profilesOf(paths.sanitizeSliceGeometry(null), params()), []);
});

test('wisselen: de doorsnede wordt de eerste richting, en andersom', () => {
    const single = paths.sanitizeSliceGeometry({ simple: { p1: { lat: 38.5, lng: 20 }, p2: { lat: 34, lng: 26.5 } } });
    const turned = paths.seedPathType(single, 'simple', 'rotate');
    const first = azimuths.fromEndpoints(single.simple);
    assert.ok(samePoint(turned.rotate.point, first.point) && near(turned.rotate.azimuth, first.azimuth) && near(turned.rotate.length, first.length));
    assert.equal(turned.rotate.sweep, 90);
    //de enkele doorsnede zelf blijft staan
    assert.deepEqual(turned.simple, single.simple);

    //een eerder gekozen draaihoek blijft bij opnieuw binnenkomen
    const again = paths.seedPathType({ ...turned, rotate: { ...turned.rotate, sweep: -200 } }, 'simple', 'rotate');
    assert.equal(again.rotate.sweep, -200);

    //terug: de eerste richting als doorsnede, in beide invoervormen
    const g = paths.sanitizeSliceGeometry({ rotate: model({ length: 300 }) });
    assert.deepEqual(paths.seedPathType(g, 'rotate', 'azimuth').azimuth, { point: { lat: 36, lng: 25 }, azimuth: 30, length: 300 });
    const ends = paths.seedPathType(g, 'rotate', 'simple').simple;
    //twee eindpunten: ingekort tot 179°
    assert.ok(samePoint(ends.p1, g.rotate.point) && near(angularDistance(ends.p1.lng, ends.p1.lat, ends.p2.lng, ends.p2.lat), 179, 1e-6));
    //een reeks zonder eigen B blijft leeg (de pagina tekent hem dan nieuw), met B wordt de richting profiel A
    assert.equal(paths.seedPathType(g, 'rotate', 'lineAzimuth').lineAzimuth, null);
    //niet geplaatst: er valt niets mee te nemen
    assert.equal(paths.seedPathType(single, 'rotate', 'simple').rotate, null);
});

test('sliceWithin zet het draaipunt midden in het kaartbeeld', () => {
    const g = paths.sliceWithin({ lat: 40, lng: 170, latSpan: 30, lngSpan: 60 }, null, 'rotate');
    assert.deepEqual(g.rotate, { point: { lat: 40, lng: 170 }, azimuth: 90, length: 15, sweep: 90 });
});

test('velden: lezen, schrijven binnen de grenzen, afgeleide regels', () => {
    const g = paths.sanitizeSliceGeometry({ rotate: model() });
    assert.deepEqual(paths.sliceFields(params()).map((f) => f.key), ['pivotLat', 'pivotLng', 'startAzimuth', 'rotation', 'length']);
    assert.deepEqual(paths.sliceToFields(g, params()), { pivotLat: 36, pivotLng: 25, startAzimuth: 30, rotation: 90, length: 40 });
    assert.deepEqual(paths.sliceToFields(paths.sanitizeSliceGeometry(null), params()), {});

    const typed = paths.fieldsToSlice({ pivotLat: 10, rotation: -360, length: 200 }, g, params());
    assert.deepEqual(typed.rotate, { point: { lat: 10, lng: 25 }, azimuth: 30, length: 200, sweep: -360 });
    //buiten de grenzen telt niet
    const wild = paths.fieldsToSlice({ pivotLat: 95, rotation: 720, length: 9999, startAzimuth: -5 }, g, params());
    assert.deepEqual(wild.rotate, g.rotate);

    const derived = paths.sliceDerived(g, params());
    assert.deepEqual(derived.map((d) => d.label), ['length', 'end azimuth', 'step']);
    assert.equal(derived[1].text, '120.0°');
    assert.equal(derived[2].text, '30.00° per profile');
});
