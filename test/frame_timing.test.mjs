import test from 'node:test';
import assert from 'node:assert/strict';

import { frameTiming } from '../src/shared/jobs/frame_timing.js';

function fakeStorage() {
    const items = new Map();
    return {
        getItem: (k) => (items.has(k) ? items.get(k) : null),
        setItem: (k, v) => items.set(k, String(v)),
        removeItem: (k) => items.delete(k),
        key: (i) => [...items.keys()][i],
        get length() { return items.size; },
    };
}

test('zonder opslag geen verwachting, en onthouden doet niets', () => {
    delete globalThis.localStorage;
    const timing = frameTiming('layer', { model: 'UU-P07', product: 'P', quality: 150 });
    assert.equal(timing.expect, null);
    timing.remember({ plot: 500 });
});

test('de gemeten duur komt de volgende keer terug, gemiddeld met de vorige, per instelling apart', () => {
    globalThis.localStorage = fakeStorage();
    const params = { model: 'UU-P07', product: 'P', quality: 150 };
    frameTiming('layer', params).remember({ plot: 500, prepare: 400 });
    assert.deepEqual(frameTiming('layer', params).expect, { plot: 500, prepare: 400 });
    frameTiming('layer', params).remember({ plot: 700 });
    assert.deepEqual(frameTiming('layer', params).expect, { plot: 600 });
    assert.equal(frameTiming('slice', params).expect, null);
    assert.equal(frameTiming('layer', { ...params, quality: 300 }).expect, null);
    frameTiming('layer', params).remember({});
    assert.deepEqual(frameTiming('layer', params).expect, { plot: 600 }, 'een lege meting overschrijft niets');
    delete globalThis.localStorage;
});
