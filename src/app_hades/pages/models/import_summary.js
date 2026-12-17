// Zuiver rekenwerk voor de importdialoog en de kaarten van geïmporteerde modellen (geen Mithril, zodat
// node het kan testen): gradenopmaak, de typeregel op de kaart, de samenvatting van een gevalideerde
// descriptor, de votemap-tekst en -waarschuwing, en de uitleg bij een validatiefout.

import { general } from '../../../shared/helpers/general.js';
import { ERROR_CODES } from '../../../shared/tomo_backend/d3int_inspector.js';
import { deriveLayerFootprint, deriveVoteRendering } from '../../../shared/tomo_backend/imported_model_metadata.js';


export const TYPE_LABELS = { P: 'P-wave velocity', S: 'S-wave velocity', votemap: 'vote map' };

//hoogste votewaarde waarbij P/S-waarden op een votemap lijken (zie VOTE_MAX in imported_model_metadata.js)
const VOTE_MAX = 14;
const EPSILON = 1e-7;

//"1°", "0.5°", "0.25°": hoogstens vier decimalen, zonder nullen aan het eind
export function formatDegrees(value) {
    if (!Number.isFinite(value)) return '?';
    return `${trimZeros(value.toFixed(4))}°`;
}

function trimZeros(text) {
    return text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
}

//getallen in de samenvatting: hoogstens drie decimalen, gehele getallen zonder komma
export function formatNumber(value) {
    if (!Number.isFinite(value)) return '?';
    return trimZeros(value.toFixed(3));
}

//"0–2880 km"; met een negatieve ondergrens "−180° to 180°", anders staan er twee streepjes naast elkaar
function formatRange(min, max, unit = '') {
    const low = formatNumber(min).replace('-', '−');
    const high = formatNumber(max).replace('-', '−');
    return min < 0 ? `${low}${unit} to ${high}${unit}` : `${low}–${high}${unit}`;
}

//"P-wave velocity · 1° × 1° · 99 depths · 0–2880 km · separate layer file" voor de kaart
export function gridLine({ classification, grid, depthRangeKm, separateLayer }) {
    const parts = [TYPE_LABELS[classification] || classification];
    if (grid) {
        parts.push(`${formatDegrees(grid.dx)} × ${formatDegrees(grid.dy)}`);
        parts.push(`${grid.nz} ${grid.nz === 1 ? 'depth' : 'depths'}`);
    }
    if (depthRangeKm) parts.push(formatRange(depthRangeKm.min, depthRangeKm.max, ' km'));
    if (separateLayer) parts.push('separate layer file');
    return parts.join(' · ');
}

//het bereik van het raster in zijn eigen stelsel: igr=0 zijn celgrenzen (nx cellen), igr=1 knooppunten
export function gridExtent(descriptor) {
    const cells = descriptor.igr === 0 ? 0 : -1;
    const x1 = descriptor.origin.longitude;
    const y1 = descriptor.origin.latitude;
    return {
        x1, y1,
        x2: x1 + (descriptor.nx + cells) * descriptor.dx,
        y2: y1 + (descriptor.ny + cells) * descriptor.dy,
    };
}

//het stelsel is gewoon lon/lat als de projectie de standaardwaarden heeft (0, 0, 90)
export function isConventional(descriptor) {
    const projection = descriptor.projection || {};
    return Math.abs(projection.longitude) < EPSILON && Math.abs(projection.latitude) < EPSILON && Math.abs(projection.azimuth - 90) < EPSILON;
}

//de regels van de samenvatting na een groene validatie: [{label, value}]
export function summaryOf(descriptor) {
    const extent = gridExtent(descriptor);
    const conventional = isConventional(descriptor);
    const stats = descriptor.dataStats || {};
    let coverage;
    try {
        coverage = deriveLayerFootprint(descriptor).kind === 'global' ? 'global' : 'regional';
    }
    catch {
        coverage = 'regional';
    }

    return [
        { label: 'Grid', value: `${descriptor.nx} × ${descriptor.ny} × ${descriptor.nz} (${descriptor.format || 'D3INT'}, ${coverage})` },
        { label: 'Spacing', value: `${formatDegrees(descriptor.dx)} × ${formatDegrees(descriptor.dy)}` },
        { label: conventional ? 'Longitude' : 'Grid x (rotated frame)', value: formatRange(extent.x1, extent.x2, '°') },
        { label: conventional ? 'Latitude' : 'Grid y (rotated frame)', value: formatRange(extent.y1, extent.y2, '°') },
        { label: 'Depths', value: `${formatRange(descriptor.depthRangeKm.min, descriptor.depthRangeKm.max, ' km')} (${descriptor.depths.length})` },
        { label: 'Values', value: formatRange(stats.min, stats.max) },
        { label: 'File size', value: general.displayFileSize(descriptor.sizeBytes) },
    ];
}

//votemap: → { range, text } of { error } als deriveVoteRendering het bestand afkeurt
export function voteSummary(descriptor) {
    try {
        const rendering = deriveVoteRendering(descriptor);
        const { min, max } = rendering.range;
        return {
            range: rendering.range,
            text: `Votes found: ${min === max ? min : `${min}–${max}`} (whole numbers, 0 is background). Confirm that this is a vote map.`,
        };
    }
    catch (error) {
        return { error: `This file does not work as a vote map: ${error.message.replace(/^imported model metadata: /, '')}` };
    }
}

//P of S gekozen terwijl de waarden op votes lijken: alleen een waarschuwing, geen blokkade
export function looksLikeVotes(descriptor) {
    const stats = descriptor?.dataStats;
    return Boolean(stats && stats.integer && Number.isFinite(stats.max) && stats.min >= 0 && stats.max >= 1 && stats.max <= VOTE_MAX);
}

export const VOTE_WARNING = 'These values look like vote counts; did you mean vote map?';

//de uitleg bij een validatiefout: in gewone taal (ERROR_CODES) plus de technische melding
export function explainError(error) {
    const code = error?.code && ERROR_CODES[error.code] ? error.code : 'validation-failed';
    const technical = String(error?.message || '').replace(/^D3INT validation failed:?\s*/, '');
    return { code, plain: ERROR_CODES[code], technical: technical !== ERROR_CODES[code] ? technical : '' };
}
