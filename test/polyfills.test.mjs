import { test } from 'node:test';
import assert from 'node:assert/strict';

//de natives weghalen vóór het laden, zodat de polyfill zelf aan bod komt
const nativeClone = globalThis.structuredClone;
delete globalThis.structuredClone;
delete Array.prototype.at;
delete String.prototype.at;
delete Object.getPrototypeOf(Uint8Array.prototype).at;
await import('../src/shared/helpers/polyfills.js');

test('at: negatieve index, buiten bereik, typed array en string', () => {
    assert.equal([1, 2, 3].at(-1), 3);
    assert.equal([1, 2, 3].at(0), 1);
    assert.equal([1, 2, 3].at(3), undefined);
    assert.equal([1, 2, 3].at(-4), undefined);
    assert.equal(new Float64Array([1.5, 2.5]).at(-1), 2.5);
    assert.equal('abc'.at(-1), 'c');
    assert.equal(Object.keys([]).includes('at'), false);
});

test('structuredClone: diepe kopie van gewone data, zoals de native', () => {
    const buffer = new Uint8Array([1, 2, 3]).buffer;
    const original = {
        spec: { clim: [-1, 1], label: 'x', when: new Date(0) },
        jobs: [{ id: 1, re: /a/gi }],
        map: new Map([['k', { v: 1 }]]),
        set: new Set([1, 2]),
        bytes: new Uint8Array(buffer, 1, 2),
        raw: buffer,
        missing: undefined,
        nothing: null,
    };
    const copy = structuredClone(original);
    assert.deepEqual(copy, nativeClone(original));
    assert.notEqual(copy.spec, original.spec);
    assert.notEqual(copy.bytes.buffer, original.bytes.buffer);
    assert.deepEqual([...copy.bytes], [2, 3]);
    assert.equal(copy.spec.when.getTime(), 0);
    assert.equal(copy.map.get('k').v, 1);
    copy.map.get('k').v = 2;
    assert.equal(original.map.get('k').v, 1);
});

test('structuredClone: kringen blijven kringen, functies weigeren', () => {
    const a = { name: 'a' };
    a.self = a;
    const copy = structuredClone(a);
    assert.equal(copy.self, copy);
    assert.throws(() => structuredClone({ f() {} }), { name: 'DataCloneError' });
    const err = structuredClone(new RangeError('boom'));
    assert.equal(err.message, 'boom');
    assert.equal(err.name, 'RangeError');
});
