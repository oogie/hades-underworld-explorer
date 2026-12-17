// Web Worker die PostScript omzet naar svg, pdf, png, jpeg, mp4 of json, buiten
// de main thread.
//
//   in   { type: 'convert', config: { postscript: ArrayBuffer | ArrayBuffer[],
//                                     format, options } }
//   uit  { type: 'progress', phase }
//        { type: 'log', line }
//        { type: 'error', error: { name, message } }
//        { type: 'done', result, output }        output = ArrayBuffer (overgedragen)
//
// Alleen deze worker rastert: png, jpeg en mp4 komen uit OffscreenCanvas en
// WebCodecs, en die bestaan alleen in een browser (zie engine/platform.js).

import '../helpers/polyfills.js';
import { renderPostscript, renderPostscriptVideo } from './engine/index.js';

const post = (msg, transfer) => self.postMessage(msg, transfer || []);

self.onmessage = async (event) => {
    const message = event.data || {};
    if (message.type !== 'convert') {
        post({type: 'error', error: {name: 'Error', message: `unknown message type '${message.type}'`}});
        return;
    }

    const config = message.config || {};
    const format = config.format || 'svg';
    const jobId = config.jobId;

    try {
        post({type: 'progress', phase: 'parse-postscript', jobId});

        const buffers = Array.isArray(config.postscript) ? config.postscript : [config.postscript];
        const frames = buffers.map((b) => new Uint8Array(b));
        const totalBytes = frames.reduce((n, f) => n + f.length, 0);

        post({type: 'progress', phase: `convert-postscript-to-${format}`, jobId});
        const t0 = performance.now();

        const result = format === 'mp4'
            ? await renderPostscriptVideo(frames, config.options || {}, {
                onProgress: (stage, done, total) =>
                    post({type: 'progress', phase: `${stage} ${done}/${total}`, jobId}),
            })
            : await renderPostscript(frames[0], {format, ...(config.options || {})});

        const {output, mediaType, info} = result;
        const ms = performance.now() - t0;

        // Een kopie van de bytes, want output.buffer kan groter zijn dan de view
        // erop en overdragen doe je alleen met een buffer die helemaal van jou is.
        const buffer = output.buffer.slice(output.byteOffset, output.byteOffset + output.byteLength);

        post({
            type: 'done',
            jobId,
            result: {
                inputBytes: totalBytes,
                outputBytes: output.length,
                mediaType,
                milliseconds: Math.round(ms),
                format,
                info,
            },
            output: buffer,
        }, [buffer]);
    }
    catch (err) {
        //naam en tekst apart: converter.js maakt er weer een Error met die naam van (AbortError, UnsupportedError)
        post({type: 'error', jobId, error: {name: err?.name || 'Error', message: err?.message || String(err)}});
    }
};
