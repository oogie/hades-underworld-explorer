import test from 'node:test';
import assert from 'node:assert/strict';

import { gzipSync } from 'node:zlib';

import { shuffle } from '../src/shared/data/byte_shuffle.js';
import { withPackedSizes, unshuffleInWorker } from '../src/shared/data/model_cache.js';
import { modelFiles, ownFiles, topographyFiles, runtimeFiles, exclusiveFiles, totalBytes, packedBytes, storedStatus, loadFiles, openStore, removeFiles, clearStore, LARGE_MODEL_BYTES, STORE_NAME } from '../src/shared/data/model_cache.js';
import { manifest } from './_backend.mjs';

const BASE = '/hades/data/data-x';

//een Cache-API-achtige opslag in geheugen
function fakeStore(initial = {}) {
    const items = new Map(Object.entries(initial).map(([url, bytes]) => [url, Uint8Array.from(bytes)]));
    return {
        items,
        async match(url) { return items.has(url) ? new Response(items.get(url).slice()) : undefined; },
        async put(url, response) { items.set(url, new Uint8Array(await response.arrayBuffer())); },
    };
}

const body = (chunks) => ({ getReader: () => ({ read: async () => (chunks.length ? { value: chunks.shift(), done: false } : { done: true }) }) });
//een server zonder gzip-versies: de app vraagt eerst <url>.gz en valt dan terug op het bestand zelf
const plainOnly = (fetchImpl) => async (url, options) => (url.endsWith('.gz') ? { ok: false, status: 404 } : fetchImpl(url, options));

test('modelFiles: modelbestand, metadata en bij slices de topografie, met de paden van de resolver', () => {
    //layers en slices van UU-P07 delen één modelbestand (P07.bin)
    const all = modelFiles(manifest, 'UU-P07', BASE);
    const names = all.map((f) => f.name).sort();
    assert.deepEqual(names, ['P07.bin', 'f.UU-P07', 'topo4c.bin']);
    assert.ok(all.every((f) => f.url.startsWith(`${BASE}/`)));
    assert.ok(all.find((f) => f.name === 'topo4c.bin').url.endsWith('/P/data/topo4c.bin'));

    const layerOnly = modelFiles(manifest, 'UU-P07', BASE, 'layer');
    assert.ok(!layerOnly.some((f) => f.name === 'topo4c.bin'));
    assert.ok(totalBytes(all) > totalBytes(layerOnly));
    assert.ok(totalBytes(modelFiles(manifest, 'GLAD-M25', BASE, 'layer')) > LARGE_MODEL_BYTES);
    assert.deepEqual(modelFiles(manifest, 'bestaat-niet', BASE), []);
});

test('openStore: de cache van de browser, of null zonder Cache API', async () => {
    const opened = [];
    const store = await openStore({ open: async (name) => { opened.push(name); return 'cache'; } });
    assert.equal(store, 'cache');
    assert.deepEqual(opened, [STORE_NAME]);
    assert.equal(await openStore(undefined), null);
    assert.equal(await openStore({ open: async () => { throw new Error('SecurityError'); } }), null);
});

test('storedStatus: ready, partial en missing', async () => {
    const files = [{ url: '/s/a', name: 'a', bytes: 1 }, { url: '/s/b', name: 'b', bytes: 1 }];
    assert.equal(await storedStatus(files, fakeStore({ '/s/a': [1], '/s/b': [2] })), 'ready');
    assert.equal(await storedStatus(files, fakeStore({ '/s/a': [1] })), 'partial');
    assert.equal(await storedStatus(files, fakeStore()), 'missing');
    assert.equal(await storedStatus(files, null), 'missing');

    //alleen de gedeelde topografie aanwezig: het model zelf ontbreekt nog
    const tagged = [{ url: '/t/m', name: 'm', bytes: 1, part: 'model' }, { url: '/t/topo', name: 'topo', bytes: 1, part: 'topography' }];
    assert.equal(await storedStatus(tagged, fakeStore({ '/t/topo': [1] })), 'missing');
    assert.equal(await storedStatus(tagged, fakeStore({ '/t/m': [1] })), 'partial');
    assert.equal(await storedStatus(tagged, fakeStore({ '/t/m': [1], '/t/topo': [1] })), 'ready');
});

test('ownFiles en topographyFiles: een modeldownload is layer én slice samen, de topografie apart', () => {
    assert.deepEqual(ownFiles(manifest, 'UU-P07', BASE).map((f) => f.name).sort(), ['P07.bin', 'f.UU-P07']);
    assert.deepEqual(ownFiles(manifest, 'S40RTS', BASE).map((f) => f.name).sort(), ['S40RTS.d3int.bin', 'f.S40RTS']);
    const topo = topographyFiles(manifest, BASE);
    assert.deepEqual(topo.map((f) => f.name), ['topo4c.bin'], 'één bestand, voor alle modellen');
    assert.equal(topo[0].part, 'topography');
    assert.deepEqual(topographyFiles(null, BASE), []);
});

test('runtimeFiles: de compute engine onder de artifact-url, als eigen onderdeel', () => {
    const files = runtimeFiles('/hades/dist/wasm-runtime/r1/artifacts/', [{ path: 'd3int_browser.wasm', sizeBytes: 10 }, { path: 'p_runtime_module.data', sizeBytes: 20 }]);
    assert.deepEqual(files.map((f) => f.url), ['/hades/dist/wasm-runtime/r1/artifacts/d3int_browser.wasm', '/hades/dist/wasm-runtime/r1/artifacts/p_runtime_module.data']);
    assert.deepEqual(files.map((f) => f.part), ['runtime', 'runtime']);
    assert.equal(totalBytes(files), 30);
    assert.deepEqual(runtimeFiles('/x', undefined), []);
});

test('exclusiveFiles: de eigen bestanden zonder de gedeelde topografie', () => {
    const names = exclusiveFiles(manifest, 'UU-P07', BASE).map((f) => f.name).sort();
    assert.deepEqual(names, ['P07.bin', 'f.UU-P07']);
    assert.equal(modelFiles(manifest, 'UU-P07', BASE).find((f) => f.name === 'topo4c.bin').part, 'topography');
});

test('loadFiles: met `wanted` komen alleen die bestanden terug, de rest wordt wel opgehaald en bewaard', async () => {
    const files = [{ url: '/w/topo', name: 'topo', bytes: 2 }, { url: '/w/m', name: 'm', bytes: 2 }];
    const store = fakeStore();
    const fetchImpl = async () => ({ ok: true, body: body([new Uint8Array([1, 2])]) });

    const inputs = await loadFiles(files, { store, fetchImpl, wanted: new Set(['/w/m']) });
    assert.deepEqual(Object.keys(inputs), ['/w/m']);
    assert.ok(store.items.has('/w/topo'), 'de topografie staat wel in de opslag');
    assert.deepEqual(Object.keys(await loadFiles(files, { store, fetchImpl, wanted: new Set() })), [], 'een kale download leest niets');
});

test('loadFiles: downloadt wat ontbreekt met voortgang in bytes, bewaart het, en leest de rest uit de opslag', async () => {
    const files = [{ url: '/l/a', name: 'a', bytes: 4 }, { url: '/l/b', name: 'b', bytes: 2 }];
    const store = fakeStore({ '/l/b': [7, 8] });
    const fetched = [];
    const fetchImpl = plainOnly(async (url) => { fetched.push(url); return { ok: true, body: body([new Uint8Array([1, 2]), new Uint8Array([3, 4])]) }; });
    const progress = [];

    const inputs = await loadFiles(files, { store, fetchImpl, onProgress: (p) => progress.push(p) });
    assert.deepEqual(fetched, ['/l/a'], 'alleen het ontbrekende bestand komt van de server');
    assert.deepEqual([...new Uint8Array(inputs['/l/a'])], [1, 2, 3, 4]);
    assert.deepEqual([...new Uint8Array(inputs['/l/b'])], [7, 8]);
    assert.ok(inputs['/l/a'] instanceof ArrayBuffer, 'overdraagbaar aan de worker');
    assert.deepEqual([...store.items.get('/l/a')], [1, 2, 3, 4], 'de download staat nu in de opslag');
    assert.equal(progress.at(-1).done, 6);
    assert.equal(progress.at(-1).total, 6);
    assert.ok(progress.some((p) => p.done === 2 && p.file === 'a'));

    //tweede keer: niets meer van de server
    fetched.length = 0;
    await loadFiles(files, { store, fetchImpl });
    assert.deepEqual(fetched, []);

    await assert.rejects(loadFiles([{ url: '/l/c', name: 'c', bytes: 1 }], { store, fetchImpl: async () => ({ ok: false, status: 404 }) }), /404/);
});

test('loadFiles: een opslag die ja zegt maar niets bewaart (Safari privémodus) telt als geen opslag', async () => {
    const files = [{ url: '/p/m', name: 'm', bytes: 2 }];
    let calls = 0;
    const fetchImpl = plainOnly(async () => { calls += 1; return { ok: true, body: body([new Uint8Array([7, 8])]) }; });
    const store = { async match() { return undefined; }, async put() {} };
    const first = await loadFiles(files, { store, fetchImpl });
    const second = await loadFiles(files, { store, fetchImpl });
    assert.equal(calls, 1, 'één keer van de server, daarna uit het geheugen van deze sessie');
    assert.deepEqual([...new Uint8Array(second['/p/m'])], [7, 8]);
    assert.notEqual(first['/p/m'], second['/p/m'], 'elke keer een verse buffer (overdraagbaar)');
    await clearStore(null);
});

test('loadFiles: met `skip` gebeurt er niets met een bestand dat de worker al vasthoudt, ook niet ophalen', async () => {
    const files = [{ url: '/s/m', name: 'm', bytes: 2 }, { url: '/s/t', name: 't', bytes: 2 }];
    const fetched = [];
    const fetchImpl = plainOnly(async (url) => { fetched.push(url); return { ok: true, body: body([new Uint8Array([1, 2])]) }; });
    const store = fakeStore();
    const progress = [];
    const inputs = await loadFiles(files, { store, fetchImpl, skip: new Set(['/s/m']), onProgress: (p) => progress.push(p.done) });
    assert.deepEqual(Object.keys(inputs), ['/s/t']);
    assert.deepEqual(fetched, ['/s/t']);
    assert.deepEqual(progress.at(-1), 4, 'de voortgang telt het overgeslagen bestand als klaar');
});

test('loadFiles: zonder opslag blijven de bytes in het geheugen van deze sessie', async () => {
    const files = [{ url: '/m/a', name: 'a', bytes: 2 }];
    let calls = 0;
    const fetchImpl = plainOnly(async () => { calls += 1; return { ok: true, body: body([new Uint8Array([5, 6])]) }; });

    const first = await loadFiles(files, { store: null, fetchImpl });
    const second = await loadFiles(files, { store: null, fetchImpl });
    assert.equal(calls, 1);
    assert.deepEqual([...new Uint8Array(second['/m/a'])], [5, 6]);
    assert.notEqual(first['/m/a'], second['/m/a'], 'elke aanroep krijgt een eigen buffer');
    assert.equal(await storedStatus(files, null), 'ready');

    const controller = new AbortController();
    controller.abort();
    await assert.rejects(loadFiles([{ url: '/m/z', name: 'z', bytes: 1 }], { store: null, fetchImpl, signal: controller.signal }), { name: 'AbortError' });
});

test('loadFiles: de gzip-versie ernaast wordt opgehaald en uitgepakt, met voortgang in bytes over de lijn', async () => {
    const plain = Uint8Array.from({ length: 4000 }, (_, i) => i % 7);
    const packed = gzipSync(plain, { level: 9 });
    const files = [{ url: '/g/a', name: 'a', bytes: plain.length, packed: packed.length }, { url: '/g/b', name: 'b', bytes: 2 }];
    assert.equal(packedBytes(files), packed.length + 2, 'zonder gzip-versie telt het bestand zelf');
    const fetched = [];
    const fetchImpl = async (url) => {
        fetched.push(url);
        if (url === '/g/a.gz') return new Response(packed);
        if (url === '/g/b') return { ok: true, body: body([new Uint8Array([8, 9])]) };
        return { ok: false, status: 404 };
    };
    const progress = [];

    const inputs = await loadFiles(files, { store: null, fetchImpl, onProgress: (p) => progress.push(p) });
    assert.deepEqual(fetched, ['/g/a.gz', '/g/b.gz', '/g/b']);
    assert.deepEqual([...new Uint8Array(inputs['/g/a'])], [...plain], 'uitgepakt');
    assert.deepEqual([...new Uint8Array(inputs['/g/b'])], [8, 9]);
    assert.equal(progress.at(-1).total, packed.length + 2);
    assert.equal(progress.at(-1).done, packed.length + 2);
    assert.ok(progress.some((p) => p.file === 'a' && p.done > 0 && p.done <= packed.length), 'de voortgang telt de gecomprimeerde bytes');
});

//float32-data zoals de topografie: buurwaarden die op elkaar lijken
const floats = (count) => new Uint8Array(Float32Array.from({ length: count }, (_, i) => 1000 * Math.sin(i / 50)).buffer);

test('withPackedSizes: de grootte over de lijn, en `shuffled` voor de paden met een herschikte versie', () => {
    const files = [{ path: 'P/topo.bin', part: 'topography' }, { path: 'm.bin', part: 'model' }, { path: 'r.wasm', part: 'runtime', packed: 3 }];
    const [topo, model, runtime] = withPackedSizes(files, { 'P/topo.bin': 10, 'm.bin': 20 }, ['P/topo.bin']);
    assert.deepEqual([topo.packed, topo.shuffled], [10, true]);
    assert.deepEqual([model.packed, model.shuffled], [20, false]);
    assert.equal(runtime, files[2], 'de compute engine heeft zijn grootte al');
    assert.equal(withPackedSizes(files, {})[0].shuffled, false, 'zonder lijst is niets herschikt');
});

test('loadFiles: een herschikt bestand komt als <url>.shuf.gz, wordt teruggezet en meldt dan de fase unpacking', async () => {
    const plain = floats(3000);
    const packed = gzipSync(shuffle(plain), { level: 9 });
    assert.ok(packed.length < gzipSync(plain, { level: 9 }).length, 'herschikt is kleiner');
    const files = [{ url: '/t/topo', name: 'topo', part: 'topography', bytes: plain.length, packed: packed.length, shuffled: true }, { url: '/t/m', name: 'm', bytes: 2 }];
    const fetched = [];
    const fetchImpl = async (url) => {
        fetched.push(url);
        if (url === '/t/topo.shuf.gz') return new Response(packed);
        if (url === '/t/m') return { ok: true, body: body([new Uint8Array([8, 9])]) };
        return { ok: false, status: 404 };
    };
    const store = fakeStore();
    const progress = [];

    const inputs = await loadFiles(files, { store, fetchImpl, onProgress: (p) => progress.push(p) });
    assert.deepEqual(fetched, ['/t/topo.shuf.gz', '/t/m.gz', '/t/m'], 'alleen het herschikte bestand vraagt .shuf.gz');
    assert.deepEqual(Buffer.from(inputs['/t/topo']), Buffer.from(plain), 'bit voor bit het origineel');
    assert.deepEqual(Buffer.from(store.items.get('/t/topo')), Buffer.from(plain), 'in de opslag staat het origineel');
    const unpacking = progress.filter((p) => p.phase === 'unpacking');
    assert.deepEqual(unpacking, [{ done: packed.length, total: packed.length + 2, file: 'topo', part: 'topography', phase: 'unpacking' }]);
    assert.equal(progress.at(-1).phase, undefined, 'daarna is de fase weer weg');
    assert.equal(progress.at(-1).done, packed.length + 2);
});

test('loadFiles: zonder herschikte versie op de server de gewone .gz, zonder terugzetten', async () => {
    const plain = floats(500);
    const files = [{ url: '/u/topo', name: 'topo', bytes: plain.length, shuffled: true }];
    const fetched = [];
    const fetchImpl = async (url) => {
        fetched.push(url);
        return url === '/u/topo.gz' ? new Response(gzipSync(plain)) : { ok: false, status: 404 };
    };
    let unshuffled = 0;

    const inputs = await loadFiles(files, { store: null, fetchImpl, unshuffleImpl: async (bytes) => { unshuffled += 1; return bytes; } });
    assert.deepEqual(fetched, ['/u/topo.shuf.gz', '/u/topo.gz']);
    assert.deepEqual(Buffer.from(inputs['/u/topo']), Buffer.from(plain));
    assert.equal(unshuffled, 0);
});

test('loadFiles: een herschikt bestand van de verkeerde lengte wordt geweigerd en niet bewaard', async () => {
    const plain = floats(500);
    const files = [{ url: '/v/topo', name: 'topo', bytes: plain.length + 4, shuffled: true }];
    const fetchImpl = async (url) => (url.endsWith('.shuf.gz') ? new Response(gzipSync(shuffle(plain))) : { ok: false, status: 404 });
    const store = fakeStore();

    await assert.rejects(loadFiles(files, { store, fetchImpl }), /could not be unpacked/);
    assert.equal(store.items.size, 0);
    assert.equal(await storedStatus(files, store), 'missing');
});

test('unshuffleInWorker: zonder Worker (Node) op de plek zelf', async () => {
    const plain = floats(64);
    assert.deepEqual(Buffer.from(await unshuffleInWorker(shuffle(plain))), Buffer.from(plain));
});

test('removeFiles en clearStore: een model weg uit de opslag, of alles', async () => {
    const files = [{ url: '/r/a', name: 'a', bytes: 1 }, { url: '/r/b', name: 'b', bytes: 1 }];
    const store = fakeStore({ '/r/a': [1], '/r/b': [2], '/r/other': [3] });
    store.delete = async (url) => store.items.delete(url);

    await removeFiles(files, store);
    assert.equal(await storedStatus(files, store), 'missing');
    assert.ok(store.items.has('/r/other'), 'andere modellen blijven staan');

    //ook uit het geheugen van deze sessie
    const fetchImpl = async () => ({ ok: true, body: body([new Uint8Array([9])]) });
    await loadFiles([files[0]], { store: null, fetchImpl });
    assert.equal(await storedStatus([files[0]], null), 'ready');
    await removeFiles([files[0]], null);
    assert.equal(await storedStatus([files[0]], null), 'missing');

    await loadFiles([files[1]], { store: null, fetchImpl });
    const deleted = [];
    assert.equal(await clearStore({ delete: async (name) => { deleted.push(name); return true; } }), true);
    assert.deepEqual(deleted, [STORE_NAME]);
    assert.equal(await storedStatus([files[1]], null), 'missing');
    assert.equal(await clearStore(undefined), false);
});
