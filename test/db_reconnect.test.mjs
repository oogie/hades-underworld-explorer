// De IndexedDB-adapter opent opnieuw als de browser de verbinding zelf sluit (iOS/WebKit): met een
// close-event, of stil, zodat transaction() InvalidStateError gooit.

import test from 'node:test';
import assert from 'node:assert/strict';

import { indexedDbAdapter } from '../src/shared/store/db.js';

function fakeRequest(result) {
    const req = { result };
    queueMicrotask(() => req.onsuccess?.());
    return req;
}

//Nep-factory: elke open() geeft een nieuwe verbinding; connections[i].closed sluit hem stil, .fireClose met event.
function fakeIndexedDb() {
    const connections = [];
    const factory = {
        open() {
            const db = {
                closed: false,
                objectStoreNames: { contains: () => true },
                close() { this.closed = true; },
                fireClose() { this.closed = true; this.onclose?.(); },
                transaction(store) {
                    if (this.closed) throw Object.assign(new Error("Failed to execute 'transaction' on 'IDBDatabase': The database connection is closing."), { name: 'InvalidStateError' });
                    //oncomplete vuurt zodra de adapter de handler zet, ongeacht de volgorde van microtasks
                    return {
                        objectStore: () => ({ get: (id) => fakeRequest({ id, from: connections.indexOf(db) }) }),
                        set oncomplete(fn) { setTimeout(fn, 0); },
                    };
                },
            };
            connections.push(db);
            return fakeRequest(db);
        },
    };
    return { factory, connections };
}

test('na een close-event opent de volgende aanroep een nieuwe verbinding', async () => {
    const { factory, connections } = fakeIndexedDb();
    const adapter = indexedDbAdapter(factory);
    assert.deepEqual(await adapter.get('creations', 'a'), { id: 'a', from: 0 });
    connections[0].fireClose();
    assert.deepEqual(await adapter.get('creations', 'a'), { id: 'a', from: 1 });
    assert.equal(connections.length, 2);
});

test('stil gesloten: transaction() gooit InvalidStateError en de adapter probeert één keer opnieuw', async () => {
    const { factory, connections } = fakeIndexedDb();
    const adapter = indexedDbAdapter(factory);
    await adapter.get('creations', 'a');
    connections[0].closed = true;
    assert.deepEqual(await adapter.get('creations', 'a'), { id: 'a', from: 1 });
});

test('blijft de nieuwe verbinding ook dicht, dan komt de fout gewoon naar boven', async () => {
    const { factory } = fakeIndexedDb();
    const origOpen = factory.open;
    factory.open = function () { const req = origOpen.call(this); queueMicrotask(() => { req.result.closed = true; }); return req; };
    const adapter = indexedDbAdapter(factory);
    await assert.rejects(adapter.get('creations', 'a'), { name: 'InvalidStateError' });
});
