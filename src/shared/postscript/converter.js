// Client van convert.worker.js: één worker die opdrachten één voor één afwerkt.
//
// Niet parallel: een conversie is CPU-werk in één thread. Twee tegelijk zijn niet
// sneller, en bij mp4 staan er dan twee canvassen tegelijk in het geheugen.

const MEDIA_TYPES = {
    svg: "image/svg+xml",
    pdf: "application/pdf",
    png: "image/png",
    jpeg: "image/jpeg",
    mp4: "video/mp4",
    json: "application/json",
};

const EXTENSIONS = {
    svg: ".svg",
    pdf: ".pdf",
    png: ".png",
    jpeg: ".jpg",
    mp4: ".mp4",
    json: ".json",
};


export function createConverter() {
    let worker = null;
    let volgnummer = 0;
    let wachtrij = Promise.resolve();

    function ensureWorker() {
        if (worker) return worker;
        worker = new Worker(new URL("./convert.worker.js", import.meta.url));
        return worker;
    }

    // Eén opdracht. Levert {result, output} op, of gooit met de melding uit de
    // worker. onProgress krijgt de fase-tekst zoals de worker hem stuurt.
    function run(job) {
        const id = ++volgnummer;
        const w = ensureWorker();

        return new Promise((resolve, reject) => {
            function onMessage(event) {
                const msg = event.data || {};
                if (msg.jobId !== undefined && msg.jobId !== id) return;

                if (msg.type === "progress") {
                    if (job.onProgress) job.onProgress(msg.phase);
                    return;
                }
                if (msg.type === "log") return;

                if (msg.type === "error") {
                    cleanup();
                    reject(workerError(msg.error));
                    return;
                }
                if (msg.type === "done") {
                    cleanup();
                    resolve({result: msg.result, output: new Uint8Array(msg.output)});
                }
            }

            function onError(err) {
                cleanup();
                // Een worker die zelf omvalt laat zich niet hergebruiken.
                terminate();
                reject(new Error(err.message || "the conversion worker crashed"));
            }

            function cleanup() {
                w.removeEventListener("message", onMessage);
                w.removeEventListener("error", onError);
            }

            w.addEventListener("message", onMessage);
            w.addEventListener("error", onError);

            // De buffers worden overgedragen, niet gekopieerd: bij een dieptereeks
            // scheelt dat tientallen megabytes. De aanroeper is ze daarna kwijt,
            // en daarom geeft convert() ze eerst door aan slice().
            w.postMessage({
                type: "convert",
                config: {
                    jobId: id,
                    postscript: job.postscript,
                    format: job.format,
                    options: job.options || {},
                },
            }, Array.isArray(job.postscript) ? job.postscript : [job.postscript]);
        });
    }

    function terminate() {
        if (worker) worker.terminate();
        worker = null;
    }

    return {
        // Opdrachten worden achter elkaar afgewerkt, ook als de aanroeper ze
        // allemaal tegelijk indient.
        convert(job) {
            const resultaat = wachtrij.then(() => run(job));
            // De rij mag niet breken op een mislukte opdracht.
            wachtrij = resultaat.catch(() => {});
            return resultaat;
        },
        terminate,
    };
}


// De worker stuurt {name, message}; hier weer een Error met die naam, zodat de aanroeper op
// error.name kan toetsen en friendly_error.js hem herkent.
function workerError(error) {
    const e = new Error(typeof error === "string" ? error : error?.message || "conversion failed");
    if (error?.name && error.name !== "Error") e.name = error.name;
    return e;
}


export function mediaTypeFor(format) {
    return MEDIA_TYPES[format] || "application/octet-stream";
}

export function extensionFor(format) {
    return EXTENSIONS[format] || "";
}
