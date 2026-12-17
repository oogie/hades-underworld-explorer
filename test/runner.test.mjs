import test from 'node:test';
import assert from 'node:assert/strict';

import { chunk, runOperations, renderPreviews } from '../src/shared/jobs/runner.js';
import { runCreation } from '../src/shared/jobs/creation_runner.js';
import { setAdapter, memoryAdapter } from '../src/shared/store/db.js';
import { getCreation, listCreations } from '../src/shared/store/creations.js';
import { getBlob } from '../src/shared/store/blobs.js';

const ops = (n) => Array.from({ length: n }, (_, i) => ({ label: `l${i}`, name: `${i}.ps`, caption: `${i} km`, job: { i } }));

function fakeBackend(calls = []) {
    return {
        calls,
        async run(batch, { onProgress, onBatchProgress, signal }) {
            calls.push(batch.length);
            onBatchProgress?.({ index: 1, total: batch.length, phase: 'start' });
            onProgress?.('run-p');
            onBatchProgress?.({ index: 1, total: batch.length, phase: 'done' });
            if (batch.length > 1) {
                onBatchProgress?.({ index: 2, total: batch.length, phase: 'start' });
                onProgress?.('run-d3int-layer');
            }
            if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
            return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array([1, 2, 3]) })), failures: [] };
        },
    };
}

const fakeConverter = {
    async convert({ postscript, format, onProgress }) {
        if (format === 'mp4') {
            onProgress?.('encode 1/2');
            return { output: new Uint8Array(postscript.length * 10) };
        }
        return { output: new Uint8Array(postscript.byteLength + 1) };
    },
};

test('chunk knipt in batches van zestien', () => {
    assert.deepEqual(chunk(ops(35)).map((b) => b.length), [16, 16, 3]);
});

test('runOperations voert batches uit en meldt gecombineerde voortgang', async () => {
    const backend = fakeBackend();
    const progress = [];
    const { files, failures } = await runOperations(ops(20), { backend, onProgress: (p) => progress.push(p) });
    assert.deepEqual(backend.calls, [16, 4]);
    assert.equal(files.length, 20);
    assert.equal(failures.length, 0);
    assert.equal(progress.at(-1).done, 20);
    assert.equal(progress.at(-1).total, 20);
    assert.ok(progress.some((p) => p.stage === 'frames' && p.done === 1), 'een afgerond frame telt');
    assert.ok(!progress.some((p) => p.done === 17 && p.total === 20) || progress.some((p) => p.done === 16), 'de tweede batch telt door');
    assert.ok(progress.every((p) => p.done <= p.total));
    assert.ok(progress.some((p) => p.phase === 'run-p' && p.done === 0), 'de fase van het lopende frame');
    assert.ok(progress.some((p) => p.phase === 'run-d3int-layer' && p.done === 1), 'met het frame dat loopt');
    assert.ok(progress.some((p) => p.phase === 'run-p' && p.done === 16), 'ook in de tweede batch');
});

test('runCreation onthoudt de gemeten duur van een geslaagde creatie', async () => {
    setAdapter(memoryAdapter());
    const learned = [];
    const timing = { expect: { plot: 5 }, remember: (l) => learned.push(l) };
    await runCreation({ kind: 'layer', spec: {}, operations: ops(1), backend: fakeBackend(), converter: fakeConverter, dpi: 72, timing });
    assert.equal(learned.length, 1);
    assert.ok('plot' in learned[0] && 'convert' in learned[0], Object.keys(learned[0]).join());
    const failing = { async run() { throw new Error('x'); } };
    await runCreation({ kind: 'layer', spec: {}, operations: ops(1), backend: failing, converter: fakeConverter, dpi: 72, timing });
    assert.equal(learned.length, 1, 'een mislukte creatie leert niets');
});

test('runOperations vraagt per batch verse modelbytes en geeft ze aan de backend', async () => {
    const seen = [];
    const backend = { async run(batch, { inputs }) { seen.push(inputs); return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array(1) })), failures: [] }; } };
    let loads = 0;
    await runOperations(ops(20), { backend, loadInputs: async () => ({ '/m.bin': new ArrayBuffer(loads += 1) }) });
    assert.equal(loads, 2, 'één keer per batch: de worker neemt de buffers over');
    assert.deepEqual(seen.map((i) => i['/m.bin'].byteLength), [1, 2]);
});

test('runOperations geeft het geïmporteerde model (sessionModel) met elke batch aan de backend', async () => {
    const seen = [];
    const backend = { async run(batch, options) { seen.push(options); return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array(1) })), failures: [] }; } };
    const sessionModel = { id: 'session-model-1', modes: {} };
    await runOperations(ops(20), { backend, manifest: { models: [] }, sessionModel });
    assert.equal(seen.length, 2);
    assert.ok(seen.every((options) => options.sessionModel === sessionModel && options.manifest.models.length === 0));
    await runOperations(ops(1), { backend });
    assert.equal('sessionModel' in seen[2], false, 'zonder geïmporteerd model geen sleutel');
});

test('runCreation: het label en het sessionModel komen aan', async () => {
    setAdapter(memoryAdapter());
    const seen = [];
    const backend = { async run(batch, options) { seen.push(options); return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array(1) })), failures: [] }; } };
    const sessionModel = { id: 'session-model-1', modes: {} };
    const creation = await runCreation({ kind: 'layer', spec: { params: {} }, operations: ops(1), backend, converter: fakeConverter, dpi: 72, sessionModel, label: 'imported model: own P' });
    assert.equal(seen[0].sessionModel, sessionModel);
    assert.equal(creation.label, 'imported model: own P');
    assert.equal((await getCreation(creation.id)).label, 'imported model: own P');
});

test('runOperations stopt bij annuleren', async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(runOperations(ops(3), { backend: fakeBackend(), signal: controller.signal }), { name: 'AbortError' });
});

test('renderPreviews levert een png per bestand', async () => {
    const previews = await renderPreviews([{ name: 'a.ps', bytes: new Uint8Array(5) }], { converter: fakeConverter, dpi: 72 });
    assert.equal(previews[0].name, 'a.png');
    assert.equal(previews[0].bytes.length, 6);
});

test('runCreation: opslaan als running, daarna done met frames en blobs', async () => {
    setAdapter(memoryAdapter());
    const updates = [];
    const creation = await runCreation({
        kind: 'layer', spec: { params: {} }, operations: ops(2),
        backend: fakeBackend(), converter: fakeConverter, dpi: 72,
        onUpdate: (c, p) => updates.push([c.status, p?.stage ?? null]),
    });
    assert.equal(creation.status, 'done');
    assert.equal(creation.frames.length, 2);
    assert.equal(creation.frames[1].caption, '1 km');
    assert.equal(updates[0][0], 'running');
    assert.equal(updates.at(-1)[1], null);

    const stored = await getCreation(creation.id);
    assert.equal(stored.status, 'done');
    assert.equal(stored.jobs.length, 2);
    assert.ok(await getBlob(stored.frames[0].thumbBlobId));
    assert.equal((await listCreations('layer')).length, 1);
});

test('runCreation met video: één mp4, alleen frame 0 een thumbnail, voortgang uit de worker', async () => {
    setAdapter(memoryAdapter());
    const progress = [];
    const creation = await runCreation({
        kind: 'slice', spec: { params: {} }, operations: ops(3), video: { fps: 5 },
        backend: fakeBackend(), converter: fakeConverter, dpi: 150,
        onUpdate: (c, p) => { if (p) progress.push(p.sections.find((s) => s.active)); },
    });
    assert.equal(creation.status, 'done');
    assert.deepEqual(creation.video && { fps: creation.video.fps, frames: creation.video.frames }, { fps: 5, frames: 3 });
    assert.equal((await getBlob(creation.video.blobId)).size, 30);
    assert.equal(creation.frames.length, 3, 'het PostScript per frame blijft bewaard');
    assert.ok(creation.frames[0].thumbBlobId && creation.frames[1].thumbBlobId === null);
    assert.ok(progress.some((s) => s?.key === 'create' && s.label === 'create video' && s.counter === '1/2'), 'het coderen telt in het vak create video');
    assert.ok(progress.some((s) => s?.key === 'save' && s.fill === 1 && s.counter === null), 'opgeslagen, zonder teller');
    assert.equal((await getCreation(creation.id)).video.blobId, creation.video.blobId);
});

test('runCreation met video: mislukt de film, dan toch plaatjes met een notitie', async () => {
    setAdapter(memoryAdapter());
    const converter = { async convert(job) { if (job.format === 'mp4') throw new Error('no VideoEncoder'); return fakeConverter.convert(job); } };
    const creation = await runCreation({ kind: 'layer', spec: {}, operations: ops(2), video: { fps: 2 }, backend: fakeBackend(), converter, dpi: 72 });
    assert.equal(creation.status, 'done');
    assert.equal(creation.video, null);
    assert.match(creation.notice, /could not be made.*no VideoEncoder/);
    assert.ok(creation.frames.every((f) => f.thumbBlobId));
});

test('runCreation zonder reeks maakt geen video, ook niet als erom gevraagd wordt', async () => {
    setAdapter(memoryAdapter());
    const creation = await runCreation({ kind: 'layer', spec: {}, operations: ops(1), video: { fps: 2 }, backend: fakeBackend(), converter: fakeConverter, dpi: 72 });
    assert.equal(creation.video, null);
});

test('runCreation: fout van de backend wordt status error met melding', async () => {
    setAdapter(memoryAdapter());
    const backend = { async run() { throw new Error('model file missing'); } };
    const creation = await runCreation({ kind: 'layer', spec: {}, operations: ops(1), backend, converter: fakeConverter, dpi: 72 });
    assert.equal(creation.status, 'error');
    assert.match(creation.error, /model file missing/);
    assert.equal((await getCreation(creation.id)).status, 'error');
});

test('runCreation: annuleren wordt status cancelled zonder melding', async () => {
    setAdapter(memoryAdapter());
    const controller = new AbortController();
    controller.abort();
    const creation = await runCreation({ kind: 'layer', spec: {}, operations: ops(1), backend: fakeBackend(), converter: fakeConverter, dpi: 72, signal: controller.signal });
    assert.equal(creation.status, 'cancelled');
    assert.equal(creation.error, null);
});

test('runCreation: ondertussen verwijderd (andere tab), dan removed en geen blobs achterlaten', async () => {
    setAdapter(memoryAdapter());
    const { removeCreation } = await import('../src/shared/store/creations.js');
    const { db } = await import('../src/shared/store/db.js');
    //de backend verwijdert de creatie halverwege, zoals een andere tab zou doen
    const backend = {
        async run(batch) {
            await removeCreation((await listCreations())[0].id);
            return { files: batch.map((op) => ({ name: op.name, bytes: new Uint8Array([1]) })), failures: [] };
        },
    };
    const creation = await runCreation({ kind: 'layer', spec: {}, operations: ops(2), backend, converter: fakeConverter, dpi: 72 });
    assert.equal(creation.status, 'done', 'het werk zelf is gelukt');
    assert.equal(creation.removed, true);
    assert.equal(await getCreation(creation.id), undefined, 'niet stiekem teruggezet');
    assert.deepEqual(await db().all('blobs'), [], 'de blobs van een verwijderde creatie zijn weg');
});
