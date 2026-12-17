// De modellenstap (scripts/models-build.mjs): van models.config.json en models/ naar de dataset in data/.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { buildModels, validateConfig, datasetId } from '../scripts/models-build.mjs';
import { asciiFixture } from './_d3int_fixtures.mjs';

//een lege installatie: een minimale release van de compute engine, een config en een topografie
async function installation(config, files = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hades-models-'));
    const release = path.join(root, 'backend/wasm-runtime/release-test');
    fs.mkdirSync(path.join(release, 'artifacts'), { recursive: true });
    fs.writeFileSync(path.join(root, 'backend/current.json'), JSON.stringify({ releaseId: 'release-test' }));
    fs.writeFileSync(path.join(release, 'backend_model_manifest.json'), JSON.stringify({ contractVersion: 2, productDefinitions: { data: {} }, models: [] }));
    fs.writeFileSync(path.join(release, 'artifacts/engine.wasm'), 'engine');
    fs.writeFileSync(path.join(root, 'models.config.json'), JSON.stringify(config));
    for (const [name, bytes] of Object.entries({ 'topo4c.bin': Buffer.alloc(16), ...files })) {
        fs.mkdirSync(path.dirname(path.join(root, 'models', name)), { recursive: true });
        fs.writeFileSync(path.join(root, 'models', name), bytes);
    }
    return root;
}

const model = (id, extra = {}) => ({ id, file: `${id}.d3int`, type: 'P', year: 2020, citation: 'Someone (2020)', ...extra });
const d3int = async () => Buffer.from(await asciiFixture().arrayBuffer());

test('zonder modelbestanden stopt de stap met een aanwijzing', async () => {
    const root = await installation({ models: [model('A')] });
    await assert.rejects(buildModels({ root, log() {} }), /Zet minimaal 1 model in models\//);
});

test('een aanwezig model komt in het manifest, een ontbrekend wordt overgeslagen', async () => {
    const root = await installation({ models: [model('A'), model('B')] }, { 'A.d3int': await d3int() });
    const lines = [];
    const { manifest, dataset, dataDir } = await buildModels({ root, log: (line) => lines.push(line) });

    assert.deepEqual(manifest.models.map((entry) => entry.id), ['A']);
    assert.ok(lines.some((line) => /overgeslagen\s+B/.test(line)));

    const [entry] = manifest.models;
    assert.deepEqual(entry.runtimeInputs.slice.d3intHeader, ['2 2 2 1 1 -1 -1 0 0 90 1 1', '10 20']);
    assert.deepEqual(entry.capabilities.layer, { products: ['data', 'Ptemp'], waves: ['P'] });
    assert.equal(entry.runtimeInputs.slice.model.file.path, 'A.d3int');
    assert.equal(entry.runtimeInputs.slice.topography.file.path, 'topo4c.bin');
    assert.equal(entry.runtimeInputs.layer.topography, undefined);
    assert.deepEqual(entry.depthRangeKm, { min: 10, max: 20 });
    assert.equal(entry.scientific.scientificStatus, 'relevant');

    //de dataset: het model, het gemaakte f.A-bestand en de topografie, elk met een gzip-versie
    assert.deepEqual(dataset.files.map((file) => file.path), ['A.d3int', 'metadata/f.A', 'topo4c.bin']);
    for (const file of dataset.files) assert.ok(fs.existsSync(path.join(dataDir, file.path + '.gz')), file.path);
    assert.ok(fs.existsSync(path.join(dataDir, 'topo4c.bin.shuf.gz')));
    assert.match(fs.readFileSync(path.join(dataDir, 'metadata/f.A'), 'utf8'), /^TOMO_TYPE=P\n/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data/current.json'), 'utf8')).datasetReleaseId, dataset.id);

    //dezelfde invoer geeft hetzelfde id; een ander bestand een ander id
    assert.equal((await buildModels({ root, log() {} })).dataset.id, dataset.id);
    assert.notEqual(datasetId([{ path: 'A.d3int', sha256: 'x', sizeBytes: 1 }]).id, dataset.id);
});

test('een ongeldig modelbestand noemt het model en de reden', async () => {
    const root = await installation({ models: [model('A')] }, { 'A.d3int': 'geen model' });
    await assert.rejects(buildModels({ root, log() {} }), /A: models\/A\.d3int is geen geldig D3INT-bestand/);
});

test('de config wordt gecontroleerd', () => {
    assert.throws(() => validateConfig({ models: [model('A'), model('A')] }), /komt twee keer voor/);
    assert.throws(() => validateConfig({ models: [model('A', { type: 'X' })] }), /type moet P, S of votemap zijn/);
    assert.throws(() => validateConfig({ models: [model('A', { file: '../A.d3int' })] }), /relatief pad/);
    assert.throws(() => validateConfig({ models: [model('session-model-1')] }), /session-model-/);
    assert.equal(validateConfig({ models: [model('A')] }).topography, 'topo4c.bin');
});
