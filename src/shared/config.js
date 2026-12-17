import { DEPTH_RANGE } from './depth_range.js';


export const config = {

    //tijdens de build ingevuld uit package.json, zie de DefinePlugin in webpack/cfgpart.common.js
    version: __APP_VERSION__,

    //pad waaronder de app gepubliceerd staat; de routes hangen hieronder. Leeg als de app op de
    //root van een domein staat.
    basePath: __BASE_PATH__,

    //De attributielijst die de build naast de bundels zet, zie webpack/cfgpart.licence.js.
    licensesUrl: __BASE_PATH__ + "/THIRD-PARTY-LICENSES.txt",

    //De rekencode draait lokaal in een Web Worker; runtime en data staan op deze URL's.
    //Ingevuld door webpack uit backend/current.json en data/current.json, zie webpack/cfgpart.wasm.js.
    wasmBackend: {
        releaseId: __WASM_RELEASE_ID__,
        datasetReleaseId: __WASM_DATASET_RELEASE_ID__,
        workerUrl: __WASM_RUNTIME_BASE__ + "/tomo_browser_pipeline_worker.js",
        runtimeBase: __WASM_RUNTIME_BASE__,
        artifactBase: __WASM_ARTIFACT_BASE__,
        dataBase: __WASM_DATA_BASE__,
        //het modelmanifest van de dataset, gemaakt door `npm run models`
        manifestUrl: __WASM_MANIFEST_URL__,
        //[{path, sizeBytes, packedBytes}] onder artifactBase: de compute engine, als download in de browseropslag (data/model_cache.js)
        runtimeFiles: __WASM_RUNTIME_FILES__,
        //{pad onder dataBase: bytes van de gzip-versie ernaast}, voor de grootte van een download
        dataPacked: __WASM_DATA_PACKED__,
        //[pad onder dataBase]: daarvan staat er een herschikte gzip-versie (<pad>.shuf.gz, data/byte_shuffle.js)
        dataShuffled: __WASM_DATA_SHUFFLED__,
    },

    //Foutrapportage (Bugsink, Sentry-compatibel), bezoekersstatistiek (Plausible) en de gebruikstelling
    //(de telserver achter /api op dezelfde origin, niet in deze repo). Alleen in de productiebuild en
    //niet na de opt-out op About (monitoring/optout.js); ook uit met HADES_MONITORING=off (zie
    //webpack/cfgpart.common.js). De hosts staan ook in de CSP, zie webpack/cfgpart.csp.js.
    monitoring: {
        enabled: !__DEV_BUILD__ && __MONITORING__,
        //uit HADES_BUGSINK_DSN bij de build (site.env, zie build.screen.sh); leeg = geen foutrapportage
        dsn: __BUGSINK_DSN__,
    },
    analytics: {
        domain: __PLAUSIBLE_DOMAIN__,
        //het sitespecifieke script van Plausible; leeg in de dev-build
        script: __PLAUSIBLE_SCRIPT__,
        creationUrl: __BASE_PATH__ + "/api/telemetry/creation",
    },

    site: {
        title: "HADES",
        subtitle: "underworld-explorer.org",
        contact: [
            "Department of Earth Sciences",
            "Utrecht University",
            "Vening Meinesz Building A",
            "Princetonlaan 8A",
            "3584 CB Utrecht, Netherlands",
        ],
    },

    //Diepten voor de dieptebalk en de markers erop (km).
    depth: {
        ...DEPTH_RANGE,
        markers: [
            { km: 410, label: "upper mantle", dashed: true },
            { km: 660, label: "lower mantle", dashed: true },
            { km: 2891, label: "outer core" },
        ],
    },

}
