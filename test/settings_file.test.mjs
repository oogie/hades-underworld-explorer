import test from 'node:test';
import assert from 'node:assert/strict';

const { parseSettings, readSettingsFile, SettingsFileError } = await import('../src/shared/workbench/settings_file.js');


const good = () => ({
    app: 'hades', version: '1.0.0', kind: 'layer', created: '2026-10-14T14:07:31.350Z',
    spec: { params: { mode: 'windowed', model: 'UU-P07' }, depth: { values: [450] }, geometry: { lat: 30, lng: 10, a: 55, b: 30, rotation: 0 }, mapView: { center: [31.3, 0.4], zoom: 1.7 } },
    jobs: [{ contractVersion: 2 }],
});

const fails = (text, pattern) => assert.throws(() => parseSettings(text), (error) => error instanceof SettingsFileError && pattern.test(error.message));


test('parseSettings: een gedownload instellingenbestand geeft kind en spec, zonder de jobs', () => {
    const { kind, spec } = parseSettings(JSON.stringify(good()));
    assert.equal(kind, 'layer');
    assert.deepEqual(spec, good().spec);
    assert.equal('jobs' in spec, false);
});

test('parseSettings: geen JSON, geen HADES-bestand of geen parameters', () => {
    fails('{not json', /not valid JSON/);
    fails('[1, 2]', /not a HADES settings file/);
    fails(JSON.stringify({ ...good(), app: 'other' }), /not a HADES settings file/);
    fails(JSON.stringify({ ...good(), kind: 'movie' }), /not a HADES settings file/);
    fails(JSON.stringify({ ...good(), spec: 'x' }), /not a HADES settings file/);
    fails(JSON.stringify({ ...good(), spec: { depth: { values: [1] } } }), /no parameters/);
});

test('parseSettings: diepte, geometrie en kaartbeeld alleen in de verwachte vorm', () => {
    const file = good();
    file.spec.depth = { values: ['deep'] };
    file.spec.geometry = 'here';
    file.spec.mapView = { center: [1], zoom: 'far' };
    const { spec } = parseSettings(JSON.stringify(file));
    assert.deepEqual(spec, { params: file.spec.params });
});

test('readSettingsFile: naam, aantal en grootte vóór de inhoud', async () => {
    const file = (name, text, extra = {}) => ({ name, size: text.length, type: '', text: async () => text, ...extra });
    const text = JSON.stringify(good());
    assert.equal((await readSettingsFile(file('hades-layer.json', text))).kind, 'layer');
    assert.equal((await readSettingsFile(file('settings', text, { type: 'application/json' }))).kind, 'layer');
    await assert.rejects(readSettingsFile(file('photo.png', text)), /"photo.png" is not a settings file/);
    await assert.rejects(readSettingsFile(file('a.json', text), 2), /one settings file at a time/);
    await assert.rejects(readSettingsFile(file('big.json', text, { size: 6 * 1024 * 1024 })), /too large/);
    await assert.rejects(readSettingsFile(null), /No file/);
});
