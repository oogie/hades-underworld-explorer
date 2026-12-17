// De doorsnede als beginpunt + azimut + lengte (geo/sliceazimuth.js): omrekenen van en naar twee
// eindpunten, de gebaren van de drie grepen en lijnen langer dan 180°.

import test from 'node:test';
import assert from 'node:assert/strict';

import * as azimuths from '../src/shared/geo/sliceazimuth.js';
import * as arcs from '../src/shared/geo/slicearc.js';
import { angularDistance, bearing, normalizeAngle } from '../src/shared/geo/sphere.js';
import { splitLineAtAntimeridian, unwrap } from '../src/shared/geo/antimeridian.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
const samePoint = (p, q, eps = 1e-6) => angularDistance(p.lng, p.lat, q.lng, q.lat) < eps;
const model = (length = 60, azimuth = 45) => ({ point: { lat: 10, lng: 20 }, azimuth, length });


test('van eindpunten en terug is dezelfde lijn', () => {
    const profile = { p1: { lat: 38.5, lng: 20 }, p2: { lat: 34, lng: 26.5 } };
    const m = azimuths.fromEndpoints(profile);
    assert.ok(samePoint(m.point, profile.p1));
    assert.ok(near(m.length, angularDistance(20, 38.5, 26.5, 34)));
    assert.ok(m.azimuth >= 0 && m.azimuth < 360);

    const back = azimuths.toEndpoints(m);
    assert.equal(back.shortened, false);
    assert.ok(samePoint(back.profile.p1, profile.p1) && samePoint(back.profile.p2, profile.p2));
});

test('naar eindpunten kort een lijn langer dan 179° in, vanaf het beginpunt', () => {
    for (const length of [180, 270, 360]) {
        const back = azimuths.toEndpoints(model(length));
        assert.equal(back.shortened, true);
        assert.ok(near(angularDistance(20, 10, back.profile.p2.lng, back.profile.p2.lat), 179));
        assert.ok(near(bearing(20, 10, back.profile.p2.lng, back.profile.p2.lat), 45));
    }
    assert.equal(azimuths.toEndpoints(model(179)).shortened, false);
});

test('eindpunt: 180° is de tegenvoeter, 360° het beginpunt zelf, 270° langs de evenaar', () => {
    assert.ok(samePoint(azimuths.endPoint(model(180)), { lat: -10, lng: -160 }));
    assert.ok(samePoint(azimuths.endPoint(model(360)), { lat: 10, lng: 20 }));
    assert.ok(samePoint(azimuths.endPoint({ point: { lat: 0, lng: 0 }, azimuth: 90, length: 270 }), { lat: 0, lng: -90 }));
});

test('de lijn wordt vanaf het punt langs de azimut bemonsterd, ook voorbij 180°', () => {
    const m = { point: { lat: 0, lng: 0 }, azimuth: 90, length: 270 };
    const arc = azimuths.makeArc(m);
    const line = arcs.segment(arc, 0, arc.length);
    //langs de evenaar naar het oosten: de lengtegraad loopt door van 0 tot 270
    assert.ok(near(line[0].lng, 0) && near(line[line.length - 1].lng, 270));
    for (let i = 1; i < line.length; i++) assert.ok(line[i].lng > line[i - 1].lng && Math.abs(line[i].lat) < 1e-9);

    //op de kaart geknipt op de datumgrens: twee stukken, elk binnen -180..180
    const pieces = arcs.linePieces(arc);
    assert.equal(pieces.length, 2);
    for (const piece of pieces) for (const p of piece) assert.ok(p.lng >= -180 - 1e-9 && p.lng <= 180 + 1e-9);
});

test('360° is een gesloten cirkel; op een kaart met een andere middenmeridiaan zonder sprongen', () => {
    const arc = azimuths.makeArc(model(360, 30));
    const line = arcs.segment(arc, 0, arc.length);
    assert.ok(samePoint(line[0], line[line.length - 1]));
    //elke stap is even lang: de hele omloop wordt afgelegd
    let total = 0;
    for (let i = 1; i < line.length; i++) total += angularDistance(line[i - 1].lng, line[i - 1].lat, line[i].lng, line[i].lat);
    assert.ok(near(total, 360, 1e-6));

    for (const lon0 of [0, 90, -90, 180]) {
        const cut = arcs.linePieces(arc).flatMap((piece) => splitLineAtAntimeridian(unwrap(piece), lon0));
        for (const piece of cut) {
            for (let i = 1; i < piece.length; i++) assert.ok(Math.abs(piece[i].lng - piece[i - 1].lng) < 60, `sprong bij lon0 ${lon0}`);
        }
    }
});

test('puntgreep: het punt verhuist, azimut en lengte blijven; de breedte blijft binnen de grens', () => {
    const moved = azimuths.movePoint(model(270), 200, 95);
    assert.deepEqual(moved, { point: { lat: 89, lng: -160 }, azimuth: 45, length: 270 });
});

test('draaigreep: de lijn loopt daarna door het aangewezen punt; afronden op 15°', () => {
    const turned = azimuths.pointAt(model(270), 50, 30);
    assert.ok(near(turned.azimuth, azimuths.compass(bearing(20, 10, 50, 30))));
    assert.ok(Math.abs(azimuths.along(turned, 50, 30) - angularDistance(20, 10, 50, 30)) < 1e-6);
    assert.equal(turned.length, 270);
    assert.deepEqual(turned.point, { lat: 10, lng: 20 });

    assert.equal(azimuths.pointAt(model(), 50, 30, 15).azimuth % 15, 0);
    //een greep achter het beginpunt: de lijn loopt van het aangewezen punt af
    const away = azimuths.pointAt(model(270), 50, 30, 0, 180);
    assert.ok(near(away.azimuth, azimuths.compass(bearing(20, 10, 50, 30) + 180)));
    assert.ok(Math.abs(azimuths.along(away, 50, 30) + angularDistance(20, 10, 50, 30)) < 1e-6);
    //westwaarts: de azimut blijft 0..360
    const west = azimuths.pointAt(model(), 0, 10).azimuth;
    assert.ok(west > 180 && west < 360);
    //op het beginpunt zelf is er geen richting: de lijn blijft
    assert.deepEqual(azimuths.pointAt(model(), 20, 10), model());
});

test('lengtegreep: de aanwijzer geprojecteerd op de lijn, het verschil komt bij de lengte', () => {
    const m = model(60);
    const arc = azimuths.makeArc(m);
    //een punt 5° en een punt 25° langs de lijn, elk een stukje ernaast: alleen de afstand langs de lijn telt
    const p5 = arcs.at(arc, 5);
    const p25 = arcs.at(arc, 25);
    const grabbed = azimuths.along(m, p5.lng, p5.lat + 0.3);
    const released = azimuths.along(m, p25.lng, p25.lat + 0.3);
    assert.ok(Math.abs(released - grabbed - 20) < 0.5);
    assert.ok(near(azimuths.along(m, p25.lng, p25.lat), 25));

    assert.equal(azimuths.lengthen(m, 20).length, 80);
    assert.equal(azimuths.lengthen(m, -20).length, 40);
    //grenzen 0,5..360 en afronden op de stap
    assert.equal(azimuths.lengthen(m, -100).length, 0.5);
    assert.equal(azimuths.lengthen(m, 500).length, 360);
    assert.equal(azimuths.lengthen(m, 12.4, 5).length, 70);
    assert.equal(azimuths.lengthen(m, -70, 5).length, 0.5);
    //terug voorbij het beginpunt met reverse: de lijn keert om en groeit aan de andere kant, over dezelfde grootcirkel
    const turned = azimuths.lengthen(m, -100, 0, true);
    assert.deepEqual(turned, { point: m.point, azimuth: 225, length: 40 });
    assert.ok(samePoint(azimuths.endPoint(turned), arcs.at(arc, -40)));
    assert.equal(azimuths.lengthen(m, -60.2, 0, true).length, 0.5, 'vlak bij nul blijft de kleinste lengte');
    assert.equal(azimuths.lengthen(m, -600, 0, true).length, 360);
    assert.deepEqual(azimuths.lengthen(m, -72.4, 5, true), { point: m.point, azimuth: 225, length: 10 });
    assert.equal(azimuths.lengthen({ ...m, azimuth: 300 }, -100, 0, true).azimuth, 120);
    assert.equal(azimuths.lengthen(m, -20, 0, true).azimuth, 45, 'korter maar niet voorbij nul: de richting blijft');
    assert.deepEqual(azimuths.lengthen(m, 20).point, m.point);
    assert.equal(azimuths.lengthen(m, 20).azimuth, 45);
});

test('lengtegreep voorbij 180°: de afgelegde weg stap voor stap optellen loopt door tot 360°', () => {
    //zoals slice_tool.js het doet: het verschil met de vorige stand, genormaliseerd naar -180..180
    const m = model(10);
    const arc = azimuths.makeArc(m);
    let x = azimuths.along(m, arcs.at(arc, 2).lng, arcs.at(arc, 2).lat);
    let travelled = 0;
    for (let at = 12; at <= 352; at += 10) {
        const p = arcs.at(arc, at);
        const next = azimuths.along(m, p.lng, p.lat);
        travelled += normalizeAngle(next - x);
        x = next;
    }
    assert.ok(near(travelled, 350, 1e-6));
    assert.equal(azimuths.lengthen(m, travelled).length, 360);
});

test('omdraaien: dezelfde lijn andersom, ook bij 270° en 360°', () => {
    for (const length of [60, 270, 360]) {
        const m = model(length);
        const flipped = azimuths.flip(m);
        assert.ok(samePoint(flipped.point, azimuths.endPoint(m)));
        assert.ok(samePoint(azimuths.endPoint(flipped), m.point), `eind van de omgekeerde lijn is het oude begin (${length})`);
        //halverwege liggen beide op hetzelfde punt
        assert.ok(samePoint(azimuths.centre(flipped), azimuths.centre(m)));
    }
    assert.ok(near(azimuths.flip(model(360)).azimuth, 225));
});

test('courseAt: de koers langs de lijn; op de evenaar blijft hij 90', () => {
    const equator = azimuths.makeArc({ point: { lat: 0, lng: 0 }, azimuth: 90, length: 300 });
    for (const x of [0, 100, 200, 300]) assert.ok(near(azimuths.courseAt(equator, x), 90));
    const arc = azimuths.makeArc(model(100));
    assert.ok(near(azimuths.courseAt(arc, 0), 45));
    const a = arcs.at(arc, 50);
    const b = arcs.at(arc, 50.001);
    assert.ok(Math.abs(azimuths.courseAt(arc, 50) - azimuths.compass(bearing(a.lng, a.lat, b.lng, b.lat))) < 1e-3);
});
