import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeWindow, windowWithin, windowCorners, toLayerFields, globalCentre }
    from '../src/shared/geo/layerwindow.js';

test('sanitizeWindow trekt getypte waarden binnen de grenzen', () => {
    const w = sanitizeWindow({ lat: 95, lng: 190, a: 500, b: -3, rotation: 370 });
    assert.equal(w.lat, 89);
    assert.equal(w.lng, -170);
    assert.equal(w.a, 180);
    assert.equal(w.b, 3);
    assert.equal(w.rotation, 10);
});

test('sanitizeWindow rondt alles op twee decimalen af, net als wat naar de backend gaat', () => {
    const w = sanitizeWindow({ lat: 45.123456, lng: 10.005, a: 0.4049, b: 1.2345, rotation: 15.555 });
    assert.deepEqual(w, { lat: 45.12, lng: 10.01, a: 0.4, b: 1.23, rotation: 15.56 });
    const fields = toLayerFields({ mode: 'windowed' }, { lat: 45.123456, lng: 10, a: 0.4, b: 0.4, rotation: 0 });
    assert.deepEqual(fields, { xazp: 10, yazp: 45.12, azp: 90, x1: -0.4, y1: -0.4, x2: 0.4, y2: 0.4 });
});

test('sanitizeWindow valt terug op de default voor onzin', () => {
    const w = sanitizeWindow({ lat: 'x', a: NaN });
    assert.equal(w.lat, 45);
    assert.equal(w.a, 20);
});

test('windowWithin maakt een venster van een kwart van het kaartbeeld', () => {
    const w = windowWithin({ lat: 10, lng: 20, latSpan: 40, lngSpan: 80 });
    assert.deepEqual(w, { lat: 10, lng: 20, a: 20, b: 10, rotation: 0 });
});

test('toLayerFields windowed: middelpunt, azimut en venster in het gekantelde stelsel', () => {
    const fields = toLayerFields({ mode: 'windowed' }, { lat: 45, lng: 10, a: 20, b: 10, rotation: 15 });
    assert.deepEqual(fields, { xazp: 10, yazp: 45, azp: 75, x1: -20, y1: -10, x2: 20, y2: 10 });
});

test('toLayerFields global: presets geven de hele bol', () => {
    assert.deepEqual(toLayerFields({ mode: 'global', globalView: 'atlantic' }, null),
        { xazp: 0, yazp: 0, azp: 90, x1: -180, y1: -90, x2: 180, y2: 90 });
    assert.equal(toLayerFields({ mode: 'global', globalView: 'pacific' }, null).xazp, 180);
    assert.equal(toLayerFields({ mode: 'global', globalView: 'southpole' }, null).yazp, -89.9);
});

test('toLayerFields global free: middelpunt en draaiing uit het venster', () => {
    const fields = toLayerFields({ mode: 'global', globalView: 'free' }, { lat: 30, lng: -60, a: 5, b: 5, rotation: 20 });
    assert.deepEqual(fields, { xazp: -60, yazp: 30, azp: 70, x1: -180, y1: -90, x2: 180, y2: 90 });
    assert.deepEqual(globalCentre('free', null), { lng: 10, lat: 45, rotation: 0 });
});

test('windowCorners: vier hoeken, ongedraaid venster om de evenaar is symmetrisch', () => {
    const c = windowCorners({ lat: 0, lng: 0, a: 20, b: 10, rotation: 0 });
    assert.equal(c.length, 4);
    assert.ok(Math.abs(c[0].lng + 20) < 1e-6 && Math.abs(c[0].lat + 10) < 1e-6);
    assert.ok(Math.abs(c[2].lng - 20) < 1e-6 && Math.abs(c[2].lat - 10) < 1e-6);
});
