// De creation history op de geheugenadapter: aanmaken, groeperen per dag, status, verwijderen
// met blobs erbij.
import assert from 'node:assert/strict';

import { setAdapter, memoryAdapter, db } from '../src/shared/store/db.js';
import { newCreation, saveCreation, listCreations, updateCreation, removeCreation, getCreation, groupByDay }
    from '../src/shared/store/creations.js';
import { putBlob, getBlob } from '../src/shared/store/blobs.js';

setAdapter(memoryAdapter());

const spec = { params: { model: 'UU-P07' }, depth: { values: [300] } };

const a = newCreation({ kind: 'layer', spec });
const b = newCreation({ kind: 'layer', spec });
const c = newCreation({ kind: 'slice', spec });
a.created = Date.UTC(2026, 6, 3, 8, 24);
b.created = Date.UTC(2026, 6, 5, 8, 24);
c.created = Date.UTC(2026, 6, 5, 9, 0);

assert.throws(() => newCreation({ kind: 'panel', spec }), /unknown creation kind/);
assert.equal(a.status, 'running');
assert.notEqual(a.spec, spec, 'spec wordt gekopieerd, niet gedeeld');

await saveCreation(a);
await saveCreation(b);
await saveCreation(c);

const layers = await listCreations('layer');
assert.deepEqual(layers.map((x) => x.id), [b.id, a.id], 'nieuwste eerst');
assert.equal((await listCreations()).length, 3);

const groups = groupByDay(layers);
assert.equal(groups.length, 2);
assert.equal(groups[0].items[0].id, b.id, 'nieuwste dag eerst');
assert.match(groups[0].label, /July 2026/);

await updateCreation(a.id, { status: 'done', frames: [{ index: 0, psBlobId: 'ps1', thumbBlobId: 'th1' }] });
assert.equal((await getCreation(a.id)).status, 'done');
await assert.rejects(updateCreation(a.id, { status: 'weird' }), /unknown status/);
assert.equal(await updateCreation('nope', { status: 'done' }), null, 'ondertussen verwijderd: null, geen fout');

await putBlob(new Uint8Array([1, 2, 3]), 'application/postscript', 'ps1');
await putBlob(new Uint8Array([4]), 'image/png', 'th1');
const ps = await getBlob('ps1');
assert.equal(ps.type, 'application/postscript', 'terug als Blob met het mime-type');
assert.deepEqual([...new Uint8Array(await ps.arrayBuffer())], [1, 2, 3]);
//een view op een groter buffer: alleen het bekeken deel wordt bewaard
const big = new Uint8Array([9, 9, 5, 6, 9]);
await putBlob(big.subarray(2, 4), 'image/png', 'view');
assert.deepEqual([...new Uint8Array(await (await getBlob('view')).arrayBuffer())], [5, 6]);
assert.equal((await db().all('blobs')).find((doc) => doc.id === 'view').bytes.byteLength, 2);

await removeCreation(a.id);
assert.equal(await getCreation(a.id), undefined);
assert.equal(await getBlob('ps1'), null, 'blobs gaan mee');
assert.equal(await getBlob('th1'), null);
assert.equal((await listCreations('layer')).length, 1);

console.log('store ok');
