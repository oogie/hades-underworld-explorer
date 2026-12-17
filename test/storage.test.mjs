import test from 'node:test';
import assert from 'node:assert/strict';

import { setAdapter, memoryAdapter } from '../src/shared/store/db.js';
import { newCreation, saveCreation, listCreations } from '../src/shared/store/creations.js';
import { storageStatus, describeStorage, describeFreeStorage, oldestCreations, removeCreations, MIN_FREE_BYTES } from '../src/shared/store/storage.js';


test('storageStatus: krap bij meer dan 85% of minder dan 200 MB vrij; null als de browser zwijgt', async () => {
    const GB = 1000 ** 3;
    const roomy = await storageStatus(async () => ({ usage: 1 * GB, quota: 10 * GB }));
    assert.equal(roomy.nearlyFull, false);
    assert.equal(roomy.free, 9 * GB);
    assert.equal(describeStorage(roomy), '1.0 GB of 10.0 GB used in this browser');
    assert.equal(describeFreeStorage(roomy), '9.0 GB free space in your browser');

    assert.equal((await storageStatus(async () => ({ usage: 9 * GB, quota: 10 * GB }))).nearlyFull, true);
    assert.equal((await storageStatus(async () => ({ usage: 0.9 * GB, quota: 0.9 * GB + MIN_FREE_BYTES / 2 }))).nearlyFull, true);

    assert.equal(await storageStatus(async () => null), null);
    assert.equal(await storageStatus(async () => ({ usage: 0, quota: 0 })), null);
    assert.equal(await storageStatus(async () => { throw new Error('nee'); }), null);
    assert.equal(describeStorage(null), '');
    assert.equal(describeFreeStorage(null), '');
});

test('oldestCreations en removeCreations: de oudste eerst, over beide soorten heen', async () => {
    setAdapter(memoryAdapter());
    const spec = { params: {}, depth: { values: [300] } };
    const items = [];
    for (let i = 0; i < 5; i++) {
        const creation = newCreation({ kind: i % 2 ? 'slice' : 'layer', spec });
        creation.created = Date.UTC(2026, 8, 1 + i);
        await saveCreation(creation);
        items.push(creation);
    }

    const oldest = await oldestCreations(2);
    assert.deepEqual(oldest.map((c) => c.id), [items[0].id, items[1].id]);

    assert.equal(await removeCreations(oldest), 2);
    assert.equal((await listCreations()).length, 3);
});
