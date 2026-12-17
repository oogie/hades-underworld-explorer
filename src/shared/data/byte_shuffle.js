// Float32-data herschikken zodat gzip er meer mee kan, zonder verlies. Van elke float komt byte 0 bij
// alle andere bytes 0 te staan, dan alle bytes 1, enzovoort (vier rijen achter elkaar), en binnen een
// rij staat het verschil met de vorige byte (mod 256). De hoge bytes van buurwaarden lijken op elkaar,
// dus die rijen worden lange reeksen bijna-nullen. Op de topografie (topo4c.bin, 58 MB) gaat
// gzip -9 daarmee van 49 MB naar 34 MB. De modelbestanden worden er groter van en blijven dus
// ongemoeid.
//
// `shuffle` draait bij `npm run models` (scripts/models-build.mjs), `unshuffle` in de browser na het
// uitpakken (unshuffle.worker.js, aangeroepen vanuit model_cache.js). Zuiver rekenwerk.

export const STRIDE = 4;   //bytes per float32

function checked(bytes) {
    if (!(bytes instanceof Uint8Array)) throw new TypeError('byte shuffle expects a Uint8Array');
    if (bytes.length % STRIDE !== 0) throw new RangeError(`length ${bytes.length} is not a multiple of ${STRIDE}`);
    return bytes.length / STRIDE;
}

//→ nieuwe Uint8Array van dezelfde lengte: de vier rijen, elk als verschillen
export function shuffle(plain) {
    const n = checked(plain);
    const packed = new Uint8Array(plain.length);

    for (let k = 0; k < STRIDE; k++) {
        let previous = 0;
        for (let i = 0, from = k, to = k * n; i < n; i++, from += STRIDE, to++) {
            const byte = plain[from];
            packed[to] = (byte - previous) & 255;
            previous = byte;
        }
    }

    return packed;
}

//het omgekeerde: per rij optellen en om-en-om terugzetten; → nieuwe Uint8Array
export function unshuffle(packed) {
    const n = checked(packed);
    const plain = new Uint8Array(packed.length);

    for (let k = 0; k < STRIDE; k++) {
        let byte = 0;
        for (let i = 0, from = k * n, to = k; i < n; i++, from++, to += STRIDE) {
            byte = (byte + packed[from]) & 255;
            plain[to] = byte;
        }
    }

    return plain;
}
