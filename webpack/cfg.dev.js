const path = require('path');
const { merge } = require('webpack-merge');
//cfgpart.licence.js ontbreekt hier: de attributielijst hoort bij de productiebuild, en zonder
//scheelt het een scan over node_modules bij elke rebuild.
const common = require('./cfgpart.common.js');
const { loadWasmRelease } = require('./cfgpart.wasm.js');

const ROOT = path.join(__dirname, '..');

//Twee varianten, `--env root` kiest de tweede (zie de start-scripts in package.json):
//
//  standaard  onder /hades, net als op de webserver, dus routeringsfouten die aan dat basispad
//             hangen zie je hier ook
//  root       op de wortel van de dev-server
//
//assetsBase is in beide gelijk aan basePath, en niet basePath + '/dist' zoals in productie: dat
///dist/-stuk bestaat daar door de symlinks die build.screen.sh aanlegt. De dev-server levert de
//wortel van de build op zijn publicPath uit, dus daar zouden die URL's 404 geven.
module.exports = (env = {}) => {

    const basePath = env.root ? '' : '/hades';
    const wasm = loadWasmRelease();

    return merge(common({
        dev: true,
        basePath,
        assetsBase: basePath,
        wasmRuntimeBase: `${basePath}/wasm-runtime/${wasm.releaseId}`,
        wasmDataBase: `${basePath}/wasm-data/${wasm.datasetReleaseId}`,
        wasmReleaseId: wasm.releaseId,
        wasmDatasetReleaseId: wasm.datasetReleaseId,
        wasmRuntimeFiles: wasm.runtimeFiles,
        wasmDataPacked: wasm.dataPacked,
        wasmDataShuffled: wasm.dataShuffled,
    }), {

        mode: 'development',

        devtool: 'eval-cheap-module-source-map',

        //Zonder cache op schijf compileert elke `npm start` alles opnieuw. Een eigen naam per
        //modus, want __BASE_PATH__ zit in de gebouwde modules en de cachesleutel kent die niet.
        cache: {
            type: 'filesystem',
            name: basePath ? 'dev-hades' : 'dev-root',
            buildDependencies: { config: [__filename] },
        },

        optimization: {
            minimize: false,
            removeAvailableModules: false,
            removeEmptyChunks: false,
            splitChunks: false,
        },

        //Een eigen uitvoerpad, zodat clean:true nooit de dist/ van de webserver raakt.
        output: { path: path.join(ROOT, 'dist_dev') },

        devServer: {
            //De compute engine en de dataset rechtstreeks uit backend/ en data/.
            static: [
                {
                    directory: wasm.releaseDir,
                    publicPath: `${basePath}/wasm-runtime/${wasm.releaseId}`,
                    serveIndex: false,
                    watch: false,
                },
                {
                    directory: wasm.dataDir,
                    publicPath: `${basePath}/wasm-data/${wasm.datasetReleaseId}`,
                    serveIndex: false,
                    watch: false,
                },
            ],
            devMiddleware: {
                //Niet naar schijf: dist/ is de map van de productiebuild (build.screen.sh). De
                //dev-build blijft in het geheugen.
                writeToDisk: false,

                //Moet gelijk zijn aan output.publicPath in cfgpart.common.js, anders vraagt de
                //HTML een pad op dat de dev-server niet kent.
                publicPath: basePath + '/',
            },

            //Directe links naar routes (/hades/layers) krijgen de index.html; Mithril routeert
            //daarna zelf. Op de webserver doen de symlinks per route dit.
            historyApiFallback: {
                rewrites: [{ from: /./, to: basePath + '/index.html' }],
            },

            //Zodat / op de app uitkomt in plaats van op een 404.
            setupMiddlewares: (middlewares) => {
                if (basePath) {
                    middlewares.unshift({
                        name: 'hades-root-redirect',
                        middleware: (req, res, next) => {
                            if (req.url !== '/') return next();
                            res.writeHead(302, { Location: basePath + '/' });
                            res.end();
                        },
                    });
                }
                return middlewares;
            },

            //Hier en niet als --open in package.json: die vlag kent dit pad niet en opent /.
            open: [basePath + '/'],

            client: {
                overlay: {
                    errors: true,
                    warnings: false,
                },
                reconnect: 3,
                progress: false,
            },
            compress: false,
            hot: false,
            liveReload: false,
            server: 'https',
            //Alleen op localhost; vanaf een andere machine via een tunnel (ssh -L 6927:127.0.0.1:6927).
            //allowedHosts 'auto' houdt de controle tegen DNS-rebinding aan. Geen CORS-header: de app
            //laadt alles van dezelfde origin.
            host: '127.0.0.1',
            port: '6927',
            allowedHosts: 'auto',
        },

        watchOptions: {
            ignored: /node_modules|dist|data|models|backend|hades_backend_release|\.git|\.cache/,
            aggregateTimeout: 1000,
            poll: false,
        },
    });
};
