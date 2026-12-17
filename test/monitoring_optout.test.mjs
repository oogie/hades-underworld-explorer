import test from 'node:test';
import assert from 'node:assert/strict';

//een localStorage voor Node, vóór de modules geladen worden
const store = new Map();
globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
};

const { isOptedOut, setOptedOut, onOptOutChange } = await import('../src/shared/monitoring/optout.js');
const { initAnalytics, trackCreation, creationEvent } = await import('../src/shared/monitoring/analytics.js');

const config = { monitoring: { enabled: true }, analytics: { script: '', creationUrl: '/api/telemetry/creation' } };
const layer = { kind: 'layer', status: 'done', frames: [{}, {}, {}], video: null, spec: { params: { model: 'UU-P07', mode: 'global', pathType: 'x' } } };

test('de keuze: standaard aan, uitzetten zet ook de sleutel van Plausible, en meldt zich', () => {
    const seen = [];
    const stop = onOptOutChange((off) => seen.push(off));
    assert.equal(isOptedOut(), false);
    setOptedOut(true);
    assert.equal(isOptedOut(), true);
    assert.equal(store.get('plausible_ignore'), 'true');
    setOptedOut(false);
    assert.equal(isOptedOut(), false);
    assert.equal(store.has('plausible_ignore'), false);
    assert.deepEqual(seen, [true, false]);
    stop();
});

test('de keuze overleeft "reset to defaults" (settings.clear wist alleen de hades.-prefix)', () => {
    setOptedOut(true);
    assert.ok([...store.keys()].every((key) => !key.startsWith('hades.')));
    setOptedOut(false);
});

test('wat er over een creatie gemeld wordt', () => {
    assert.deepEqual(creationEvent(layer), { kind: 'layer', frames: 3, model: 'UU-P07', mode: 'global' });
    //een film telt zijn frames; een slice meldt de slicing mode; een geïmporteerd model alleen dát
    const slice = { kind: 'slice', status: 'done', frames: [{}], video: { frames: 25 }, spec: { params: { model: 'session-model-1', pathType: 'curve', mode: 'x' } } };
    assert.deepEqual(creationEvent(slice, { imported: true }), { kind: 'slice', frames: 25, model: 'imported', mode: 'curve' });
});

test('melden: alleen geslaagd, en niet na de opt-out', () => {
    const calls = [];
    globalThis.fetch = (url, options) => { calls.push({ url, body: JSON.parse(options.body), options }); return Promise.resolve(); };
    globalThis.window = {};
    globalThis.document = { createElement: () => ({}), head: { appendChild: () => {} } };
    initAnalytics(config);

    trackCreation(layer);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, '/api/telemetry/creation');
    assert.deepEqual(calls[0].body, { kind: 'layer', frames: 3, model: 'UU-P07', mode: 'global' });
    assert.equal(calls[0].options.credentials, 'omit');

    trackCreation({ ...layer, status: 'error' });
    trackCreation({ ...layer, status: 'cancelled' });
    assert.equal(calls.length, 1);

    setOptedOut(true);
    trackCreation(layer);
    assert.equal(calls.length, 1);
    setOptedOut(false);
});

test('de dev-build meldt niets', () => {
    const calls = [];
    globalThis.fetch = () => { calls.push(1); return Promise.resolve(); };
    initAnalytics({ ...config, monitoring: { enabled: false } });
    trackCreation(layer);
    assert.equal(calls.length, 0);
});

test('versturen en vergeten: een geweigerde, mislukte of ontbrekende fetch merkt niemand', async () => {
    initAnalytics(config);
    const rejections = [];
    const onRejection = (reason) => rejections.push(reason);
    process.on('unhandledRejection', onRejection);

    //trackCreation geeft niets terug waar iemand op kan wachten
    globalThis.fetch = () => new Promise(() => {});
    assert.equal(trackCreation(layer), undefined);
    globalThis.fetch = () => Promise.resolve({ ok: false, status: 500 });
    assert.doesNotThrow(() => trackCreation(layer));
    globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    assert.doesNotThrow(() => trackCreation(layer));
    globalThis.fetch = () => { throw new Error('no fetch'); };
    assert.doesNotThrow(() => trackCreation(layer));

    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off('unhandledRejection', onRejection);
    assert.deepEqual(rejections, []);
});
