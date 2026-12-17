// Validatie van een D3INT-bestand in een eigen worker (d3int_validation.worker.js), zodat de pagina
// vrij blijft; één worker per controle, dan is afbreken direct. → { requestId, promise, cancel() };
// de promise geeft de descriptor van de inspector, of een Error met `code` (zie ERROR_CODES).

let nextRequestId = 0;


export function validateD3intFile(file, {onProgress} = {}) {
    const requestId = ++nextRequestId;
    const worker = new Worker(new URL('./d3int_validation.worker.js', import.meta.url));
    let settled = false;
    let rejectPromise;

    const promise = new Promise((resolve, reject) => {
        rejectPromise = reject;

        worker.onmessage = (event) => {
            const message = event.data || {};
            if (message.requestId !== requestId) return;
            if (message.type === 'progress') {
                if (onProgress) onProgress(message);
                return;
            }
            settled = true;
            worker.terminate();
            if (message.type === 'done') resolve(message.descriptor);
            else {
                const error = new Error(message.error || 'D3INT validation failed');
                error.code = message.code || 'validation-failed';
                reject(error);
            }
        };

        worker.onerror = (event) => {
            if (settled) return;
            settled = true;
            worker.terminate();
            const error = new Error(event.message || 'the D3INT validation worker crashed');
            error.code = 'validation-failed';
            reject(error);
        };

        worker.postMessage({type: 'inspect', requestId, file});
    });

    return {
        requestId,
        promise,
        cancel() {
            if (settled) return;
            settled = true;
            worker.terminate();
            const error = new Error('D3INT validation cancelled');
            error.code = 'cancelled';
            rejectPromise(error);
        },
    };
}
