// Structuurcontrole van een D3INT-bestand (ascii of binair), streaming zodat een bestand van honderden
// MB niet in één keer in het geheugen hoeft. Gedeeld door de validatieworker en de tests. Foutcodes
// (D3intValidationError.code) zijn vast; ERROR_CODES geeft er de uitleg voor de gebruiker bij.

export const D3INT_LIMITS = Object.freeze({
    maxModelValues: 721 * 361 * 350,
    //de compute engine accepteert hoogstens IDEPTH - 2 dieptes
    maxDepthValues: 398,
    maxFileBytes: 512 * 1024 * 1024,
    chunkBytes: 4 * 1024 * 1024,
});

const HEADER_VALUES = 12;
const BINARY_HEADER_BYTES = 48;

//per foutcode: wat er mis is en wat de gebruiker kan doen (importdialoog en de tabel in de specificatie)
export const ERROR_CODES = Object.freeze({
    'invalid-file': 'No readable file was received. Choose a D3INT file from your computer.',
    'empty-file': 'The file is empty. Export the model again.',
    'file-too-large': `The file is larger than ${D3INT_LIMITS.maxFileBytes / 1024 / 1024} MB. Use a coarser grid or fewer depths.`,
    'invalid-header': `The header does not contain ${HEADER_VALUES} values. Start the file with nx ny nz dx dy xmin ymin xaz yaz az igr isp.`,
    'truncated-header': 'The file ends before the header is complete. Check that the file was written in full.',
    'invalid-dimension': 'nx, ny and nz must be positive whole numbers. Check the first three header values.',
    'invalid-spacing': 'dx and dy must be greater than zero. Check the grid spacing in the header.',
    'invalid-grid-flag': 'igr must be 0 (cell boundaries) or 1 (grid nodes). Check the eleventh header value.',
    'invalid-sphere-flag': 'isp must be 0 or 1; use 1 for a model on the sphere. Check the last header value.',
    'non-finite-number': 'The file contains NaN or infinite values. Replace missing values by a number, for example 0.',
    'invalid-number': 'A value in the file is not a number. Only numbers, spaces, commas and line breaks are allowed.',
    'invalid-text': 'The file is not valid ASCII text and not a binary D3INT file. Export it again.',
    'too-many-cells': `The grid has more than ${D3INT_LIMITS.maxModelValues} values (721 x 361 x 350). Use a coarser grid or fewer depths.`,
    'too-many-depths': `The model has more than ${D3INT_LIMITS.maxDepthValues} depths. Reduce the number of depths.`,
    'invalid-depth-count': 'The number of depths does not match nz (and igr). Give nz depths for igr=1, nz+1 boundaries for igr=0.',
    'invalid-depth': 'A depth is negative. Depths are in km below the surface, 0 or more.',
    'unordered-depths': 'The depths must increase from top to bottom (equal depths only mark a discontinuity with igr=1).',
    'truncated-depths': 'The file ends before all depths are listed. Check that the file was written in full.',
    'invalid-record-marker': 'A binary record has an unexpected length. Write Fortran unformatted sequential records, little-endian, with 4-byte markers.',
    'invalid-record-trailer': 'A binary record does not end with the same length marker it starts with. Check the record markers.',
    'invalid-depth-record': 'The binary depth record has the wrong length. It must hold nz (igr=1) or nz+1 (igr=0) 4-byte floats.',
    'truncated-file': 'The file is shorter than its header promises. Check that all ny x nz rows were written.',
    'truncated-data': 'The file contains fewer values than nx x ny x nz. Check that all rows were written.',
    'extra-data': 'The file contains more data than nx x ny x nz values. Remove trailing data or correct the header.',
    'cancelled': 'The check was cancelled.',
    'validation-failed': 'The file could not be checked. Try again or export the model again.',
    'invalid-request': 'The validation worker received an unknown request. Reload the page and try again.',
});

export class D3intValidationError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'D3intValidationError';
        this.code = code;
    }
}

function invalid(code, message) {
    throw new D3intValidationError(code, message);
}

function finite(value, name) {
    if (!Number.isFinite(value)) invalid('non-finite-number', `${name} is not a finite number`);
    return value;
}

function positiveInteger(value, name) {
    finite(value, name);
    if (!Number.isInteger(value) || value <= 0) {
        invalid('invalid-dimension', `${name} must be a positive whole number`);
    }
    return value;
}

export function validateD3intHeader(values, depths, format = 'unknown') {
    if (!Array.isArray(values) || values.length !== HEADER_VALUES) {
        invalid('invalid-header', `the D3INT header must contain ${HEADER_VALUES} values`);
    }

    const [nx0, ny0, nz0, dx0, dy0, xcl0, ycl0, xazp0, yazp0, azp0, igr0, isp0] = values;
    const nx = positiveInteger(nx0, 'nx');
    const ny = positiveInteger(ny0, 'ny');
    const nz = positiveInteger(nz0, 'nz');
    const dx = finite(dx0, 'dx');
    const dy = finite(dy0, 'dy');
    const xcl = finite(xcl0, 'xcl');
    const ycl = finite(ycl0, 'ycl');
    const xazp = finite(xazp0, 'xazp');
    const yazp = finite(yazp0, 'yazp');
    const azp = finite(azp0, 'azp');
    const igr = finite(igr0, 'igr');
    const isp = finite(isp0, 'isp');

    if (dx <= 0 || dy <= 0) invalid('invalid-spacing', 'dx and dy must be greater than zero');
    if (!Number.isInteger(igr) || (igr !== 0 && igr !== 1)) {
        invalid('invalid-grid-flag', 'igr must be 0 or 1');
    }
    if (!Number.isInteger(isp) || (isp !== 0 && isp !== 1)) {
        invalid('invalid-sphere-flag', 'isp must be 0 or 1');
    }

    const cellCount = nx * ny * nz;
    if (!Number.isSafeInteger(cellCount) || cellCount > D3INT_LIMITS.maxModelValues) {
        invalid('too-many-cells', `the grid holds ${cellCount} values; D3INT supports at most ${D3INT_LIMITS.maxModelValues}`);
    }

    const depthCount = igr === 0 ? nz + 1 : nz;
    if (depthCount > D3INT_LIMITS.maxDepthValues) {
        invalid('too-many-depths', `the header asks for ${depthCount} depth values; D3INT supports at most ${D3INT_LIMITS.maxDepthValues}`);
    }
    if (!Array.isArray(depths) || depths.length !== depthCount) {
        invalid('invalid-depth-count', `expected ${depthCount} depth values, got ${depths && depths.length || 0}`);
    }

    const normalizedDepths = depths.map((value, index) => {
        finite(value, `depth ${index + 1}`);
        if (value < 0) invalid('invalid-depth', `depth ${index + 1} must not be negative`);
        if (index > 0) {
            const previous = depths[index - 1];
            if (igr === 0 && value <= previous) {
                invalid('unordered-depths', 'depths must strictly increase with igr=0');
            }
            if (igr === 1 && value < previous) {
                invalid('unordered-depths', 'depths must increase or stay equal with igr=1');
            }
        }
        return value;
    });

    return {
        format,
        nx,
        ny,
        nz,
        dx,
        dy,
        origin: {longitude: xcl, latitude: ycl},
        projection: {longitude: xazp, latitude: yazp, azimuth: azp},
        igr,
        isp,
        depths: normalizedDepths,
        depthRangeKm: {
            min: normalizedDepths[0],
            max: normalizedDepths[normalizedDepths.length - 1],
        },
        depthCount,
        cellCount,
        expectedRecordCount: ny * nz,
        d3intHeader: [values.join(' '), normalizedDepths.join(' ')],
    };
}

function checkFile(file) {
    if (!file || typeof file.size !== 'number' || typeof file.slice !== 'function') {
        invalid('invalid-file', 'no readable file received');
    }
    if (file.size <= 0) invalid('empty-file', 'the file is empty');
    if (file.size > D3INT_LIMITS.maxFileBytes) {
        invalid('file-too-large', `the file is larger than the limit of ${D3INT_LIMITS.maxFileBytes / 1024 / 1024} MB`);
    }
}

//grote bestanden in blokken lezen, zonder alles in het geheugen te laden
class ChunkReader {
    constructor(file, onProgress) {
        this.file = file;
        this.onProgress = onProgress;
        this.position = 0;
        this.chunkStart = -1;
        this.chunk = new Uint8Array(0);
        this.lastProgress = -1;
    }

    async load(position) {
        const start = Math.floor(position / D3INT_LIMITS.chunkBytes) * D3INT_LIMITS.chunkBytes;
        if (start === this.chunkStart) return;
        const end = Math.min(this.file.size, start + D3INT_LIMITS.chunkBytes);
        this.chunk = new Uint8Array(await this.file.slice(start, end).arrayBuffer());
        this.chunkStart = start;
    }

    progress(phase) {
        if (!this.onProgress) return;
        const percent = Math.floor(this.position / this.file.size * 100);
        if (percent === this.lastProgress && this.position !== this.file.size) return;
        this.lastProgress = percent;
        this.onProgress({phase, processedBytes: this.position, totalBytes: this.file.size});
    }

    async read(length, phase = 'data') {
        if (this.position + length > this.file.size) {
            invalid('truncated-file', `the file ends unexpectedly at byte ${this.position}`);
        }
        await this.load(this.position);
        const local = this.position - this.chunkStart;
        if (local + length <= this.chunk.length) {
            const result = this.chunk.subarray(local, local + length);
            this.position += length;
            this.progress(phase);
            return result;
        }

        const result = new Uint8Array(length);
        let written = 0;
        while (written < length) {
            await this.load(this.position);
            const offset = this.position - this.chunkStart;
            const count = Math.min(length - written, this.chunk.length - offset);
            result.set(this.chunk.subarray(offset, offset + count), written);
            written += count;
            this.position += count;
        }
        this.progress(phase);
        return result;
    }

    async int32(phase) {
        const bytes = await this.read(4, phase);
        return new DataView(bytes.buffer, bytes.byteOffset, 4).getInt32(0, true);
    }
}

function floats(bytes, count, label) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const result = new Array(count);
    for (let index = 0; index < count; index += 1) {
        result[index] = finite(view.getFloat32(index * 4, true), `${label} ${index + 1}`);
    }
    return result;
}


//statistiek van de waarden, meegenomen in dezelfde leesronde (votebereik, integer-controle)
function createStats() {
    return {min: Infinity, max: -Infinity, integer: true, nonZeroMin: Infinity, nonZeroMax: -Infinity};
}

function updateStats(stats, value) {
    if (value < stats.min) stats.min = value;
    if (value > stats.max) stats.max = value;
    if (!Number.isInteger(value)) stats.integer = false;
    if (value !== 0) {
        if (value < stats.nonZeroMin) stats.nonZeroMin = value;
        if (value > stats.nonZeroMax) stats.nonZeroMax = value;
    }
}

function finalizeStats(stats) {
    return {
        min: stats.min,
        max: stats.max,
        integer: stats.integer,
        nonZeroMin: Number.isFinite(stats.nonZeroMin) ? stats.nonZeroMin : null,
        nonZeroMax: Number.isFinite(stats.nonZeroMax) ? stats.nonZeroMax : null,
    };
}


//--- binair D3INT (Fortran unformatted sequential, little-endian)
async function inspectBinary(file, onProgress) {
    const reader = new ChunkReader(file, onProgress);
    const headerMarker = await reader.int32('header');
    if (headerMarker !== BINARY_HEADER_BYTES) {
        invalid('invalid-record-marker', `the binary header record has length ${headerMarker}; expected ${BINARY_HEADER_BYTES}`);
    }
    const bytes = await reader.read(BINARY_HEADER_BYTES, 'header');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const header = [
        view.getInt32(0, true), view.getInt32(4, true), view.getInt32(8, true),
        view.getFloat32(12, true), view.getFloat32(16, true),
        view.getFloat32(20, true), view.getFloat32(24, true),
        view.getFloat32(28, true), view.getFloat32(32, true), view.getFloat32(36, true),
        view.getInt32(40, true), view.getInt32(44, true),
    ];
    const headerTrailer = await reader.int32('header');
    if (headerTrailer !== headerMarker) invalid('invalid-record-trailer', 'the trailer of the binary header record does not match');

    //het aantal dieptes volgt uit nz en igr
    const nz = positiveInteger(header[2], 'nz');
    const igr = header[10];
    if (igr !== 0 && igr !== 1) invalid('invalid-grid-flag', 'igr must be 0 or 1');
    const depthCount = igr === 0 ? nz + 1 : nz;
    const depthBytes = depthCount * 4;
    const depthMarker = await reader.int32('header');
    if (depthMarker !== depthBytes) {
        invalid('invalid-depth-record', `the depth record has ${depthMarker} bytes; expected ${depthBytes}`);
    }
    const depths = floats(await reader.read(depthBytes, 'header'), depthCount, 'depth');
    const depthTrailer = await reader.int32('header');
    if (depthTrailer !== depthMarker) invalid('invalid-record-trailer', 'the trailer of the depth record does not match');

    const descriptor = validateD3intHeader(header, depths, 'binary');
    const rowBytes = descriptor.nx * 4;
    const expectedSize = 56 + 8 + depthBytes + descriptor.expectedRecordCount * (8 + rowBytes);
    if (file.size !== expectedSize) {
        const kind = file.size < expectedSize ? 'truncated-file' : 'extra-data';
        invalid(kind, `file size ${file.size} bytes; expected exactly ${expectedSize} bytes for this grid`);
    }

    const stats = createStats();
    for (let record = 0; record < descriptor.expectedRecordCount; record += 1) {
        const marker = await reader.int32('data');
        if (marker !== rowBytes) {
            invalid('invalid-record-marker', `data record ${record + 1} has ${marker} bytes; expected ${rowBytes}`);
        }
        const data = await reader.read(rowBytes, 'data');
        const dataView = new DataView(data.buffer, data.byteOffset, data.byteLength);
        for (let index = 0; index < descriptor.nx; index += 1) {
            const value = finite(dataView.getFloat32(index * 4, true), `model value in record ${record + 1}`);
            updateStats(stats, value);
        }
        const trailer = await reader.int32('data');
        if (trailer !== marker) invalid('invalid-record-trailer', `the trailer of data record ${record + 1} does not match`);
    }
    reader.progress('data');
    return {...descriptor, sizeBytes: file.size, expectedSizeBytes: expectedSize, dataStats: finalizeStats(stats)};
}


//--- ascii D3INT (vrije opmaak, Fortran list input: spaties, komma's, regeleinden; D-exponenten)
function parseAsciiNumber(token, position) {
    const normalized = token.replace(/[dD]/g, 'E');
    const value = Number(normalized);
    if (token === '' || !Number.isFinite(value)) {
        invalid('invalid-number', `value ${position} ('${token.slice(0, 32)}') is not a finite number`);
    }
    return value;
}


async function inspectAscii(file, onProgress) {
    const decoder = new TextDecoder('utf-8', {fatal: true});
    const header = [];
    const depths = [];
    const stats = createStats();
    let descriptor = null;
    let expectedTokens = Infinity;
    let tokenCount = 0;
    let carry = '';
    let offset = 0;
    let lastPercent = -1;

    function consume(token) {
        tokenCount += 1;
        if (tokenCount > expectedTokens) invalid('extra-data', `extra numeric data from value ${tokenCount} onwards`);
        const value = parseAsciiNumber(token, tokenCount);
        if (header.length < HEADER_VALUES) {
            header.push(value);
            if (header.length === HEADER_VALUES) {
                positiveInteger(header[2], 'nz');
                if (header[10] !== 0 && header[10] !== 1) invalid('invalid-grid-flag', 'igr must be 0 or 1');
            }
            return;
        }
        const depthCount = header[10] === 0 ? header[2] + 1 : header[2];
        if (depths.length < depthCount) {
            depths.push(value);
            if (depths.length === depthCount) {
                descriptor = validateD3intHeader(header, depths, 'ascii');
                expectedTokens = HEADER_VALUES + descriptor.depthCount + descriptor.cellCount;
            }
            return;
        }
        updateStats(stats, value);
    }

    try {
        while (offset < file.size) {
            const end = Math.min(file.size, offset + D3INT_LIMITS.chunkBytes);
            const bytes = new Uint8Array(await file.slice(offset, end).arrayBuffer());
            const text = carry + decoder.decode(bytes, {stream: end < file.size});
            const endsWithSpace = /[\s,]$/.test(text);
            const pieces = text.split(/[\s,]+/);
            carry = endsWithSpace ? '' : pieces.pop() || '';
            if (carry.length > 128) invalid('invalid-number', 'a numeric value is unreasonably long');
            for (const token of pieces) if (token) consume(token);
            offset = end;
            if (onProgress) {
                const percent = Math.floor(offset / file.size * 100);
                if (percent !== lastPercent) {
                    lastPercent = percent;
                    onProgress({phase: descriptor ? 'data' : 'header', processedBytes: offset, totalBytes: file.size});
                }
            }
        }
        const tail = carry + decoder.decode();
        if (tail.trim()) consume(tail.trim());
    }
    catch (error) {
        if (error instanceof D3intValidationError) throw error;
        invalid('invalid-text', 'the ASCII file contains invalid UTF-8 text');
    }

    if (header.length < HEADER_VALUES) invalid('truncated-header', `the header holds ${header.length} of ${HEADER_VALUES} values`);
    if (!descriptor) {
        const depthCount = header[10] === 0 ? header[2] + 1 : header[2];
        invalid('truncated-depths', `the file holds ${depths.length} of ${depthCount} depth values`);
    }
    if (tokenCount < expectedTokens) {
        invalid('truncated-data', `the file holds ${tokenCount - HEADER_VALUES - descriptor.depthCount} of ${descriptor.cellCount} model values`);
    }
    return {...descriptor, sizeBytes: file.size, expectedSizeBytes: null, dataStats: finalizeStats(stats)};
}


async function looksBinary(file) {
    const length = Math.min(file.size, 56);
    const bytes = new Uint8Array(await file.slice(0, length).arrayBuffer());
    if (bytes.length >= 4 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getInt32(0, true) === BINARY_HEADER_BYTES) {
        return true;
    }
    //stuurtekens wijzen op een beschadigd of onbekend binair bestand
    return bytes.some((byte) => byte === 0 || (byte < 9) || (byte > 13 && byte < 32));
}


export async function inspectD3intFile(file, options = {}) {
    checkFile(file);
    const binary = await looksBinary(file);
    return binary
        ? inspectBinary(file, options.onProgress)
        : inspectAscii(file, options.onProgress);
}
