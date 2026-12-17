const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');

//De configs staan in webpack/, alles waar ze naar wijzen een map hoger. Elk pad hieronder gaat
//daarom via ROOT en niet via __dirname.
const ROOT = path.join(__dirname, '..');

const outputDir = process.env.BUILD_OUTPUT_DIR || 'dist';
const pkg = require('../package.json');

const buildCsp = require('./cfgpart.csp.js');

//De routes van de app, één index.html per stuk (zie hieronder). Moet gelijk lopen met de routes
//in src/app_hades/index.js; build.screen.sh maakt voor elke map met een index.html een symlink,
//zodat een directe link naar bijvoorbeeld /layers een echt bestand vindt.
const ROUTES = ['', 'layers', 'slices', 'models', 'about'];

//de fontawesome-bestanden komen al geminificeerd binnen en bevatten geen JSX, dus babel hoeft er
//niet overheen. Ze staan in src/ en worden daarom niet door de node_modules-uitsluiting gedekt.
const fontawesomeLibs = /[\\/]src[\\/]shared[\\/]libs[\\/]fontawesome[\\/]/;

//Een functie en geen los object: de CSP verschilt tussen dev en productie ('unsafe-eval' voor de
//eval-sourcemaps).
//
//basePath is het pad waaronder de app in de URL hangt, assetsBase het pad waaronder de wortel van
//dist/ bereikbaar is. In productie verschillen ze: de webserver serveert een map met symlinks
//waarin dist/ een eigen ingang is (zie build.screen.sh). De dev-server geeft beide gelijk mee,
//zie cfg.dev.js.
module.exports = function common({
    dev,
    basePath = '/hades',
    assetsBase = basePath + '/dist',
    wasmRuntimeBase = assetsBase + '/wasm-runtime',
    wasmDataBase = assetsBase + '/wasm-data',
    wasmReleaseId = 'unversioned',
    wasmDatasetReleaseId = 'unversioned',
    wasmRuntimeFiles = [],
    wasmDataPacked = {},
    wasmDataShuffled = [],
    //De instellingen van Plausible horen bij de installatie en komen uit site.env
    //(build.screen.sh). HADES_PLAUSIBLE_SCRIPT is de naam van het sitespecifieke script uit
    //Plausible (Site settings > Site installation). Zonder script geen bezoekersstatistiek en
    //geen plausible.io in de CSP.
    plausibleDomain = process.env.HADES_PLAUSIBLE_DOMAIN ?? '',
    plausibleScript = process.env.HADES_PLAUSIBLE_SCRIPT ?? '',
    //De oorsprong van de publieke site, voor de absolute URL's in de Open Graph-tags (og:url en
    //og:image in src/app_hades/index.html). Een linkpreview kan niets met een relatief pad.
    siteOrigin = process.env.HADES_SITE_ORIGIN ?? 'https://hades-underworld-explorer.org',
    //HADES_MONITORING=off zet foutrapportage (Bugsink), Plausible en de gebruikstelling uit in een
    //productiebuild. build.screen.sh zet dit altijd voor een testkopie (bestand .dev-instance).
    monitoring = process.env.HADES_MONITORING !== 'off',
    //De DSN van het Bugsink-project (Sentry-compatibel) waar fouten heen gaan, ook uit site.env.
    //Leeg = geen foutrapportage en geen Bugsink-host in de CSP.
    bugsinkDsn = process.env.HADES_BUGSINK_DSN ?? '',
}) {

    const publicPath = basePath + '/';

    //Plausible telt alleen in productie; de dev-server laadt het script niet. De bundel laadt het
    //script zelf (src/shared/monitoring/analytics.js) en niet index.html: na de opt-out op About gaat
    //er dan ook geen verzoek naar plausible.io.
    const plausible = (dev || !monitoring || !plausibleScript) ? '' : `https://plausible.io/js/${plausibleScript}`;
    const dsn = (dev || !monitoring) ? '' : bugsinkDsn;

    return {
        //Zonder dit is de context de map waar webpack wordt aangeroepen, en dan zoekt hij de entry
        //en de templates hieronder in webpack/ in plaats van in de projectmap.
        context: ROOT,

        entry: {
            index: './src/app_hades/index.js',
        },

        plugins: [
            //package.json is de enige bron van de versie; config.js leest deze defines uit.
            new webpack.DefinePlugin({
                __APP_VERSION__: JSON.stringify(pkg.version),
                __BASE_PATH__: JSON.stringify(basePath),
                __WASM_RUNTIME_BASE__: JSON.stringify(wasmRuntimeBase),
                __WASM_ARTIFACT_BASE__: JSON.stringify(wasmRuntimeBase + '/artifacts'),
                __WASM_DATA_BASE__: JSON.stringify(wasmDataBase),
                __WASM_MANIFEST_URL__: JSON.stringify(wasmDataBase + '/manifest.json'),
                __WASM_RELEASE_ID__: JSON.stringify(wasmReleaseId),
                __WASM_DATASET_RELEASE_ID__: JSON.stringify(wasmDatasetReleaseId),
                __WASM_RUNTIME_FILES__: JSON.stringify(wasmRuntimeFiles),
                __WASM_DATA_PACKED__: JSON.stringify(wasmDataPacked),
                __WASM_DATA_SHUFFLED__: JSON.stringify(wasmDataShuffled),
                __DEV_BUILD__: JSON.stringify(Boolean(dev)),
                __MONITORING__: JSON.stringify(Boolean(monitoring)),
                __BUGSINK_DSN__: JSON.stringify(dsn),
                __PLAUSIBLE_DOMAIN__: JSON.stringify(plausibleDomain),
                __PLAUSIBLE_SCRIPT__: JSON.stringify(plausible),
            }),

            //Eén bundel, maar per route een eigen index.html (dezelfde template): de symlinks
            //per route kunnen alleen naar echte bestanden wijzen, en de dev-server heeft zo
            //dezelfde padstructuur als de webserver.
            ...ROUTES.map((route) => new HtmlWebpackPlugin({
                filename: route ? `${route}/index.html` : 'index.html',
                template: './src/app_hades/index.html',
                chunks: ['index'],
                publicPath,
                inject: false,
                //De plugin zet het favicon in dist/ en de <link rel=icon> in headTags, met
                //publicPath ervoor.
                favicon: './src/app_hades/assets/favicon.png',
                //Is templateParameters een object, dan mergt HtmlWebpackPlugin het met zijn eigen
                //parameters, dus htmlWebpackPlugin.tags blijft in de template beschikbaar.
                templateParameters: {
                    csp: buildCsp({ dev, bugsinkDsn: dsn, plausible: Boolean(plausible) }),
                    siteOrigin,
                    ogUrl: siteOrigin + publicPath + route,
                },
            })),
        ],

        output: {
            filename: './[name]/[name].[contenthash].js',

            //Async chunks (de conversieworker en wat die zelf lazy laadt) krijgen een eigen map
            //met contenthash: de map omdat build.screen.sh per ingang van dist/ een symlink legt,
            //de hash zodat een oude worker nooit uit de browsercache blijft komen.
            chunkFilename: './chunks/[name].[contenthash].js',
            publicPath,
            path: path.join(ROOT, outputDir),
            clean: true,
        },

        module: {
            rules: [
                {
                    test: /\.m?js$/,
                    exclude: [/node_modules/, fontawesomeLibs],
                    use: {
                        loader: 'babel-loader',
                        options: {
                            presets: ['@babel/preset-env'],
                            plugins: [
                                ['@babel/plugin-transform-react-jsx', {
                                    pragma: 'm',
                                }],
                                ['jsx-control-statements'],
                            ],
                        },
                    },
                },
                {
                    test: /\.css$/,
                    use: [
                        'style-loader',
                        'css-loader',
                        {
                            loader: 'postcss-loader',
                            options: {
                                postcssOptions: {
                                    plugins: [
                                        //geneste CSS wordt hier platgeslagen, zodat de browser
                                        //geen native CSS nesting hoeft te kennen
                                        require('postcss-nesting'),
                                        require('autoprefixer'),
                                        require('cssnano')({
                                            preset: 'default',
                                        }),
                                    ],
                                },
                            },
                        },
                    ],
                },
                {
                    test: /\.(png|jpg|jpeg|gif|svg)$/,
                    type: 'asset/resource',
                    generator: {
                        filename: '[name][ext]',
                        outputPath: 'assets/images/',
                        publicPath: assetsBase + '/assets/images/',
                    },
                },
                {
                    test: /\.(eot|woff2?|ttf)(\?.*)?$/,
                    type: 'asset/resource',
                    generator: {
                        filename: '[name][ext]',
                        outputPath: 'assets/fonts/',
                        publicPath: assetsBase + '/assets/fonts/',
                    },
                },
                //de modelimport-specificatie (PDF) en het conversiescript, gebouwd door
                //docs/model_import/build.sh naar src/shared/assets/docs/; de Models-pagina
                //importeert de url's
                {
                    test: /\.(pdf|py)$/,
                    type: 'asset/resource',
                    generator: {
                        filename: '[name][ext]',
                        outputPath: 'assets/docs/',
                        publicPath: assetsBase + '/assets/docs/',
                    },
                },
            ],
        },
    };
};
