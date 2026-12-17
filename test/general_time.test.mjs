// De tijdhulpjes onder het resultaat: duur van het maken en hoe lang geleden.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { general } from '../src/shared/helpers/general.js';


test('formatDuration: seconds, minutes, hours', () => {
    assert.equal(general.formatDuration(930), '0.93 seconds');
    assert.equal(general.formatDuration(48240), '48.2 seconds');
    assert.equal(general.formatDuration(127000), '2 min 7 s');
    assert.equal(general.formatDuration(3780000), '1 h 3 min');
});

test('formatAgo: nothing within the minute, then steps up to the date', () => {
    const now = Date.UTC(2026, 9, 14, 12, 0, 0);
    const ago = (seconds) => general.formatAgo(now - seconds * 1000, now);
    assert.equal(ago(10), '');
    assert.equal(ago(59), '');
    assert.equal(ago(60), '1 minute ago');
    assert.equal(ago(180), '3 minutes ago');
    assert.equal(ago(7200), '2 hours ago');
    assert.equal(ago(86400), 'yesterday');
    assert.equal(ago(3 * 86400), '3 days ago');
    assert.match(ago(30 * 86400), /^on \d+ September 2026$/);
    assert.equal(general.formatAgo(now + 5000, now), '');
});
