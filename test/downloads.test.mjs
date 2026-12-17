import test from 'node:test';
import assert from 'node:assert/strict';

//downloads.js leest de appversie uit config.js, die de webpack-defines verwacht; onder Node stubben we die
for (const k of ['__APP_VERSION__', '__BASE_PATH__', '__DEV_BUILD__', '__MONITORING__', '__BUGSINK_DSN__', '__PLAUSIBLE_DOMAIN__', '__PLAUSIBLE_SCRIPT__',
    '__WASM_ARTIFACT_BASE__', '__WASM_DATA_BASE__', '__WASM_DATASET_RELEASE_ID__', '__WASM_MANIFEST_URL__', '__WASM_RELEASE_ID__', '__WASM_RUNTIME_BASE__']) {
    globalThis[k] ??= 'test';
}
globalThis.__WASM_RUNTIME_FILES__ = [];
globalThis.__WASM_DATA_PACKED__ = {};
globalThis.__WASM_DATA_SHUFFLED__ = [];

const { fileName, planDownloads, chosenPositions, downloadCreation, settingsJson, isReady, FORMATS, DPI_OPTIONS } = await import('../src/shared/workbench/downloads.js');
const { setAdapter, memoryAdapter } = await import('../src/shared/store/db.js');
const { putBlob } = await import('../src/shared/store/blobs.js');

const created = new Date(2026, 8, 22, 14, 5).getTime();
const creation = (n) => ({
    id: 'c1', kind: 'slice', created, status: 'done',
    frames: Array.from({ length: n }, (_, i) => ({ index: i, psBlobId: `ps${i}`, thumbBlobId: `t${i}`, caption: `${i}` })),
});

test('bestandsnamen: soort, tijdstip, volgnummer alleen bij meer dan één', () => {
    assert.equal(fileName(creation(1), 'png'), 'hades-slice-20260922-1405.png');
    assert.equal(fileName(creation(3), 'jpeg', 2), 'hades-slice-20260922-1405-03.jpg');
    assert.equal(fileName(creation(3), 'mp4'), 'hades-slice-20260922-1405.mp4');
    assert.equal(fileName(creation(3), 'json'), 'hades-slice-20260922-1405-settings.json');
});

test('planDownloads: geselecteerd, alles, of één mp4 met alle frames', () => {
    assert.deepEqual(planDownloads(creation(4), { format: 'png', scope: 'selected', frame: 2 }), [{ frames: [2], name: 'hades-slice-20260922-1405.png' }]);
    const all = planDownloads(creation(3), { format: 'svg', scope: 'all' });
    assert.equal(all.length, 3);
    assert.equal(all[1].name, 'hades-slice-20260922-1405-02.svg');
    const video = planDownloads(creation(3), { format: 'mp4', scope: 'selected' });
    assert.deepEqual(video, [{ frames: [0, 1, 2], name: 'hades-slice-20260922-1405.mp4' }]);
    assert.deepEqual(planDownloads({ frames: [] }, { format: 'png' }), []);
    assert.ok(FORMATS.find((f) => f.value === 'mp4').series);
    assert.deepEqual(planDownloads(creation(3), { format: 'json', scope: 'all' }), [{ frames: [], name: 'hades-slice-20260922-1405-settings.json' }]);
});

test('planDownloads: een reeks van..tot, beide inclusief, afgeknipt op de frames', () => {
    assert.deepEqual(chosenPositions(5, { scope: 'range', range: [1, 3] }), [1, 2, 3]);
    assert.deepEqual(chosenPositions(5, { scope: 'range', range: [-2, 9] }), [0, 1, 2, 3, 4]);
    assert.deepEqual(chosenPositions(5, { scope: 'range', range: [3, 1] }), [], 'from na to: niets');
    assert.deepEqual(chosenPositions(5, { scope: 'range', range: null }), [0, 1, 2, 3, 4], 'zonder reeks: alles');
    assert.deepEqual(chosenPositions(0, { scope: 'all' }), []);
    const some = planDownloads(creation(5), { format: 'png', scope: 'range', range: [1, 2] });
    assert.deepEqual(some.map((i) => i.frames), [[1], [2]]);
    assert.deepEqual(some.map((i) => i.name), ['hades-slice-20260922-1405-02.png', 'hades-slice-20260922-1405-03.png'], 'volgnummer blijft dat van het frame');
    assert.deepEqual(planDownloads(creation(5), { format: 'png', scope: 'range', range: [4, 4] }), [{ frames: [4], name: 'hades-slice-20260922-1405.png' }], 'één frame: zonder volgnummer');
    assert.deepEqual(planDownloads(creation(5), { format: 'mp4', scope: 'range', range: [1, 2] })[0].frames, [0, 1, 2, 3, 4], 'een mp4 neemt alle frames');
    assert.ok(DPI_OPTIONS.every((v) => typeof v === 'number'), 'geen "other" in de dpi-keuzes');
});

test('json: de instellingen van de creatie, zonder conversie', async () => {
    const c = { ...creation(2), spec: { params: { model: 'UU-P07', quality: 300 }, geometry: { type: 'Point' }, mapView: { zoom: 3 } }, jobs: [{ mode: 'slice' }] };
    const parsed = JSON.parse(settingsJson(c));
    assert.deepEqual(Object.keys(parsed), ['app', 'version', 'kind', 'created', 'spec', 'jobs']);
    assert.equal(parsed.kind, 'slice');
    assert.equal(parsed.created, new Date(created).toISOString());
    assert.deepEqual(parsed.spec, c.spec);
    assert.deepEqual(parsed.jobs, c.jobs);
    assert.equal(parsed.version, 'test');

    const calls = [];
    const saved = [];
    const converter = { async convert(job) { calls.push(job); return { output: new Uint8Array([9]) }; } };
    const save = (blob, name) => saved.push({ name, type: blob.type, blob });
    assert.deepEqual(await downloadCreation(c, { format: 'json' }, { converter, save }), ['hades-slice-20260922-1405-settings.json']);
    assert.equal(calls.length, 0);
    assert.equal(saved[0].type, 'application/json');
    assert.deepEqual(JSON.parse(await saved[0].blob.text()).spec, c.spec);
});

test('downloadCreation: converteert per bestand met de juiste opties; meerdere plaatjes als één zip', async () => {
    setAdapter(memoryAdapter());
    const c = creation(2);
    for (const frame of c.frames) await putBlob(new Uint8Array([1, 2, 3]), 'application/postscript', frame.psBlobId);

    const calls = [];
    const saved = [];
    const converter = { async convert(job) { calls.push(job); return { output: new Uint8Array([9, job.postscript.byteLength]) }; } };
    const save = (blob, name) => saved.push({ name, type: blob.type, blob });

    const names = await downloadCreation(c, { format: 'png', scope: 'all', dpi: 600 }, { converter, save });
    assert.deepEqual(names, ['hades-slice-20260922-1405.zip']);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].options, { crop: 'ink', dpi: 600 });
    assert.ok(calls[0].postscript instanceof ArrayBuffer);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].type, 'application/zip');
    const zip = new Uint8Array(await saved[0].blob.arrayBuffer());
    const zipText = new TextDecoder('latin1').decode(zip);
    assert.ok(zipText.includes('hades-slice-20260922-1405-01.png') && zipText.includes('hades-slice-20260922-1405-02.png'), 'beide plaatjes zitten erin');
    assert.equal(new DataView(zip.buffer).getUint16(zip.length - 22 + 10, true), 2, 'twee bestanden in het eindrecord');

    saved.length = 0;
    await downloadCreation(c, { format: 'png', scope: 'range', range: [1, 1] }, { converter, save });
    assert.deepEqual(saved.map((x) => [x.name, x.type]), [['hades-slice-20260922-1405.png', 'image/png']], 'één plaatje: los, geen zip');

    calls.length = 0;
    await downloadCreation(c, { format: 'mp4', fps: 10 }, { converter, save });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].postscript.length, 2, 'een mp4 krijgt alle frames in één opdracht');
    assert.deepEqual(calls[0].options, { crop: 'ink', dpi: 300, video: { fps: 10 } });

    calls.length = 0;
    await downloadCreation(c, { format: 'pdf', scope: 'selected', frame: 1 }, { converter, save });
    assert.deepEqual(calls[0].options, { crop: 'ink' });
});

test('isReady: de film bij dezelfde snelheid en kwaliteit, png op de dpi van de creatie met previews', () => {
    const images = { ...creation(3), spec: { params: { quality: 150 } } };
    assert.ok(isReady(images, { format: 'png', scope: 'all', dpi: 150 }));
    assert.ok(isReady(images, { format: 'png', scope: 'range', range: [1, 2], dpi: 150 }));
    assert.ok(!isReady(images, { format: 'png', scope: 'all', dpi: 300 }), 'andere dpi');
    assert.ok(!isReady(images, { format: 'jpeg', scope: 'all', dpi: 150 }), 'jpg is nooit gemaakt');
    assert.ok(!isReady(images, { format: 'mp4', fps: 5, dpi: 150 }), 'geen film');
    assert.ok(!isReady(images, { format: 'png', scope: 'range', range: [2, 1], dpi: 150 }), 'lege reeks');

    const video = { ...creation(3), spec: { params: { quality: 150 } }, video: { blobId: 'v1', fps: 5, dpi: 150, frames: 3 } };
    video.frames[1].thumbBlobId = null;
    video.frames[2].thumbBlobId = null;
    assert.ok(isReady(video, { format: 'mp4', fps: 5, dpi: 150 }));
    assert.ok(!isReady(video, { format: 'mp4', fps: 10, dpi: 150 }), 'andere snelheid');
    assert.ok(!isReady(video, { format: 'mp4', fps: 5, dpi: 300 }), 'andere kwaliteit');
    assert.ok(isReady(video, { format: 'png', scope: 'range', range: [0, 0], dpi: 150 }), 'alleen het eerste frame heeft een preview');
    assert.ok(!isReady(video, { format: 'png', scope: 'all', dpi: 150 }));
    assert.ok(isReady({ ...video, video: { blobId: 'v1', fps: 5 } }, { format: 'mp4', fps: 5, dpi: 150 }), 'oude film zonder dpi: de Image quality telt');
});

test('downloadCreation: png op de dpi van de creatie komt uit de previews, zonder conversie', async () => {
    setAdapter(memoryAdapter());
    const c = { ...creation(2), spec: { params: { quality: 150 } } };
    for (const frame of c.frames) {
        await putBlob(new Uint8Array([1]), 'application/postscript', frame.psBlobId);
        await putBlob(new Uint8Array([5, 5, 5, frame.index]), 'image/png', frame.thumbBlobId);
    }
    const calls = [];
    const saved = [];
    const converter = { async convert(job) { calls.push(job); return { output: new Uint8Array([9]) }; } };
    const save = (blob, name) => saved.push({ name, type: blob.type, blob });

    assert.deepEqual(await downloadCreation(c, { format: 'png', scope: 'range', range: [1, 1], dpi: 150 }, { converter, save }), ['hades-slice-20260922-1405.png']);
    assert.equal(calls.length, 0);
    assert.deepEqual([...new Uint8Array(await saved[0].blob.arrayBuffer())], [5, 5, 5, 1], 'de preview van frame 1');

    saved.length = 0;
    await downloadCreation(c, { format: 'png', scope: 'all', dpi: 150 }, { converter, save });
    assert.equal(calls.length, 0);
    assert.equal(saved[0].type, 'application/zip', 'alle previews in één zip');

    await downloadCreation(c, { format: 'png', scope: 'all', dpi: 300 }, { converter, save });
    assert.equal(calls.length, 2, 'een andere dpi wordt wel gerenderd');
});

test('downloadCreation: de bij het maken gerenderde mp4 gaat zonder conversie de deur uit', async () => {
    setAdapter(memoryAdapter());
    const c = { ...creation(2), video: { blobId: 'v1', fps: 5, frames: 2 } };
    for (const frame of c.frames) await putBlob(new Uint8Array([1]), 'application/postscript', frame.psBlobId);
    await putBlob(new Uint8Array(7), 'video/mp4', 'v1');

    const calls = [];
    const saved = [];
    const converter = { async convert(job) { calls.push(job); return { output: new Uint8Array([9]) }; } };
    const save = (blob, name) => saved.push({ name, size: blob.size });

    assert.deepEqual(await downloadCreation(c, { format: 'mp4', fps: 5 }, { converter, save }), ['hades-slice-20260922-1405.mp4']);
    assert.equal(calls.length, 0);
    assert.equal(saved[0].size, 7);

    await downloadCreation(c, { format: 'mp4', fps: 10 }, { converter, save });
    assert.equal(calls.length, 1, 'een andere snelheid wordt wel opnieuw gerenderd');

    calls.length = 0;
    await downloadCreation({ ...c, video: { ...c.video, dpi: 150 } }, { format: 'mp4', fps: 5, dpi: 300 }, { converter, save });
    assert.equal(calls.length, 1, 'een andere kwaliteit ook');
    assert.deepEqual(calls[0].options, { crop: 'ink', dpi: 300, video: { fps: 5 } });

    calls.length = 0;
    await downloadCreation({ ...c, spec: { params: { quality: 150 } } }, { format: 'mp4', fps: 5, dpi: 150 }, { converter, save });
    assert.equal(calls.length, 0, 'oude video zonder dpi: de Image quality van de parameters telt');
});

test('csv: de waarden achter de plot via exportData; één bestand zo, meer als zip', async () => {
    const c = creation(3);
    c.kind = 'layer';
    const saved = [];
    const save = (blob, name) => saved.push({ name, type: blob.type, blob });
    const asked = [];
    const exportData = async (creation, indexes, { onProgress }) => {
        asked.push(indexes);
        onProgress?.('computing…');
        return indexes.map((index) => ({ index, text: `lon,lat\n${index},${index}\n` }));
    };
    const converter = { convert: async () => { throw new Error('csv komt niet door de converter'); } };

    assert.equal(fileName(c, 'csv'), 'hades-layer-20260922-1405-data.csv');
    assert.equal(fileName(c, 'csv', 1), 'hades-layer-20260922-1405-02-data.csv');
    assert.ok(FORMATS.find((f) => f.value === 'csv').data);
    assert.equal(isReady(c, { format: 'csv' }), false);

    const names = await downloadCreation(c, { format: 'csv', scope: 'selected', frame: 2 }, { converter, exportData, save });
    assert.deepEqual(names, ['hades-layer-20260922-1405-data.csv']);
    assert.deepEqual(asked, [[2]]);
    assert.equal(saved[0].type, 'text/csv');
    assert.equal(await saved[0].blob.text(), 'lon,lat\n2,2\n');

    const zipped = await downloadCreation(c, { format: 'csv', scope: 'range', range: [0, 1] }, { converter, exportData, save });
    assert.deepEqual(zipped, ['hades-layer-20260922-1405.zip']);
    assert.deepEqual(asked[1], [0, 1]);
    assert.equal(saved[1].type, 'application/zip');

    await assert.rejects(downloadCreation(c, { format: 'csv' }, { converter, save }), /not available/);
});
