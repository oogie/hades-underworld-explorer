import test from 'node:test';
import assert from 'node:assert/strict';

import { createProgress, curve, DEFAULT_MS } from '../src/shared/jobs/creation_progress.js';

//tijd in eigen hand, geen ticker
function tracker(options = {}) {
    let t = 0;
    const updates = [];
    const p = createProgress({ frames: 150, now: () => t, timers: null, onUpdate: (s) => updates.push(s), ...options });
    return { p, updates, tick: (ms) => { t += ms; } };
}

const section = (snapshot, key) => snapshot.sections.find((s) => s.key === key);
const frameMs = (kind) => Object.entries(DEFAULT_MS[kind]).filter(([k]) => k !== 'convert').reduce((sum, [, ms]) => sum + ms, 0);

test('drie vakken; het rekenwerk het breedst', () => {
    const { p } = tracker();
    const s = p.snapshot();
    assert.deepEqual(s.sections.map((x) => x.key), ['frames', 'create', 'save']);
    const w = Object.fromEntries(s.sections.map((x) => [x.key, x.weight]));
    assert.ok(w.frames > w.create && w.create > w.save);
    assert.equal(section(s, 'create').label, 'create images');
    assert.equal(section(tracker({ video: true }).p.snapshot(), 'create').label, 'create video');
    assert.equal(section(tracker({ frames: 1 }).p.snapshot(), 'create').label, 'create image');
});

test('de curve loopt lineair tot 0,9 op de verwachte tijd en staat daarna nooit stil', () => {
    assert.equal(curve(0, 1000), 0);
    assert.ok(Math.abs(curve(500, 1000) - 0.45) < 1e-9);
    assert.ok(Math.abs(curve(1000, 1000) - 0.9) < 1e-9);
    assert.ok(curve(3000, 1000) > curve(2000, 1000) && curve(3000, 1000) < 1);
});

test('de teller is exact; binnen een frame volgt de balk de fasen van de worker', () => {
    const { p, tick } = tracker({ kind: 'slice' });
    p.frames(0, 150);
    assert.equal(section(p.snapshot(), 'frames').counter, '0/150');
    const total = frameMs('slice');

    //vóór de eerste fase: het model laden (prepare), op tijd tegen de verwachting
    tick(DEFAULT_MS.slice.prepare / 2);
    const expectedPrepare = DEFAULT_MS.slice.prepare * 0.45 / total / 150;
    assert.ok(Math.abs(section(p.snapshot(), 'frames').fill - expectedPrepare) < 1e-9, 'halverwege het laden');

    //de worker meldt P: alles ervoor telt als afgerond, ongeacht de klok (prepare is nu 400 gemeten)
    p.phase('run-p');
    const measured = total - DEFAULT_MS.slice.prepare / 2;
    const before = measured - DEFAULT_MS.slice.plot;
    assert.ok(Math.abs(section(p.snapshot(), 'frames').fill - before / measured / 150) < 1e-9, 'de fasen vóór P staan vol');
    tick(DEFAULT_MS.slice.plot * 10);
    assert.ok(section(p.snapshot(), 'frames').fill < 1 / 150, 'loopt niet voorbij het frame');
    assert.ok(section(p.snapshot(), 'frames').fill > 0.98 / 150, 'maar kruipt er wel naartoe');

    p.frames(1, 150);
    assert.equal(section(p.snapshot(), 'frames').counter, '1/150');
    assert.equal(section(p.snapshot(), 'create').fill, 0, 'latere vakken staan leeg');
    p.frames(150, 150);
    assert.equal(section(p.snapshot(), 'frames').fill, 1);
});

test('een afgeronde fase leert de verwachting voor het volgende frame; het eerste frame wordt onthouden', () => {
    const { p, tick } = tracker({ kind: 'layer', frames: 2 });
    p.frames(0, 2);
    tick(1000);                 //prepare duurde 1000 in plaats van 400
    p.phase('load-manifest');
    tick(10);
    p.phase('run-d3int-layer');
    tick(300);
    p.phase('run-p');
    tick(600);
    p.frames(1, 2);
    //tweede frame: prepare is nu 1000 verwacht, dus na 500 ms staat prepare op 0,45
    tick(500);
    const expected = { ...DEFAULT_MS.layer, prepare: 1000, engine: 10, d3int: 300, plot: 600 };
    const total = ['prepare', 'engine', 'model', 'd3int', 'temperature', 'plot'].reduce((sum, k) => sum + expected[k], 0);
    assert.ok(Math.abs(section(p.snapshot(), 'frames').fill - (1 + 1000 * 0.45 / total) / 2) < 1e-9);
    assert.deepEqual(p.learned(), { prepare: 1000, engine: 10, d3int: 300, plot: 600 });
});

test('een eigen verwachting gaat vóór de tabel', () => {
    const { p, tick } = tracker({ kind: 'layer', frames: 1, expect: { prepare: 2000 } });
    p.frames(0, 1);
    tick(1000);
    const total = frameMs('layer') - DEFAULT_MS.layer.prepare + 2000;
    assert.ok(Math.abs(section(p.snapshot(), 'frames').fill - 2000 * 0.45 / total) < 1e-9);
});

test('bij één frame staat de fase in de teller', () => {
    const { p } = tracker({ frames: 1, kind: 'slice' });
    p.frames(0, 1);
    assert.equal(p.snapshot().active, 'frames');
    assert.equal(section(p.snapshot(), 'frames').counter, 'loading model');
    p.phase('run-d3int-bathymetry');
    assert.equal(section(p.snapshot(), 'frames').counter, 'bathymetry');
    p.phase('run-p');
    assert.equal(section(p.snapshot(), 'frames').counter, 'plotting');
    p.frames(1, 1);
    assert.equal(section(p.snapshot(), 'frames').counter, null);
});

test('plaatjes converteren loopt per frame op tijd en leert de conversieduur', () => {
    const { p, tick } = tracker({ frames: 2, expect: { convert: 1000 } });
    p.frames(2, 2);
    p.create(0, 2);
    assert.equal(section(p.snapshot(), 'create').counter, '0/2');
    tick(500);
    assert.ok(Math.abs(section(p.snapshot(), 'create').fill - 0.45 / 2) < 1e-9);
    tick(1500);   //dit frame duurde 2000
    p.create(1, 2);
    assert.ok(Math.abs(section(p.snapshot(), 'create').fill - 0.5) < 1e-9);
    tick(1000);   //nu is 2000 verwacht: halverwege
    assert.ok(Math.abs(section(p.snapshot(), 'create').fill - (1 + 0.45) / 2) < 1e-9);
    p.create(2, 2);
    assert.equal(section(p.snapshot(), 'create').fill, 1);
    assert.equal(p.learned().convert, 2000);
});

test('video: de meetronde is een klein deel zonder teller, het coderen de rest', () => {
    const { p } = tracker({ video: true, frames: 4 });
    p.frames(4, 4);
    p.create(4, 4, 'measure');
    assert.equal(section(p.snapshot(), 'create').counter, null);
    assert.ok(Math.abs(section(p.snapshot(), 'create').fill - 0.1) < 1e-9);
    p.create(2, 4, 'encode');
    assert.equal(section(p.snapshot(), 'create').counter, '2/4');
    assert.ok(Math.abs(section(p.snapshot(), 'create').fill - 0.55) < 1e-9);
    p.save(2, 5);
    assert.equal(section(p.snapshot(), 'save').counter, null, 'save to disk heeft geen teller');
    p.save(5, 5);
    assert.equal(section(p.snapshot(), 'save').fill, 1);
});

test('na stop komen er geen updates meer', () => {
    const { p, updates } = tracker();
    p.frames(1, 2);
    const n = updates.length;
    p.stop();
    p.frames(2, 2);
    assert.equal(updates.length, n);
});

test('de snapshot geeft de verstreken tijd mee', () => {
    const { p, tick } = tracker();
    tick(61000);
    assert.equal(p.snapshot().elapsedMs, 61000);
});

test('een overgeslagen fase telt niet mee: zonder bathymetrie komt plotting direct na temperature', () => {
    const { p, tick } = tracker({ frames: 1, kind: 'slice', skip: ['bathymetry'] });
    p.frames(0, 1);
    p.phase('run-temperature-converter');
    p.phase('run-p');
    tick(DEFAULT_MS.slice.plot);
    //alle fasen vóór plot zijn verstreken (prepare en temperature zijn als 1 ms gemeten), plus 0,9 van plot
    //zelf; bathymetry zit niet in het totaal
    const { engine, model, d3int, plot } = DEFAULT_MS.slice;
    const passed = 1 + engine + model + d3int + 1;
    const total = passed + plot;
    assert.ok(Math.abs(section(p.snapshot(), 'frames').fill - (passed + 0.9 * DEFAULT_MS.slice.plot) / total) < 1e-9);
    assert.equal(section(p.snapshot(), 'frames').counter, 'plotting');
});
