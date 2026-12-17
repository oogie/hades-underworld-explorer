import test from 'node:test';
import assert from 'node:assert/strict';

import { announce, onSync, concerns, withLock, holdLock, heldLocks, isHeld, creationLock, fileLock, TOPICS } from '../src/shared/store/sync.js';

test('concerns: eigen onderwerp of een refresh', () => {
    assert.ok(concerns({ topic: TOPICS.creations }, TOPICS.creations));
    assert.ok(concerns({ topic: TOPICS.refresh }, TOPICS.models));
    assert.ok(!concerns({ topic: TOPICS.models }, TOPICS.creations));
    assert.ok(!concerns(null, TOPICS.creations));
});

test('announce bereikt een andere luisteraar op het kanaal, niet de eigen tab', async () => {
    const received = [];
    const other = new BroadcastChannel('hades');
    other.onmessage = (event) => received.push(event.data);
    const own = [];
    const off = onSync((message) => own.push(message));

    announce(TOPICS.creations, { id: 'x' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(received, [{ topic: TOPICS.creations, id: 'x' }]);
    assert.deepEqual(own, [], 'de eigen tab weet het al');

    off();
    other.close();
});

test('withLock en holdLock: met Web Locks (node 24) echt vastgehouden, zonder gewoon doorlopen', async () => {
    assert.equal(await withLock(fileLock('/a'), async () => 42), 42);

    const release = holdLock(creationLock('c1'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (globalThis.navigator?.locks) assert.equal(await isHeld(creationLock('c1')), true, 'vastgehouden zolang release niet aangeroepen is');

    release();
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(await isHeld(creationLock('c1')), false);
    assert.deepEqual([...await heldLocks('hades:')], []);
});
