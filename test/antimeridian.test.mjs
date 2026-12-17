import test from 'node:test';
import assert from 'node:assert/strict';

import { splitLineAtAntimeridian, clipRingToWorlds, densifyMeridians, densifyPoleEdges } from '../src/shared/geo/antimeridian.js';

const lngs = (piece) => piece.map((p) => p.lng);

test('zonder middenmeridiaan knipt een lijn op ±180', () => {
    const pieces = splitLineAtAntimeridian([{ lat: 0, lng: 170 }, { lat: 0, lng: 190 }]);
    assert.deepEqual(pieces.map(lngs), [[170, 180], [-180, -170]]);
});

test('met de middenmeridiaan op 180 ligt de kaartrand op 0 (en 360): een lijn over Greenwich wordt daar geknipt', () => {
    const pieces = splitLineAtAntimeridian([{ lat: 10, lng: -10 }, { lat: 10, lng: 10 }], 180);
    assert.deepEqual(pieces.map(lngs), [[350, 360], [0, 10]]);
    //een lijn over de datumgrens blijft heel, in de wereld 0..360
    const whole = splitLineAtAntimeridian([{ lat: 0, lng: 170 }, { lat: 0, lng: 190 }], 180);
    assert.deepEqual(whole.map(lngs), [[170, 190]]);
    //een stuk dat al in -180..180 ligt en de datumgrens niet raakt komt in 0..360 terecht
    const west = splitLineAtAntimeridian([{ lat: 0, lng: -170 }, { lat: 0, lng: -160 }], 180);
    assert.deepEqual(west.map(lngs), [[190, 200]]);
});

test('met de middenmeridiaan op -90 (270E) wordt een ring rond 90E in tweeën geknipt, elk in -270..90', () => {
    const ring = [{ lat: -10, lng: 80 }, { lat: -10, lng: 100 }, { lat: 10, lng: 100 }, { lat: 10, lng: 80 }];
    const pieces = clipRingToWorlds(ring, -90);
    assert.equal(pieces.length, 2);
    for (const piece of pieces) for (const p of piece) assert.ok(p.lng >= -270 && p.lng <= 90, `${p.lng}`);
    const edges = pieces.map((piece) => lngs(piece).filter((l) => l === 90 || l === -270).length);
    assert.ok(edges.every((n) => n >= 2), 'elk stuk sluit op de knipmeridiaan');
});

test('densifyMeridians zet tussenpunten op elke zijde die langs een meridiaan loopt, en nergens anders', () => {
    const ring = [{ lat: 10, lng: 180 }, { lat: 10, lng: 170 }, { lat: -5, lng: 170 }, { lat: -5, lng: 180 }];
    const out = densifyMeridians([...ring, ring[0]], 2);
    //de zijde van 10 naar -5 op 170: zeven tussenpunten (8, 6, 4, 2, 0, -2, -4); die van -5 naar 10 op 180 ook zeven
    assert.equal(out.length, ring.length + 1 + 14);
    assert.deepEqual(out.filter((p) => p.lng === 180).map((p) => p.lat), [10, -5, -3, -1, 1, 3, 5, 7, 9, 10]);
    assert.deepEqual(out.filter((p) => p.lng === 170).map((p) => p.lat), [10, 8, 6, 4, 2, 0, -2, -4, -5]);
    const parallel = [{ lat: 10, lng: 0 }, { lat: 10, lng: 60 }];
    assert.deepEqual(densifyMeridians(parallel), parallel, 'langs een parallel: niets');
});

test('densifyPoleEdges zet tussenpunten op een zijde langs een pool (de sluitnaad van een poolkap), en nergens anders', () => {
    const cap = [{ lat: 60, lng: 10 }, { lat: 90, lng: 10 }, { lat: 90, lng: 370 }, { lat: 60, lng: 370 }];
    const out = densifyPoleEdges(cap, 90);
    assert.deepEqual(out.map((p) => [p.lat, p.lng]), [[60, 10], [90, 10], [90, 100], [90, 190], [90, 280], [90, 370], [60, 370]]);
    const south = densifyPoleEdges([{ lat: -90, lng: 180 }, { lat: -90, lng: -180 }], 120);
    assert.deepEqual(south.map((p) => p.lng), [180, 60, -60, -180]);
    const other = [{ lat: 80, lng: 0 }, { lat: 80, lng: 60 }, { lat: 90, lng: 60 }, { lat: 60, lng: 60 }];
    assert.deepEqual(densifyPoleEdges(other), other, 'een parallel onder de pool en een meridiaan: niets');
});
