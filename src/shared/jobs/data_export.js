// De waarden achter een plot als CSV. De worker geeft per frame de d3int-uitvoer die P tekent
// (wasm_backend.data): een layer als raster in het gekantelde stelsel van het venster (P-type 3, rij
// voor rij van boven naar beneden), een slice als driehoeken op afstand langs de doorsnede × modeldiepte
// (P-type 7, in blokken). Hier wordt dat één rij per punt met lon/lat erbij, in hetzelfde stelsel als P
// (geo/sphere.js), en een kop met de herkomst; de kopregels bevatten geen komma's, zodat Excel het
// bestand in één keer goed inleest. Zuivere functies: geen opslag, geen worker.

import { frameFromAzimuth, fromRotated, alongEquator, normalizeAngle } from '../geo/sphere.js';


const KM_PER_DEGREE = 2 * Math.PI * 6371 / 360;

//"3 nx ny 1 x1 dx x2 y1 dy y2" + nx*ny waarden, of blokken "7 n" + n drietallen (x, diepte, waarde)
export function parseD3intOutput(text) {
    const numbers = String(text).split(/\s+/).filter(Boolean).map(Number);
    if (!numbers.length || Number.isNaN(numbers[0])) throw new Error('The data file is empty');

    if (numbers[0] === 3) {
        const [, nx, ny, , x1, dx, x2, y1, dy, y2] = numbers;
        const values = numbers.slice(10, 10 + nx * ny);
        if (values.length !== nx * ny || values.some(Number.isNaN)) throw new Error('The data grid is incomplete');
        return { type: 3, nx, ny, x1, dx, x2, y1, dy, y2, values };
    }

    if (numbers[0] === 7) {
        //de driehoeken delen hun hoekpunten: elk punt één keer, op afstand en dan diepte
        const points = new Map();
        let at = 0;
        while (at < numbers.length) {
            const [type, count] = [numbers[at], numbers[at + 1]];
            if (type !== 7 || !(count > 0)) throw new Error('The data blocks are malformed');
            for (let k = at + 2; k < at + 2 + count * 3; k += 3) {
                const [x, z, v] = [numbers[k], numbers[k + 1], numbers[k + 2]];
                if ([x, z, v].some((n) => n === undefined || Number.isNaN(n))) throw new Error('The data blocks are incomplete');
                points.set(`${x}|${z}`, { x, z, v });
            }
            at += 2 + count * 3;
        }
        return { type: 7, points: [...points.values()].sort((p, q) => p.x - q.x || p.z - q.z) };
    }

    throw new Error(`Unknown data type ${numbers[0]}`);
}

//kolomkop en omschrijving van de waarde
export function valueColumn(product) {
    if (product?.type === 'temperature') return { column: 'temperature_K', description: 'temperature (K)' };
    if (product?.type === 'votemap') return { column: 'votes', description: 'vote count' };
    const wave = product?.wave ? `${product.wave}-wave ` : '';
    return { column: 'dvv_percent', description: `${wave}velocity anomaly dv/v (%)` };
}

const deg = (v, d = 2) => Number(v).toFixed(d);
const coord = (v) => Number(v).toFixed(4);
const lonOf = (lng) => coord(normalizeAngle(lng));

//meta: { version, created (Date), model (id of label) }
function headLines(job, meta) {
    const { description } = valueColumn(job.product);
    return [
        `# HADES ${meta.version || ''} data export ${(meta.created || new Date()).toISOString()}`,
        `# kind: ${job.mode}`,
        `# model: ${String(meta.model || job.resolvedModelId || job.modelId || '').replace(/,/g, ';')}`,   //een modelnaam met komma's erin
        `# value: ${description}`,
    ];
}

//layer: lon,lat,x_deg,y_deg,<waarde>; x en y zijn de coördinaten in het gekantelde stelsel van het venster
export function layerCsv(grid, job, meta = {}) {
    if (grid.type !== 3) throw new Error('A layer export expects a grid');
    const { layer, product } = job;
    const { column } = valueColumn(product);
    const frame = frameFromAzimuth(layer.xazp, layer.yazp, layer.azp);
    const lines = [
        ...headLines(job, meta),
        `# depth: ${deg(layer.depth, 0)} km`,
        `# window: centre ${deg(layer.xazp)} E ${deg(layer.yazp)} N; rotation ${deg(normalizeAngle(90 - layer.azp))} deg; ` +
            `x ${deg(layer.x1)} to ${deg(layer.x2)} and y ${deg(layer.y1)} to ${deg(layer.y2)} deg in the rotated frame; step ${grid.dx} deg`,
        '# values are interpolated from the model by HADES on this grid; rows run from the top row (largest y) downwards',
        `lon,lat,x_deg,y_deg,${column}`,
    ];
    for (let j = 0; j < grid.ny; j++) {
        const y = grid.y2 - j * grid.dy;
        for (let i = 0; i < grid.nx; i++) {
            const x = grid.x1 + i * grid.dx;
            const { lng, lat } = fromRotated(frame, x, y);
            lines.push(`${lonOf(lng)},${coord(lat)},${deg(x, 4)},${deg(y, 4)},${grid.values[j * grid.nx + i]}`);
        }
    }
    return `${lines.join('\n')}\n`;
}

//slice: distance_deg,distance_km,lon,lat,depth_km,<waarde>; de afstand loopt vanaf het beginpunt langs de grootcirkel
export function sliceCsv(section, job, meta = {}) {
    if (section.type !== 7) throw new Error('A slice export expects a section');
    const { slice, product } = job;
    const { column } = valueColumn(product);
    const frame = frameFromAzimuth(slice.x1, slice.y1, slice.azimuth);
    const lines = [
        ...headLines(job, meta),
        `# profile: from ${deg(slice.x1)} E ${deg(slice.y1)} N; azimuth ${deg(slice.azimuth)} deg; length ${deg(slice.distance)} deg; ` +
            `depths ${deg(slice.zMin, 0)} to ${deg(slice.zMax, 0)} km`,
        `# values are interpolated from the model by HADES every ${job.interpolation?.sectionStep ?? '?'} deg along the profile at the depths of the model layers`,
        `distance_deg,distance_km,lon,lat,depth_km,${column}`,
    ];
    for (const { x, z, v } of section.points) {
        const { lng, lat } = alongEquator(frame, x);
        lines.push(`${deg(x, 4)},${deg(x * KM_PER_DEGREE, 1)},${lonOf(lng)},${coord(lat)},${z},${v}`);
    }
    return `${lines.join('\n')}\n`;
}

//bytes van de worker + de uitgewerkte job → CSV-tekst
export function csvOf(bytes, job, meta = {}) {
    const parsed = parseD3intOutput(new TextDecoder().decode(bytes));
    return job.mode === 'layer' ? layerCsv(parsed, job, meta) : sliceCsv(parsed, job, meta);
}
