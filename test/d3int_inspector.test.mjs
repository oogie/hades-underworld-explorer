// De D3INT-inspector: ascii en binair geven dezelfde descriptor, elke structuurfout zijn eigen code.
import test from 'node:test';
import assert from 'node:assert/strict';

import { D3INT_LIMITS, ERROR_CODES, inspectD3intFile, validateD3intHeader } from '../src/shared/tomo_backend/d3int_inspector.js';
import { manifest } from './_backend.mjs';
import { HEADER, VALUES, namedBlob, asciiFixture, binaryFixture } from './_d3int_fixtures.mjs';

const code = (expected) => (error) => error.code === expected;

test('ascii en binair geven dezelfde descriptor en statistiek', async () => {
    const ascii = await inspectD3intFile(asciiFixture());
    const binary = await inspectD3intFile(binaryFixture());

    for (const key of ['nx', 'ny', 'nz', 'dx', 'dy', 'igr', 'isp', 'depthCount', 'cellCount', 'expectedRecordCount']) {
        assert.equal(binary[key], ascii[key], `${key} must match between formats`);
    }
    assert.deepEqual(binary.depths, ascii.depths);
    assert.deepEqual(binary.origin, ascii.origin);
    assert.deepEqual(binary.projection, ascii.projection);
    assert.deepEqual(binary.dataStats, { min: 1, max: 8, integer: true, nonZeroMin: 1, nonZeroMax: 8 });
    assert.equal(binary.format, 'binary');
    assert.equal(ascii.format, 'ascii');
    assert.equal(ascii.sizeBytes, asciiFixture().size);
    assert.deepEqual(ascii.d3intHeader, ['2 2 2 1 1 -1 -1 0 0 90 1 1', '10 20']);
});

test('Fortran-notatie, nullen in de statistiek, igr=0 en discontinuïteiten', async () => {
    const dExponent = await inspectD3intFile(namedBlob(['1 1 1 1D0 1D0 0 0 0 0 90 1 1\n10D0\n1.5D0\n']));
    assert.equal(dExponent.dx, 1);
    assert.deepEqual(dExponent.dataStats, { min: 1.5, max: 1.5, integer: false, nonZeroMin: 1.5, nonZeroMax: 1.5 });

    const zerosAndVotes = await inspectD3intFile(asciiFixture({ dataValues: [0, 0, 3, 4, 5, 0, 5, 3] }));
    assert.deepEqual(zerosAndVotes.dataStats, { min: 0, max: 5, integer: true, nonZeroMin: 3, nonZeroMax: 5 });

    const continuous = await inspectD3intFile(asciiFixture({ headerValues: [...HEADER.slice(0, 10), 0, 1], depthValues: [0, 10, 20] }));
    assert.equal(continuous.depthCount, 3);

    await assert.rejects(
        inspectD3intFile(asciiFixture({ headerValues: [...HEADER.slice(0, 10), 0, 1], depthValues: [0, 10, 10] })),
        code('unordered-depths'),
    );
    const discontinuous = await inspectD3intFile(asciiFixture({ depthValues: [10, 10] }));
    assert.deepEqual(discontinuous.depths, [10, 10], 'igr=1 permits repeated discontinuity boundaries');
});

test('ascii-fouten krijgen hun eigen code', async () => {
    await assert.rejects(inspectD3intFile(asciiFixture({ dataValues: VALUES.slice(0, -1) })), code('truncated-data'));
    await assert.rejects(inspectD3intFile(asciiFixture({ suffix: ' 9' })), code('extra-data'));
    await assert.rejects(inspectD3intFile(asciiFixture({ dataValues: [1, 2, 3, 4, 5, 6, 7, NaN] })), code('invalid-number'));
    await assert.rejects(inspectD3intFile(asciiFixture({ dataValues: [1, 2, 3, 4, 5, 6, 7, NaN] })), /not a finite number/);
    await assert.rejects(inspectD3intFile(asciiFixture({ headerValues: [0, ...HEADER.slice(1)] })), code('invalid-dimension'));
    await assert.rejects(inspectD3intFile(asciiFixture({ headerValues: [...HEADER.slice(0, 10), 2, 1] })), code('invalid-grid-flag'));
    await assert.rejects(inspectD3intFile(namedBlob(['1 2 3\n'])), code('truncated-header'));
    await assert.rejects(inspectD3intFile(namedBlob([`${HEADER.join(' ')}\n10\n`])), code('truncated-depths'));
    await assert.rejects(inspectD3intFile(namedBlob([''])), code('empty-file'));
});

test('binaire fouten: recordmarkers, afsluiters, lengte en NaN', async () => {
    const binaryBytes = new Uint8Array(await binaryFixture().arrayBuffer());

    const badTrailer = binaryBytes.slice();
    new DataView(badTrailer.buffer).setInt32(52, 44, true);
    await assert.rejects(inspectD3intFile(namedBlob([badTrailer])), code('invalid-record-trailer'));

    //56 bytes headerrecord + 16 bytes diepterecord = eerste datamarker op 72
    const badRecord = binaryBytes.slice();
    new DataView(badRecord.buffer).setInt32(72, 4, true);
    await assert.rejects(inspectD3intFile(namedBlob([badRecord])), code('invalid-record-marker'));

    await assert.rejects(inspectD3intFile(namedBlob([binaryBytes.slice(0, -1)])), code('truncated-file'));
    await assert.rejects(inspectD3intFile(namedBlob([binaryBytes, new Uint8Array([0])])), code('extra-data'));

    const nanBinary = binaryBytes.slice();
    new DataView(nanBinary.buffer).setFloat32(76, NaN, true);
    await assert.rejects(inspectD3intFile(namedBlob([nanBinary])), code('non-finite-number'));
});

test('grenzen: cellen, dieptes en bestandsgrootte', async () => {
    assert.throws(() => validateD3intHeader([721, 361, 351, 1, 1, 0, 0, 0, 0, 90, 1, 1], Array(351).fill(0)), code('too-many-cells'));
    assert.throws(() => validateD3intHeader([1, 1, 399, 1, 1, 0, 0, 0, 0, 90, 1, 1], Array(399).fill(0)), code('too-many-depths'));
    assert.throws(() => validateD3intHeader([1, 1, 1, 1, 1, 0, 0, 0, 0, 90, 1, 1], [0, 1]), code('invalid-depth-count'));
    assert.throws(() => validateD3intHeader([1, 1, 1, 0, 1, 0, 0, 0, 0, 90, 1, 1], [0]), code('invalid-spacing'));
    assert.throws(() => validateD3intHeader([1, 1, 1, 1, 1, 0, 0, 0, 0, 90, 1, 2], [0]), code('invalid-sphere-flag'));
    assert.throws(() => validateD3intHeader([1, 1, 1, 1, 1, 0, 0, 0, 0, 90, 1, 1], [-1]), code('invalid-depth'));
    assert.throws(() => validateD3intHeader([1, 1, 1], [0]), code('invalid-header'));

    await assert.rejects(inspectD3intFile({
        size: D3INT_LIMITS.maxFileBytes + 1,
        slice() { throw new Error('an oversized file must be rejected before it is read'); },
    }), code('file-too-large'));
    await assert.rejects(inspectD3intFile(null), code('invalid-file'));
});

test('ERROR_CODES: elke code uit de inspector heeft een uitleg', async () => {
    const source = await (await import('node:fs/promises')).readFile(new URL('../src/shared/tomo_backend/d3int_inspector.js', import.meta.url), 'utf8');
    const used = new Set([...source.matchAll(/invalid\(\s*'([a-z-]+)'/g)].map((m) => m[1]));
    assert.ok(used.size >= 20, `${used.size} codes found`);
    for (const used1 of used) assert.ok(ERROR_CODES[used1], `ERROR_CODES misses ${used1}`);
    for (const extra of ['cancelled', 'validation-failed', 'invalid-request']) assert.ok(ERROR_CODES[extra]);
    for (const text of Object.values(ERROR_CODES)) assert.match(text, /^.{20,}\.$/, 'explanation ends with a period');
});

//elke headerfamilie uit het manifest van de release moet structureel door de controle; sommige
//d3intHeader-diepteregels bevatten laagmiddens (igr=0), dan tellen alleen de aantallen
test('alle headerfamilies uit het releasemanifest zijn geldig', () => {
    const families = new Map();
    const collect = (value) => {
        if (!value || typeof value !== 'object') return;
        if (Array.isArray(value.d3intHeader) && value.d3intHeader.length === 2) {
            const first = value.d3intHeader[0].trim().split(/\s+/).map(Number);
            const second = value.d3intHeader[1].trim().split(/\s+/).map(Number);
            families.set(`${first.join(',')}|${second.join(',')}`, [first, second]);
        }
        Object.values(value).forEach(collect);
    };
    collect(manifest);
    assert.ok(families.size >= 17, `expected at least 17 header families, found ${families.size}`);

    for (const [family, [first, second]] of families) {
        const depthCount = first[10] === 0 ? first[2] + 1 : first[2];
        const rawDepths = second.length === depthCount ? second : Array.from({ length: depthCount }, (_, index) => index);
        assert.doesNotThrow(() => validateD3intHeader(first, rawDepths, 'catalog'), `catalog family ${family}`);
    }
});
