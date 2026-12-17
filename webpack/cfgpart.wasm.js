const fs = require('fs');
const path = require('path');

//De compute engine staat in backend/, de dataset in data/ (gemaakt door `npm run models` uit
//models.config.json en models/). Deze module leest welke release en welke dataset actief zijn en
//zet de release bij de build in dist/wasm-runtime/<releaseId>/.
const ROOT = path.join(__dirname, '..');
const BACKEND = path.join(ROOT, 'backend');
const DATA = path.join(ROOT, 'data');

function loadWasmRelease() {
    const current = JSON.parse(fs.readFileSync(path.join(BACKEND, 'current.json'), 'utf8'));
    const releaseDir = path.join(BACKEND, 'wasm-runtime', current.releaseId);
    const manifest = JSON.parse(fs.readFileSync(path.join(releaseDir, 'release-manifest.json'), 'utf8'));

    if (manifest.releaseId !== current.releaseId) {
        throw new Error('backend/current.json en release-manifest.json komen niet overeen');
    }

    const datasetPath = path.join(DATA, 'current.json');
    if (!fs.existsSync(datasetPath)) {
        throw new Error('data/current.json ontbreekt; voer `npm run models` uit');
    }

    const dataset = JSON.parse(fs.readFileSync(datasetPath, 'utf8'));
    const dataDir = path.join(DATA, dataset.datasetReleaseId);
    if (!fs.existsSync(path.join(dataDir, 'manifest.json'))) {
        throw new Error(`data/${dataset.datasetReleaseId} is niet volledig; voer \`npm run models\` uit`);
    }

    //de gzip-versie die `npm run models` naast elk bestand zet; de app haalt die op en pakt hem zelf uit
    //(webservers comprimeren .bin en .data doorgaans niet), dus de download is zo groot als dit zegt
    const packedSize = (file) => (fs.existsSync(file + '.gz') ? fs.statSync(file + '.gz').size : null);

    //de bestanden van de compute engine (artifacts/), voor de download daarvan in de app
    const runtimeFiles = (manifest.artifacts || [])
        .filter((artifact) => artifact.path.startsWith('artifacts/'))
        .map((artifact) => ({ path: artifact.path.slice('artifacts/'.length), sizeBytes: artifact.sizeBytes, packedBytes: packedSize(path.join(releaseDir, artifact.path)) }));

    //de modeldata: {pad onder data/<dataset>: bytes van de gzip-versie}. Staat er een byte-shuffled
    //versie (<bestand>.shuf.gz, van de topografie), dan haalt de app die op: het pad komt in
    //dataShuffled en de grootte is die van de byte-shuffled versie
    const dataPacked = {};
    const dataShuffled = [];
    for (const entry of dataset.files || []) {
        const file = path.join(dataDir, entry.path);
        const shuffled = fs.existsSync(file + '.shuf.gz');
        const packed = shuffled ? fs.statSync(file + '.shuf.gz').size : packedSize(file);
        if (packed !== null) dataPacked[entry.path] = packed;
        if (shuffled) dataShuffled.push(entry.path);
    }

    return { releaseId: current.releaseId, datasetReleaseId: dataset.datasetReleaseId, releaseDir, dataDir, runtimeFiles, dataPacked, dataShuffled };
}

//Kopieert de release na de emit naar dist/ en schrijft wasm-release.json met de actieve release.
class StageWasmRuntimePlugin {
    constructor(release) {
        this.release = release;
    }

    apply(compiler) {
        compiler.hooks.afterEmit.tap('StageWasmRuntimePlugin', () => {
            const out = compiler.options.output.path;
            const destination = path.join(out, 'wasm-runtime', this.release.releaseId);
            fs.rmSync(destination, { recursive: true, force: true });
            fs.mkdirSync(path.dirname(destination), { recursive: true });
            fs.cpSync(this.release.releaseDir, destination, { recursive: true });
            fs.writeFileSync(path.join(out, 'wasm-release.json'), JSON.stringify({
                releaseId: this.release.releaseId,
                datasetReleaseId: this.release.datasetReleaseId,
            }, null, 2) + '\n');
        });
    }
}

module.exports = { loadWasmRelease, StageWasmRuntimePlugin };
