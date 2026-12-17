#!/usr/bin/env node
// Maakt van models.config.json en de bestanden in models/ de dataset die de site serveert.
// Draait als `npm run models` en als eerste stap van start, watch en build.
//
//   models.config.json            welke modellen de site aanbiedt, zie README
//   models/                       de modelbestanden (D3INT) en de topografie
//   data/<datasetId>/             wat de webserver serveert: de bestanden uit models/ (hardlinks),
//                                 per model een f.<id>-bestand en manifest.json
//   data/current.json             welke dataset actief is; de build leest dit (webpack/cfgpart.wasm.js)
//   <bestand>.gz                  naast elk databestand en elk bestand van de compute engine: wat de app
//                                 ophaalt en zelf uitpakt (webservers comprimeren .bin en .data doorgaans niet)
//   <bestand>.shuf.gz             naast de topografie: eerst byte shuffle, dan gzip; de app haalt die op
//                                 in plaats van de .gz en zet de bytes terug
//
// Een model waarvan het bestand ontbreekt wordt overgeslagen. Het datasetId is een hash over de
// bestanden: verandert er een bestand, dan verandert het id en haalt de browser de data opnieuw op.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { shuffle, unshuffle, STRIDE } from '../src/shared/data/byte_shuffle.js';
import { inspectD3intFile } from '../src/shared/tomo_backend/d3int_inspector.js';
import { deriveLayerFootprint, deriveVoteRendering } from '../src/shared/tomo_backend/imported_model_metadata.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TYPES = { P: 'P', S: 'S', votemap: 'votes' };
const STATUSES = ['recommended', 'relevant', 'work-in-progress', 'relevant-historical', 'historical'];
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.+-]*$/;
const TOPOGRAPHY_VIRTUAL_PATH = '/models/topo4c.bin';

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const mb = (bytes) => (bytes / 1e6).toFixed(1).padStart(7) + ' MB';

function fail(message) {
    throw new Error(message);
}


//--- config

//een pad uit de config: relatief, met /, zonder .. (het wordt ook een URL onder data/<datasetId>/)
function relativePath(value, label) {
    if (typeof value !== 'string' || !value) fail(`${label} ontbreekt`);
    const normalized = path.posix.normalize(value);
    if (normalized !== value || value.startsWith('/') || value.startsWith('..') || value.includes('\\'))
        fail(`${label} moet een relatief pad zijn zonder '..': ${value}`);
    return value;
}

export function validateConfig(config) {
    if (!config || typeof config !== 'object' || !Array.isArray(config.models))
        fail('models.config.json moet een lijst "models" bevatten');

    const topography = relativePath(config.topography ?? 'topo4c.bin', 'topography');
    const ids = new Set();

    const models = config.models.map((model, index) => {
        const where = `models[${index}]${model && model.id ? ` (${model.id})` : ''}`;
        if (!model || typeof model !== 'object') fail(`${where} is geen object`);
        if (!MODEL_ID.test(model.id || '')) fail(`${where}: id mag alleen letters, cijfers en _ . + - bevatten`);
        if (/^session-model-/.test(model.id)) fail(`${where}: een id mag niet met session-model- beginnen`);
        if (model.alias !== undefined && !MODEL_ID.test(model.alias)) fail(`${where}: alias mag alleen letters, cijfers en _ . + - bevatten`);
        for (const id of [model.id, model.alias].filter(Boolean)) {
            if (ids.has(id)) fail(`${where}: id of alias ${id} komt twee keer voor`);
            ids.add(id);
        }
        if (!TYPES[model.type]) fail(`${where}: type moet P, S of votemap zijn`);
        const status = model.status ?? 'relevant';
        if (!STATUSES.includes(status)) fail(`${where}: status moet een van ${STATUSES.join(', ')} zijn`);

        return {
            ...model,
            status,
            label: model.label || model.id,
            file: relativePath(model.file, `${where}: file`),
            metadata: model.metadata === undefined ? null : relativePath(model.metadata, `${where}: metadata`),
            urls: Array.isArray(model.urls) ? model.urls : [],
        };
    });

    return { topography, models };
}


//--- manifest

//een headerwaarde als tekst: de kortste schrijfwijze van een 4-byte float
function numberText(value) {
    const rounded = Number(value.toPrecision(7));
    return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function headerText(descriptor) {
    const values = [
        descriptor.nx, descriptor.ny, descriptor.nz, descriptor.dx, descriptor.dy,
        descriptor.origin.longitude, descriptor.origin.latitude,
        descriptor.projection.longitude, descriptor.projection.latitude, descriptor.projection.azimuth,
        descriptor.igr, descriptor.isp,
    ];
    return [values.map(numberText).join(' '), descriptor.depths.map(numberText).join(' ')];
}

//het f.<id>-bestand dat de plotsoftware leest, voor een model zonder eigen metadata-bestand
export function metadataText(model) {
    return [
        `TOMO_TYPE=${model.type}`,
        'DIR=/models',
        `FILE1=$DIR/${path.posix.basename(model.file)}`,
        'FILE2=$DIR',
        'FILE3=$DIR',
        'FILE4=$DIR',
        'FILE5=$DIR',
        'FILE6=$DIR',
        'MAP=$P/data/world1c_gmt',
        'EVENTS= -d $P/data/events_AK135_geocentric_2000',
        '',
    ].join('\n');
}

function voteRendering(model, descriptor) {
    const rendering = deriveVoteRendering(descriptor);
    return {
        ...rendering,
        bins: rendering.bins.map((bin) => ({ value: bin.value, label: bin.value === 1 ? '1 vote' : `${bin.value} votes` })),
    };
}

//→ de manifestregel van één model. `files`: { model, metadata, topography } elk { path, sizeBytes }
export function manifestEntry(model, descriptor, files) {
    const basename = path.posix.basename(model.file);
    const votemap = model.type === 'votemap';
    const products = votemap ? ['votemap'] : ['data', `${model.type}temp`];
    const waves = votemap ? [] : [model.type];
    const footprint = deriveLayerFootprint(descriptor);
    const layerBounds = model.layerBounds !== undefined ? model.layerBounds
        : votemap && footprint.kind === 'global' ? { x1: -180, y1: -90, x2: 180, y2: 90 }
        : footprint.layerBounds;
    const depthRangeKm = model.depthRangeKm !== undefined ? model.depthRangeKm
        : votemap || footprint.layerBounds ? { ...descriptor.depthRangeKm }
        : null;
    //de naam waaronder de app en de plotsoftware het model kennen
    const runtimeId = model.alias || model.id;

    const file = (entry) => ({ path: entry.path, exists: true, sizeBytes: entry.sizeBytes });
    const input = (mode) => ({
        model: { url: `models/${basename}`, virtualPath: `/models/${basename}`, file: file(files.model) },
        metadata: { url: `metadata/f.${model.id}`, virtualPath: `/work/Tomo_plot/F.files_Web/f.${runtimeId}`, file: file(files.metadata) },
        d3intHeader: headerText(descriptor),
        ...(mode === 'slice'
            ? { topography: { url: 'models/topo4c.bin', virtualPath: TOPOGRAPHY_VIRTUAL_PATH, file: file(files.topography) } }
            : {}),
    });
    const capability = () => ({ products: [...products], waves: [...waves] });

    return {
        id: model.id,
        label: model.label,
        tomoType: model.type,
        modelFile: file(files.model),
        ...(model.alias ? { demoManifest: { id: model.alias } } : {}),
        ...(depthRangeKm ? { depthRangeKm } : {}),
        runtimeInputs: { slice: input('slice'), layer: input('layer') },
        capabilities: { slice: capability(), layer: capability() },
        scientific: {
            wave: TYPES[model.type],
            ...(votemap ? { voteComposition: model.voteComposition || model.label, voteRendering: voteRendering(model, descriptor) } : {}),
            ...(model.group ? { group: model.group } : {}),
            year: Number.isFinite(model.year) ? model.year : null,
            citation: model.citation || '',
            referenceUrls: [...model.urls],
            scientificStatus: model.status,
        },
        ...(layerBounds ? { layerBounds } : {}),
    };
}

//het datasetId: een hash over pad, sha256 en grootte van elk bestand, gesorteerd op pad
export function datasetId(files) {
    const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
        .map(({ path: filePath, sha256, sizeBytes }) => ({ path: filePath, sha256, sizeBytes }));
    const digest = crypto.createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
    return { id: `data-${digest.slice(0, 16)}`, files: sorted };
}


//--- bestanden

async function sha256(file) {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

//hash en descriptor per bronbestand, onthouden zolang grootte en wijzigingstijd gelijk blijven: het
//controleren van een model leest het hele bestand
function createCache(file) {
    let stored = {};
    try { stored = readJson(file); } catch { /* geen of onleesbare cache: opnieuw opbouwen */ }
    const next = {};

    return {
        async get(source, kind, compute) {
            const stat = fs.statSync(source);
            const key = `${kind}:${source}`;
            const hit = stored[key];
            const value = hit && hit.size === stat.size && hit.mtimeMs === stat.mtimeMs ? hit.value : await compute();
            next[key] = { size: stat.size, mtimeMs: stat.mtimeMs, value };
            return value;
        },
        save() {
            writeAtomic(file, JSON.stringify(next) + '\n');
        },
    };
}

//de bron als hardlink in de datasetmap; een kopie als dat niet kan (ander bestandssysteem)
function stage(source, target) {
    const from = fs.statSync(source);
    const to = fs.statSync(target, { throwIfNoEntry: false });
    if (to && to.ino === from.ino && to.dev === from.dev) return;
    if (to && to.size === from.size && to.mtimeMs >= from.mtimeMs && to.nlink === 1) return;   //een eerdere kopie

    //naast het doel klaarzetten en dan hernoemen, zodat de webserver het bestand nooit mist
    const temporary = `${target}.tmp-${process.pid}`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.rmSync(temporary, { force: true });
    try { fs.linkSync(source, temporary); }
    catch { fs.copyFileSync(source, temporary); }
    fs.renameSync(temporary, target);
}

//eerst naast het doel schrijven en dan hernoemen: een lezer ziet nooit een half bestand, en een
//hardlink naar het oude bestand blijft ongemoeid
function writeAtomic(file, bytes) {
    const temporary = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(temporary, bytes);
    fs.renameSync(temporary, file);
}

function writeIfChanged(file, text) {
    if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, text);
}

//de gzip-versie naast elk bestand, alleen als die ontbreekt of ouder is dan het bestand. Van de
//bestanden in `shuffled` ook de byte-shuffled versie (<bestand>.shuf.gz, zie src/shared/data/byte_shuffle.js);
//de gewone .gz blijft ernaast staan als terugval
function packFiles(files, shuffled = new Set()) {
    let packed = 0, plain = 0, made = 0;
    const stale = (target, stat) => !fs.existsSync(target) || fs.statSync(target).mtimeMs < stat.mtimeMs;

    for (const file of files) {
        const target = file + '.gz';
        const stat = fs.statSync(file);
        if (stale(target, stat)) {
            writeAtomic(target, zlib.gzipSync(fs.readFileSync(file), { level: 9 }));
            made += 1;
        }

        let line = target;   //wat de app ophaalt
        if (shuffled.has(file) && stat.size % STRIDE === 0) {
            line = file + '.shuf.gz';
            if (stale(line, stat)) {
                const bytes = fs.readFileSync(file);
                const mixed = shuffle(bytes);
                //de browser moet er precies het origineel van terugkrijgen
                if (Buffer.compare(unshuffle(mixed), bytes) !== 0) throw new Error(`herschikken is niet omkeerbaar: ${file}`);
                writeAtomic(line, zlib.gzipSync(mixed, { level: 9 }));
                made += 1;
            }
        }
        else if (shuffled.has(file)) {
            console.warn(`let op: ${file} is geen veelvoud van ${STRIDE} bytes, niet herschikt`);
            fs.rmSync(file + '.shuf.gz', { force: true });
        }

        packed += fs.statSync(line).size;
        plain += stat.size;
    }
    return { packed, plain, made };
}

function engineFiles(root) {
    const current = readJson(path.join(root, 'backend/current.json'));
    const releaseDir = path.join(root, 'backend/wasm-runtime', current.releaseId);
    const artifacts = path.join(releaseDir, 'artifacts');
    return {
        releaseDir,
        files: fs.readdirSync(artifacts).filter((name) => !name.endsWith('.gz')).map((name) => path.join(artifacts, name)),
    };
}


//--- de stap zelf

export async function buildModels({ root = ROOT, log = console.log } = {}) {
    const configFile = path.join(root, 'models.config.json');
    if (!fs.existsSync(configFile)) fail(`models.config.json ontbreekt in ${root}`);
    const config = validateConfig(readJson(configFile));
    const source = path.join(root, 'models');
    const dataRoot = path.join(root, 'data');
    fs.mkdirSync(dataRoot, { recursive: true });
    const cache = createCache(path.join(dataRoot, '.cache.json'));

    const present = config.models.filter((model) => fs.existsSync(path.join(source, model.file)));
    for (const model of config.models) {
        if (!present.includes(model)) log(`overgeslagen  ${model.id}: models/${model.file} ontbreekt`);
    }
    if (!present.length)
        fail('Geen modellen gevonden. Zet minimaal 1 model in models/ en neem het op in models.config.json (zie README).');

    const topographySource = path.join(source, config.topography);
    if (!fs.existsSync(topographySource))
        fail(`De topografie ontbreekt: models/${config.topography}`);

    const hashed = async (relative) => {
        const file = path.join(source, relative);
        return { path: relative, sizeBytes: fs.statSync(file).size, sha256: await cache.get(file, 'sha256', () => sha256(file)) };
    };

    const virtualNames = new Map();
    const generated = new Map();   //pad onder de dataset → tekst, voor de f.<id>-bestanden die deze stap maakt
    const datasetFiles = new Map([[config.topography, await hashed(config.topography)]]);
    const prepared = [];

    for (const model of present) {
        const basename = path.posix.basename(model.file);
        if (virtualNames.has(basename))
            fail(`${model.id} en ${virtualNames.get(basename)} hebben dezelfde bestandsnaam (${basename}); geef een van de twee een andere naam`);
        virtualNames.set(basename, model.id);

        const file = path.join(source, model.file);
        let descriptor;
        try {
            descriptor = await cache.get(file, 'd3int', async () => {
                const { dataStats, depths, nx, ny, nz, dx, dy, origin, projection, igr, isp, depthRangeKm, format } = await inspectD3intFile(await fs.openAsBlob(file));
                return { dataStats, depths, nx, ny, nz, dx, dy, origin, projection, igr, isp, depthRangeKm, format };
            });
        }
        catch (error) {
            fail(`${model.id}: models/${model.file} is geen geldig D3INT-bestand (${error.code || 'fout'}: ${error.message})`);
        }

        datasetFiles.set(model.file, await hashed(model.file));

        let metadata;
        if (model.metadata) {
            if (!fs.existsSync(path.join(source, model.metadata))) fail(`${model.id}: models/${model.metadata} ontbreekt`);
            metadata = await hashed(model.metadata);
        }
        else {
            const text = metadataText(model);
            const relative = `metadata/f.${model.id}`;
            generated.set(relative, text);
            metadata = { path: relative, sizeBytes: Buffer.byteLength(text), sha256: crypto.createHash('sha256').update(text).digest('hex') };
        }
        datasetFiles.set(metadata.path, metadata);
        prepared.push({ model, descriptor, metadata });
    }

    const dataset = datasetId([...datasetFiles.values()]);
    const dataDir = path.join(dataRoot, dataset.id);
    const engine = engineFiles(root);
    const base = readJson(path.join(engine.releaseDir, 'backend_model_manifest.json'));

    const manifest = {
        datasetReleaseId: dataset.id,
        contractVersion: base.contractVersion,
        productDefinitions: base.productDefinitions,
        models: prepared.map(({ model, descriptor, metadata }) => manifestEntry(model, descriptor, {
            model: datasetFiles.get(model.file),
            metadata,
            topography: datasetFiles.get(config.topography),
        })),
    };

    for (const entry of dataset.files) {
        const target = path.join(dataDir, entry.path);
        if (generated.has(entry.path)) writeIfChanged(target, generated.get(entry.path));
        else stage(path.join(source, entry.path), target);
    }
    writeIfChanged(path.join(dataDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

    const shuffled = new Set([path.join(dataDir, config.topography)]);
    const { packed, plain, made } = packFiles([...engine.files, ...dataset.files.map((entry) => path.join(dataDir, entry.path))], shuffled);

    writeIfChanged(path.join(dataRoot, 'current.json'), JSON.stringify({
        datasetReleaseId: dataset.id,
        files: dataset.files,
        shuffled: [config.topography],
        totalBytes: dataset.files.reduce((sum, entry) => sum + entry.sizeBytes, 0),
    }, null, 2) + '\n');
    cache.save();

    const stale = fs.readdirSync(dataRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== dataset.id).map((entry) => entry.name);
    if (stale.length) log(`oude datasets in data/, handmatig op te ruimen: ${stale.join(', ')}`);

    log(`modellen      ${manifest.models.length} van ${config.models.length}: ${manifest.models.map((entry) => entry.id).join(', ')}`);
    log(`dataset       ${dataset.id}; gzip ${made} gemaakt, ${mb(plain)} wordt ${mb(packed)} over de lijn`);

    return { manifest, dataset, dataDir };
}


if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    buildModels().catch((error) => {
        console.error(`models: ${error.message}`);
        process.exit(1);
    });
}
