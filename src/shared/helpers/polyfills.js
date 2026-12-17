//Vult aan wat oudere browsers (vóór Chrome 98, Safari 15.4, Firefox 94) missen en waar de app op
//leunt. Als eerste importeren in elke ingang (app en workers); doet niets als de browser het al kent.

//Array.prototype.at, %TypedArray%.prototype.at, String.prototype.at (negatieve index telt van achteren)
function at(index) {
    const length = this.length;
    let i = Math.trunc(Number(index)) || 0;
    if (i < 0) i += length;
    return i < 0 || i >= length ? undefined : this[i];
}

function defineAt(proto) {
    if (proto && typeof proto.at !== 'function') {
        Object.defineProperty(proto, 'at', { value: at, writable: true, configurable: true, enumerable: false });
    }
}

defineAt(Array.prototype);
defineAt(String.prototype);
defineAt(Object.getPrototypeOf(Uint8Array.prototype));   //%TypedArray%.prototype, gedeeld door alle typed arrays

//structuredClone: diepe kopie van gewone data (objecten, arrays, Date, RegExp, Map, Set, ArrayBuffer,
//typed arrays, Error, Blob). Kringverwijzingen blijven kringen; functies en symbolen geven, net als
//in de browser, een DataCloneError.
function cloneError(value) {
    const error = new Error(`${typeof value} could not be cloned`);
    error.name = 'DataCloneError';
    return error;
}

function clone(value, seen) {
    if (value === null || typeof value !== 'object') {
        if (typeof value === 'function' || typeof value === 'symbol') throw cloneError(value);
        return value;
    }
    if (seen.has(value)) return seen.get(value);

    let out;
    if (value instanceof Date) out = new Date(value.getTime());
    else if (value instanceof RegExp) out = new RegExp(value.source, value.flags);
    else if (typeof Blob !== 'undefined' && value instanceof Blob) out = value.slice(0, value.size, value.type);
    else if (value instanceof ArrayBuffer) out = value.slice(0);
    else if (ArrayBuffer.isView(value)) {
        const buffer = clone(value.buffer, seen);
        out = value instanceof DataView
            ? new DataView(buffer, value.byteOffset, value.byteLength)
            : new value.constructor(buffer, value.byteOffset, value.length);
    }
    else if (value instanceof Map) {
        out = new Map();
        seen.set(value, out);
        value.forEach((v, k) => out.set(clone(k, seen), clone(v, seen)));
        return out;
    }
    else if (value instanceof Set) {
        out = new Set();
        seen.set(value, out);
        value.forEach((v) => out.add(clone(v, seen)));
        return out;
    }
    else if (value instanceof Error) {
        out = new Error(value.message);
        out.name = value.name;
        if (value.stack) out.stack = value.stack;
    }
    else if (Array.isArray(value)) {
        out = new Array(value.length);
        seen.set(value, out);
        for (let i = 0; i < value.length; i++) if (i in value) out[i] = clone(value[i], seen);
        return out;
    }
    else {
        out = {};
        seen.set(value, out);
        for (const key of Object.keys(value)) out[key] = clone(value[key], seen);
        return out;
    }
    seen.set(value, out);
    return out;
}

if (typeof globalThis.structuredClone !== 'function') {
    globalThis.structuredClone = function structuredClone(value) {
        return clone(value, new Map());
    };
}
