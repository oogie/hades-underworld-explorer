// Kleine D3INT-bestanden in geheugen (ascii en binair) voor de tests van de inspector, de opslag en
// de catalogus van geïmporteerde modellen.
import assert from 'node:assert/strict';

export const HEADER = [2, 2, 2, 1, 1, -1, -1, 0, 0, 90, 1, 1];
export const DEPTHS = [10, 20];
export const VALUES = [1, 2, 3, 4, 5, 6, 7, 8];

export function namedBlob(parts, name = 'fixture.d3int') {
    const blob = new Blob(parts);
    Object.defineProperty(blob, 'name', { value: name });
    return blob;
}

export function asciiFixture({ headerValues = HEADER, depthValues = DEPTHS, dataValues = VALUES, suffix = '', name = 'fixture.asc' } = {}) {
    return namedBlob([
        `${headerValues.join(' ')}\n`,
        `${depthValues.join(' ')}\n`,
        `${dataValues.join(' ')}${suffix}`,
    ], name);
}

//Fortran unformatted sequential, little-endian: elk record tussen twee int32-lengtes
export function binaryFixture({ headerValues = HEADER, depthValues = DEPTHS, dataValues = VALUES, name = 'fixture.bin' } = {}) {
    const [nx, ny, nz] = headerValues;
    const depthBytes = depthValues.length * 4;
    const rowBytes = nx * 4;
    const size = 56 + 8 + depthBytes + ny * nz * (8 + rowBytes);
    const bytes = new Uint8Array(size);
    const view = new DataView(bytes.buffer);
    let offset = 0;

    const int32 = (value) => { view.setInt32(offset, value, true); offset += 4; };
    const float32 = (value) => { view.setFloat32(offset, value, true); offset += 4; };
    const record = (length, write) => { int32(length); write(); int32(length); };

    record(48, () => {
        headerValues.slice(0, 3).forEach(int32);
        headerValues.slice(3, 10).forEach(float32);
        headerValues.slice(10).forEach(int32);
    });
    record(depthBytes, () => depthValues.forEach(float32));

    let valueIndex = 0;
    for (let recordIndex = 0; recordIndex < ny * nz; recordIndex += 1) {
        record(rowBytes, () => { for (let x = 0; x < nx; x += 1) float32(dataValues[valueIndex++]); });
    }
    assert.equal(offset, size);

    return namedBlob([bytes], name);
}

//een ascii-bestand met een willekeurig raster, waarden 0..max (gehele getallen); voor regionale/globale headers
export function gridFixture(headerValues, depthValues, { max = 7, name = 'grid.asc' } = {}) {
    const [nx, ny, nz] = headerValues;
    const count = nx * ny * nz;
    const values = Array.from({ length: count }, (_, i) => i % (max + 1));
    return asciiFixture({ headerValues, depthValues, dataValues: values, name });
}
