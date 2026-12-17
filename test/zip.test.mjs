import test from 'node:test';
import assert from 'node:assert/strict';

const { crc32, zipStored } = await import('../src/shared/helpers/zip.js');

test('crc32: de bekende controlewaarde van "123456789"', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xCBF43926);
    assert.equal(crc32(new Uint8Array(0)), 0);
});

test('zipStored: local headers, central directory en eindrecord kloppen', () => {
    const a = new TextEncoder().encode('hello');
    const b = new Uint8Array([1, 2, 3]);
    const zip = zipStored([{ name: 'a.txt', bytes: a }, { name: 'dir/b.bin', bytes: b }], { date: new Date(2026, 8, 22, 14, 5, 10) });
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const text = (at, n) => new TextDecoder().decode(zip.subarray(at, at + n));

    //eerste local header
    assert.equal(view.getUint32(0, true), 0x04034B50);
    assert.equal(view.getUint16(8, true), 0, 'stored');
    assert.equal(view.getUint32(14, true), crc32(a));
    assert.equal(view.getUint32(18, true), 5);
    assert.equal(text(30, 5), 'a.txt');
    assert.equal(text(35, 5), 'hello');
    //dos-tijd: 14:05:10 en 22 sep 2026
    assert.equal(view.getUint16(10, true), (14 << 11) | (5 << 5) | 5);
    assert.equal(view.getUint16(12, true), (46 << 9) | (9 << 5) | 22);

    //tweede local header begint na de eerste (30 + 5 + 5)
    const second = 40;
    assert.equal(view.getUint32(second, true), 0x04034B50);
    assert.equal(text(second + 30, 9), 'dir/b.bin');

    //eindrecord: aantal, grootte en plaats van de central directory
    const end = zip.length - 22;
    assert.equal(view.getUint32(end, true), 0x06054B50);
    assert.equal(view.getUint16(10 + end - 2, true), 2);
    const centralAt = view.getUint32(end + 16, true);
    const centralSize = view.getUint32(end + 12, true);
    assert.equal(centralAt, second + 30 + 9 + 3);
    assert.equal(centralAt + centralSize, end);
    assert.equal(view.getUint32(centralAt, true), 0x02014B50);
    assert.equal(view.getUint32(centralAt + 42, true), 0, 'offset van het eerste bestand');
    assert.equal(text(centralAt + 46, 5), 'a.txt');
    const secondCentral = centralAt + 46 + 5;
    assert.equal(view.getUint32(secondCentral + 42, true), second);
    assert.equal(view.getUint32(secondCentral + 16, true), crc32(b));
});
