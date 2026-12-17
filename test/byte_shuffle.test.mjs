import test from 'node:test';
import assert from 'node:assert/strict';

import { gzipSync } from 'node:zlib';

import { shuffle, unshuffle, STRIDE } from '../src/shared/data/byte_shuffle.js';

test('shuffle: de bytes per rij (alle bytes 0, dan alle bytes 1, ...), elk als verschil met de vorige', () => {
    const plain = Uint8Array.from([1, 10, 100, 200,   3, 10, 90, 200,   2, 11, 100, 201]);
    assert.deepEqual([...shuffle(plain)], [1, 2, 255,   10, 0, 1,   100, 246, 10,   200, 0, 1]);
    assert.equal(STRIDE, 4);
});

test('unshuffle: geeft bit voor bit het origineel terug, ook voor willekeurige bytes en een leeg bestand', () => {
    let seed = 12345;
    const random = Uint8Array.from({ length: 4 * 1000 }, () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed & 255; });
    const floats = new Uint8Array(Float32Array.from({ length: 1000 }, (_, i) => 6371 * Math.cos(i / 30)).buffer);

    for (const plain of [random, floats, new Uint8Array(0), Uint8Array.from([0, 255, 0, 255])]) {
        const before = plain.slice();
        assert.deepEqual(Buffer.from(unshuffle(shuffle(plain))), Buffer.from(before));
        assert.deepEqual(Buffer.from(plain), Buffer.from(before), 'de invoer blijft ongemoeid');
    }
});

test('shuffle: float32-data wordt er kleiner van onder gzip', () => {
    const floats = new Uint8Array(Float32Array.from({ length: 20000 }, (_, i) => 1000 * Math.sin(i / 200)).buffer);
    assert.ok(gzipSync(shuffle(floats), { level: 9 }).length < 0.8 * gzipSync(floats, { level: 9 }).length);
});

test('shuffle en unshuffle: weigeren wat geen veelvoud van 4 bytes is, of geen Uint8Array', () => {
    assert.throws(() => shuffle(new Uint8Array(6)), RangeError);
    assert.throws(() => unshuffle(new Uint8Array(3)), RangeError);
    assert.throws(() => unshuffle(new ArrayBuffer(8)), TypeError);
});
