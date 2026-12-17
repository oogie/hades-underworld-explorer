import test from 'node:test';
import assert from 'node:assert/strict';

import { isIgnored } from '../src/shared/monitoring/errors.js';

//twee fouten uit de praktijk (iOS): extensiecode en een weggevallen verbinding in de warm-up
test('extensiefouten en verbindingsfouten gaan niet naar Bugsink', () => {
    assert.ok(isIgnored(new Error('Invalid call to runtime.sendMessage(). Tab not found.')));
    assert.ok(isIgnored(new Error('NetworkError: Load failed')));
    assert.ok(isIgnored(new TypeError('Load failed')));
    assert.ok(isIgnored(new TypeError('Failed to fetch')));
    assert.ok(isIgnored(new TypeError('NetworkError when attempting to fetch resource.')));
    assert.ok(isIgnored(new DOMException('exceeded', 'QuotaExceededError')));
});

test('een serverantwoord met een foutstatus en gewone fouten gaan wél', () => {
    assert.ok(!isIgnored(new Error('P07.bin could not be downloaded (404)')));
    assert.ok(!isIgnored(new Error('https://x/tomo_browser/worker/inputs.js fetch failed: 500')));
    assert.ok(!isIgnored(new Error('Loading the model manifest failed (HTTP 502)')));
    assert.ok(!isIgnored(new TypeError("undefined is not an object (evaluating 'model.rotationAnchor')")));
    assert.ok(!isIgnored(null));
});
