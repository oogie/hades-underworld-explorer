// De worker achter unshuffleInWorker (model_cache.js): zet een herschikt bestand terug (byte_shuffle.js)
// buiten de pagina om, zodat die niet hapert. Krijgt { buffer } en geeft { buffer } terug (beide
// overgedragen, niet gekopieerd), of { error }.

import { unshuffle } from './byte_shuffle.js';

self.onmessage = (event) => {
    try {
        const plain = unshuffle(new Uint8Array(event.data.buffer));
        self.postMessage({ buffer: plain.buffer }, [plain.buffer]);
    }
    catch (error) {
        self.postMessage({ error: error?.message || String(error) });
    }
};
