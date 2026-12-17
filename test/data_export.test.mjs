import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseD3intOutput, layerCsv, sliceCsv, csvOf, valueColumn } from '../src/shared/jobs/data_export.js';

//echte d3int-uitvoer (S40RTS, build/current), gemaakt met dezelfde argumenten als de worker:
//layer 500 km, venster 10° x 6° rond 10E 45N met draaiing 30° (azp 60), stap 1°;
//slice vanaf 10E 45N azimut 60°, 5° lang, 5 tot 200 km, stap 1°
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = (name) => fs.readFileSync(path.join(fixtures, name));

const layerJob = {
    mode: 'layer', modelId: 'S40RTS', product: { type: 'data', wave: 'S' },
    layer: { depth: 500, xazp: 10, yazp: 45, azp: 60, x1: -5, y1: -3, x2: 5, y2: 3, interpolation: 1 },
};
const sliceJob = {
    mode: 'slice', modelId: 'S40RTS', product: { type: 'data', wave: 'S' },
    slice: { x1: 10, y1: 45, azimuth: 60, distance: 5, zMin: 5, zMax: 200 },
    interpolation: { sectionStep: 1 },
};
const rows = (csv) => csv.trim().split('\n').filter((line) => !line.startsWith('#'));
const cells = (line) => line.split(',');

test('layer: raster van boven naar beneden, elke cel met lon/lat uit het gekantelde stelsel', () => {
    const grid = parseD3intOutput(read('d3int_layer_500km.data'));
    assert.equal(grid.type, 3);
    assert.deepEqual([grid.nx, grid.ny, grid.x1, grid.dx, grid.y2], [11, 7, -5, 1, 3]);
    assert.equal(grid.values.length, 77);

    const csv = layerCsv(grid, layerJob, { version: '1.0.0', created: new Date(Date.UTC(2026, 9, 30, 12)), model: 'S40RTS' });
    const lines = rows(csv);
    assert.equal(lines[0], 'lon,lat,x_deg,y_deg,dvv_percent');
    assert.equal(lines.length, 78);
    //eerste cel: linksboven (x = -5, y = 3); de lon/lat zijn getoetst tegen d3int zelf (venster rond dat punt)
    const first = cells(lines[1]);
    assert.deepEqual(first.slice(2, 4), ['-5.0000', '3.0000']);
    assert.ok(Math.abs(Number(first[0]) - 1.771) < 0.001 && Math.abs(Number(first[1]) - 44.808) < 0.001, lines[1]);
    assert.equal(Number(first[4]), grid.values[0]);
    //het midden van het venster is het middelpunt zelf
    const centre = cells(lines[1 + 3 * 11 + 5]);
    assert.deepEqual(centre.slice(0, 4), ['10.0000', '45.0000', '0.0000', '0.0000']);
    //laatste cel: rechtsonder
    const last = cells(lines[77]);
    assert.deepEqual(last.slice(2, 4), ['5.0000', '-3.0000']);
    assert.ok(Math.abs(Number(last[0]) - 18.199) < 0.001 && Math.abs(Number(last[1]) - 44.602) < 0.001, lines[77]);

    assert.match(csv, /^# HADES 1\.0\.0 data export 2026-10-30T12:00:00\.000Z\n# kind: layer\n# model: S40RTS\n# value: S-wave velocity anomaly dv\/v \(%\)\n# depth: 500 km\n/);
    assert.match(csv, /# window: centre 10\.00 E 45\.00 N; rotation 30\.00 deg; x -5\.00 to 5\.00 and y -3\.00 to 3\.00 deg in the rotated frame; step 1 deg/);
});

test('slice: driehoeken worden unieke punten op afstand × modeldiepte, langs de grootcirkel', () => {
    const section = parseD3intOutput(read('d3int_slice_5deg.data'));
    assert.equal(section.type, 7);
    const depths = [...new Set(section.points.map((p) => p.z))];
    assert.equal(section.points.length, 6 * depths.length, 'zes afstanden per modeldiepte');
    assert.deepEqual(depths.slice(0, 2), [5, 29.997]);

    const csv = sliceCsv(section, sliceJob, { version: '1.0.0', created: new Date(0), model: 'S40RTS' });
    const lines = rows(csv);
    assert.equal(lines[0], 'distance_deg,distance_km,lon,lat,depth_km,dvv_percent');
    assert.equal(lines.length, section.points.length + 1);
    //het beginpunt ligt op de startcoördinaat; de eerste waarde is die van het bovenste punt
    assert.deepEqual(cells(lines[1]).slice(0, 5), ['0.0000', '0.0', '10.0000', '45.0000', '5']);
    assert.equal(Number(cells(lines[1])[5]), section.points[0].v);
    //5° verderop langs azimut 60: getoetst tegen d3int (venster rond dat punt)
    const far = cells(lines[lines.length - 1]);
    assert.equal(far[0], '5.0000');
    assert.equal(far[1], '556.0');
    assert.ok(Math.abs(Number(far[2]) - 16.393) < 0.001 && Math.abs(Number(far[3]) - 47.327) < 0.001, far.join(','));
    assert.match(csv, /# profile: from 10\.00 E 45\.00 N; azimuth 60\.00 deg; length 5\.00 deg; depths 5 to 200 km/);
});

test('type 7 in meerdere blokken (d3int spoelt tussendoor): alle punten, elk één keer', () => {
    //de teller is het aantal punten (drietallen) in het blok
    const text = ' 7 6\n 0 5 1.5 1 5 2.5 0 30 3.5 1 5 2.5 1 30 4.5 0 30 3.5\n 7 3\n 1 30 4.5 2 30 5.5 2 5 6.5\n';
    const section = parseD3intOutput(text);
    assert.deepEqual(section.points, [
        { x: 0, z: 5, v: 1.5 }, { x: 0, z: 30, v: 3.5 }, { x: 1, z: 5, v: 2.5 }, { x: 1, z: 30, v: 4.5 },
        { x: 2, z: 5, v: 6.5 }, { x: 2, z: 30, v: 5.5 },
    ]);
});

test('kapotte of onbekende uitvoer geeft een melding', () => {
    assert.throws(() => parseD3intOutput(''), /empty/);
    assert.throws(() => parseD3intOutput('3 2 2 1 0 1 1 0 1 1\n1 2 3'), /incomplete/);
    assert.throws(() => parseD3intOutput('7 2\n0 5 1'), /incomplete/);
    assert.throws(() => parseD3intOutput('9 1'), /Unknown data type 9/);
    assert.throws(() => layerCsv({ type: 7, points: [] }, layerJob), /expects a grid/);
});

test('de kopregels bevatten geen komma (Excel leest dan alles in één keer)', () => {
    for (const csv of [csvOf(read('d3int_layer_500km.data'), layerJob, { model: 'S40RTS' }), csvOf(read('d3int_slice_5deg.data'), sliceJob, { model: 'S40RTS' })]) {
        const head = csv.split('\n').filter((line) => line.startsWith('#'));
        assert.ok(head.length >= 6);
        assert.ok(head.every((line) => !line.includes(',')), head.join('\n'));
    }
});

test('csvOf kiest op de mode; de waardekolom volgt het product', () => {
    const csv = csvOf(read('d3int_layer_500km.data'), { ...layerJob, product: { type: 'temperature', wave: 'S' } });
    assert.equal(rows(csv)[0], 'lon,lat,x_deg,y_deg,temperature_K');
    assert.match(csv, /# value: temperature \(K\)/);
    assert.equal(rows(csvOf(read('d3int_slice_5deg.data'), { ...sliceJob, product: { type: 'votemap' } }))[0], 'distance_deg,distance_km,lon,lat,depth_km,votes');
    assert.deepEqual(valueColumn({ type: 'data' }), { column: 'dvv_percent', description: 'velocity anomaly dv/v (%)' });
});
