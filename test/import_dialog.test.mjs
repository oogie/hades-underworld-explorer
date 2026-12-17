// Het rekenwerk van de importdialoog (import_summary.js): gradenopmaak, de typeregel op de kaart, de
// samenvatting van een gevalideerde descriptor, de votemap-tekst en -waarschuwing en de uitleg bij
// een validatiefout. De dialoog zelf (Mithril) wordt in de browser getoetst.
import test from 'node:test';
import assert from 'node:assert/strict';

import { inspectD3intFile, ERROR_CODES } from '../src/shared/tomo_backend/d3int_inspector.js';
import { formatDegrees, formatNumber, gridLine, gridExtent, isConventional, summaryOf, voteSummary, looksLikeVotes, explainError, VOTE_WARNING }
    from '../src/app_hades/pages/models/import_summary.js';
import { asciiFixture, gridFixture } from './_d3int_fixtures.mjs';


const row = (summary, label) => summary.find((item) => item.label === label)?.value;

test('formatDegrees: hele graden zonder komma, anders hoogstens vier decimalen', () => {
    assert.equal(formatDegrees(1), '1°');
    assert.equal(formatDegrees(0.5), '0.5°');
    assert.equal(formatDegrees(0.8), '0.8°');
    assert.equal(formatDegrees(0.25), '0.25°');
    assert.equal(formatDegrees(1.00001), '1°');
    assert.equal(formatDegrees(0.33333), '0.3333°');
    assert.equal(formatDegrees(NaN), '?');
});

test('formatNumber: hoogstens drie decimalen', () => {
    assert.equal(formatNumber(2880), '2880');
    assert.equal(formatNumber(-2.5), '-2.5');
    assert.equal(formatNumber(1.23456), '1.235');
});

test('gridLine: type, raster, dieptes, bereik en het aparte layerbestand', () => {
    const grid = { nx: 360, ny: 180, nz: 99, dx: 1, dy: 1 };
    assert.equal(gridLine({ classification: 'P', grid, depthRangeKm: { min: 0, max: 2880 } }), 'P-wave velocity · 1° × 1° · 99 depths · 0–2880 km');
    assert.equal(gridLine({ classification: 'votemap', grid: { ...grid, dx: 0.5, dy: 0.8, nz: 1 }, depthRangeKm: { min: 100, max: 100 }, separateLayer: true }),
        'vote map · 0.5° × 0.8° · 1 depth · 100–100 km · separate layer file');
    assert.equal(gridLine({ classification: 'S' }), 'S-wave velocity');
});

test('gridExtent en isConventional: celgrenzen bij igr=0, knooppunten bij igr=1', async () => {
    //igr=0: 4 cellen van 90° vanaf -180 → tot 180; igr=1: 4 knooppunten → tot 90
    const boundaries = await inspectD3intFile(gridFixture([4, 2, 2, 90, 90, -180, -90, 0, 0, 90, 0, 1], [0, 100, 200]));
    assert.deepEqual(gridExtent(boundaries), { x1: -180, y1: -90, x2: 180, y2: 90 });
    assert.equal(isConventional(boundaries), true);

    const nodes = await inspectD3intFile(gridFixture([4, 2, 2, 90, 90, -180, -90, 10, 20, 45, 1, 1], [0, 100]));
    assert.deepEqual(gridExtent(nodes), { x1: -180, y1: -90, x2: 90, y2: 0 });
    assert.equal(isConventional(nodes), false);
});

test('summaryOf: de regels voor een globaal en een regionaal bestand', async () => {
    const file = gridFixture([4, 2, 2, 90, 90, -180, -90, 0, 0, 90, 0, 1], [0, 100, 2880], { max: 7, name: 'global.asc' });
    const summary = summaryOf(await inspectD3intFile(file));
    assert.deepEqual(summary.map((item) => item.label), ['Grid', 'Spacing', 'Longitude', 'Latitude', 'Depths', 'Values', 'File size']);
    assert.equal(row(summary, 'Grid'), '4 × 2 × 2 (ascii, global)');
    assert.equal(row(summary, 'Spacing'), '90° × 90°');
    assert.equal(row(summary, 'Longitude'), '−180° to 180°');
    assert.equal(row(summary, 'Latitude'), '−90° to 90°');
    assert.equal(row(summary, 'Depths'), '0–2880 km (3)');
    assert.equal(row(summary, 'Values'), '0–7');
    assert.equal(row(summary, 'File size'), `${file.size} B`);

    const regional = summaryOf(await inspectD3intFile(asciiFixture({ dataValues: [-1.5, 2, 3, 4, 5, 6, 7, 8.25] })));
    assert.equal(row(regional, 'Grid'), '2 × 2 × 2 (ascii, regional)');
    assert.equal(row(regional, 'Longitude'), '−1° to 0°');   //igr=1: twee knooppunten op 1° vanaf -1
    assert.equal(row(regional, 'Depths'), '10–20 km (2)');
    assert.equal(row(regional, 'Values'), '−1.5 to 8.25');

    //een gedraaid stelsel heet geen longitude/latitude
    const rotated = summaryOf(await inspectD3intFile(gridFixture([4, 2, 2, 1, 1, 0, 0, 10, 20, 45, 1, 1], [0, 100])));
    assert.equal(rotated[2].label, 'Grid x (rotated frame)');
    assert.equal(rotated[3].label, 'Grid y (rotated frame)');
});

test('voteSummary: het gevonden bereik, of de reden waarom het geen votemap is', async () => {
    const votes = voteSummary(await inspectD3intFile(asciiFixture({ dataValues: [0, 1, 2, 3, 4, 5, 6, 7] })));
    assert.deepEqual(votes.range, { min: 1, max: 7 });
    assert.equal(votes.text, 'Votes found: 1–7 (whole numbers, 0 is background). Confirm that this is a vote map.');
    assert.equal(votes.error, undefined);

    const single = voteSummary(await inspectD3intFile(asciiFixture({ dataValues: [0, 3, 3, 0, 3, 0, 0, 3] })));
    assert.equal(single.text, 'Votes found: 3 (whole numbers, 0 is background). Confirm that this is a vote map.');

    const floats = voteSummary(await inspectD3intFile(asciiFixture({ dataValues: [0, 1.5, 2, 3, 4, 5, 6, 7] })));
    assert.equal(floats.range, undefined);
    assert.match(floats.error, /^This file does not work as a vote map: a vote map may only contain whole-number categories$/);

    const high = voteSummary(await inspectD3intFile(asciiFixture({ dataValues: [0, 1, 2, 3, 4, 5, 6, 70] })));
    assert.match(high.error, /at most category 14/);

    assert.match(voteSummary({}).error, /statistics of the vote values are missing/);
});

test('looksLikeVotes: gehele waarden 0..14 bij P of S zijn verdacht, de rest niet', async () => {
    assert.equal(looksLikeVotes(await inspectD3intFile(asciiFixture({ dataValues: [0, 1, 2, 3, 4, 5, 6, 7] }))), true);
    assert.equal(looksLikeVotes(await inspectD3intFile(asciiFixture({ dataValues: [0, 1.5, 2, 3, 4, 5, 6, 7] }))), false);
    assert.equal(looksLikeVotes(await inspectD3intFile(asciiFixture({ dataValues: [0, 1, 2, 3, 4, 5, 6, 70] }))), false);
    assert.equal(looksLikeVotes(await inspectD3intFile(asciiFixture({ dataValues: [-1, 1, 2, 3, 4, 5, 6, 7] }))), false);
    assert.equal(looksLikeVotes(await inspectD3intFile(asciiFixture({ dataValues: [0, 0, 0, 0, 0, 0, 0, 0] }))), false);
    assert.equal(looksLikeVotes(null), false);
    assert.match(VOTE_WARNING, /vote map/);
});

test('explainError: de uitleg bij de code, de technische melding eronder; onbekend valt terug', async () => {
    let caught;
    try { await inspectD3intFile(asciiFixture({ dataValues: [1, 2, 3] })); }
    catch (error) { caught = error; }
    const explained = explainError(caught);
    assert.equal(explained.code, 'truncated-data');
    assert.equal(explained.plain, ERROR_CODES['truncated-data']);
    assert.equal(explained.technical, 'the file holds 3 of 8 model values');

    const unknown = explainError(new Error('the worker crashed'));
    assert.equal(unknown.code, 'validation-failed');
    assert.equal(unknown.plain, ERROR_CODES['validation-failed']);
    assert.equal(unknown.technical, 'the worker crashed');

    //zonder bruikbare melding blijft alleen de uitleg over
    assert.equal(explainError(null).technical, '');
});
