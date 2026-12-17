const { merge } = require('webpack-merge');
const TerserPlugin = require('terser-webpack-plugin');
const common = require('./cfgpart.common.js');
const licence = require('./cfgpart.licence.js');
const { loadWasmRelease, StageWasmRuntimePlugin } = require('./cfgpart.wasm.js');

const wasm = loadWasmRelease();

//Het pad waaronder de app in de URL hangt. Is HADES_BASE_PATH leeg (de app op de wortel van een
//domein), dan wijst de webserver direct naar dist/ en valt het /dist-stuk uit assetsBase weg.
const basePath = process.env.HADES_BASE_PATH ?? '/hades';
const assetsBase = basePath ? basePath + '/dist' : '';
//De modeldata staat als symlink `data` naast de ingangen van dist/, dus onder de URL van de app.
const dataBase = process.env.HADES_DATA_BASE ?? `${basePath}/data`;

module.exports = merge(common({
    dev: false,
    basePath,
    assetsBase,
    wasmRuntimeBase: `${assetsBase}/wasm-runtime/${wasm.releaseId}`,
    wasmDataBase: `${dataBase}/${wasm.datasetReleaseId}`,
    wasmReleaseId: wasm.releaseId,
    wasmDatasetReleaseId: wasm.datasetReleaseId,
    wasmRuntimeFiles: wasm.runtimeFiles,
    wasmDataPacked: wasm.dataPacked,
    wasmDataShuffled: wasm.dataShuffled,
}), licence, {
    mode: 'production',

    //Geen sourcemaps: het genereren is de duurste stap van de build. Debuggen gebeurt op de
    //dev-server, zie cfg.dev.js. De stacktraces in de foutrapportage zijn daardoor geminified;
    //'hidden-source-map' lost dat op, mits de maps niet worden gepubliceerd.
    devtool: false,

    optimization: {
        moduleIds: 'deterministic',
        runtimeChunk: 'single',
        minimize: true,
        minimizer: [
            //extractComments uit: de volledige attributie komt uit cfgpart.licence.js.
            new TerserPlugin({
                extractComments: false,
            }),
        ],
    },

    //De bundel (Mithril, Leaflet, iconen) is groter dan webpacks richtlijn van 244 KiB; de
    //waarschuwing daarover staat uit.
    performance: { hints: false },

    plugins: [new StageWasmRuntimePlugin(wasm)],
});
