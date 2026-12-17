// De worker achter d3int_validator.js: laat de inspector over het bestand lopen en meldt voortgang,
// de descriptor of de fout (met code) terug.

import {inspectD3intFile} from './d3int_inspector.js';

const post = (message) => self.postMessage(message);

self.onmessage = async (event) => {
    const message = event.data || {};
    if (message.type !== 'inspect') {
        post({type: 'error', requestId: message.requestId, code: 'invalid-request', error: 'unknown validation request'});
        return;
    }

    try {
        const started = performance.now();
        const descriptor = await inspectD3intFile(message.file, {
            onProgress: (progress) => post({type: 'progress', requestId: message.requestId, ...progress}),
        });
        post({
            type: 'done',
            requestId: message.requestId,
            descriptor: {...descriptor, inspectionMs: Math.round(performance.now() - started)},
        });
    }
    catch (error) {
        post({
            type: 'error',
            requestId: message.requestId,
            code: error.code || 'validation-failed',
            error: error.message || String(error),
        });
    }
};
