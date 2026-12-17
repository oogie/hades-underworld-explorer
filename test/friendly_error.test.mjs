import test from 'node:test';
import assert from 'node:assert/strict';

import { friendlyError, errorText } from '../src/shared/helpers/friendly_error.js';


test('errorText: naam erbij als de tekst hem niet al bevat, ook bij een lege DOMException', () => {
    assert.equal(errorText(new Error('plain')), 'plain');
    assert.equal(errorText(new TypeError('Failed to fetch')), 'TypeError: Failed to fetch');
    assert.equal(errorText({ name: 'QuotaExceededError', message: '' }), 'QuotaExceededError');
    assert.equal(errorText('  string  '), 'string');
    assert.equal(errorText(null), '');
});

test('friendlyError: herkent netwerk, opslag, geheugen, worker en annuleren', () => {
    assert.match(friendlyError(new TypeError('Failed to fetch')).text, /could not be downloaded/);
    assert.match(friendlyError('https://x/UU-P07.bin fetch failed: 404').text, /could not be downloaded/);
    assert.match(friendlyError({ name: 'QuotaExceededError', message: '' }).text, /storage of this browser is full/);
    assert.match(friendlyError(new Error('Cannot enlarge memory arrays')).text, /out of memory/);
    assert.match(friendlyError(new Error('browser Worker is unavailable')).text, /Web Workers/);
    const unsupported = Object.assign(new Error('This browser has no VideoEncoder (WebCodecs)'), { name: 'UnsupportedError' });
    assert.match(friendlyError(unsupported).text, /lacks a feature/);
    assert.match(friendlyError(new Error('frame count exceeds browser limit of 16')).text, /fewer images/);
    assert.equal(friendlyError(new DOMException('cancelled', 'AbortError')).text, 'Cancelled.');
    assert.equal(friendlyError(new DOMException('cancelled', 'AbortError')).details, '');
});

test('friendlyError: onbekende fouten krijgen de terugvaltekst met de oorspronkelijke tekst als details', () => {
    const result = friendlyError(new Error('P layer model-label file is missing'));
    assert.equal(result.text, 'Something went wrong while computing.');
    assert.equal(result.details, 'P layer model-label file is missing');
    assert.equal(friendlyError(new Error('x'), 'The download did not work.').text, 'The download did not work.');
    assert.equal(friendlyError(null).details, '');
});

test('friendlyError: Chrome kan een blob van IndexedDB niet wegschrijven (schijf vol of beschadigd), geen rekenfout', () => {
    const result = friendlyError('DataError: Failed to write blobs (IOError)');
    assert.match(result.text, /could not be saved in the storage of this browser/);
    assert.equal(result.details, 'DataError: Failed to write blobs (IOError)');
    assert.match(friendlyError(new Error('IO error: No space left on device'), 'The result could not be saved.').text, /disk may be full/);
});
