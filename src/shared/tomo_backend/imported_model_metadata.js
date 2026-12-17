// Metadata van een geïmporteerd model voor de worker: de vertrouwde D3INT-headertekst, het f.<id>-
// bestand (metadataText), virtuele paden, dieptebereik, votebins en de layer-footprint (layerBounds)
// uit het raster. De worker eist de termen session-model-<n>, session-upload en unproven; in de UI
// heet dit "imported model".

import { frameFromAzimuth, fromRotated, nearestLng, toRotated } from '../geo/sphere.js';


const SESSION_ID = /^session-model-[1-9][0-9]*$/;
const SESSION_ROOT = '/models/session';
const MAP_PATH = '$P/data/world1c_gmt';
const EVENTS_PATH = '$P/data/events_AK135_geocentric_2000';
const EDGE_SAMPLES = 64;
const EPSILON = 1e-7;
const VOTE_MAX = 14;


function fail(message) {
    throw new Error(`imported model metadata: ${message}`);
}

function finite(value, label) {
    if (!Number.isFinite(value))
        fail(`${label} is not a finite number`);

    return value;
}

function numeric(value, label) {
    finite(value, label);

    return Object.is(value, -0) ? '0' : String(value);
}

function classificationCapabilities(classification) {
    if (classification === 'P' || classification === 'S') {
        return {
            products: ['data'],
            waves: [classification],
        };
    }

    if (classification === 'votemap') {
        return {
            products: ['votemap'],
            waves: [],
        };
    }

    fail('the model type must be P, S or votemap');
}

//neutrale bins voor een geïmporteerde votemap, uit de statistiek van de inspector
export function deriveVoteRendering(descriptor) {
    const stats = descriptor && descriptor.dataStats;

    if (!stats || !Number.isFinite(stats.min) || !Number.isFinite(stats.max)) {
        fail('statistics of the vote values are missing');
    }
    if (!stats.integer)
        fail('a vote map may only contain whole-number categories');
    if (stats.min < 0)
        fail('a vote map may not contain negative categories');
    if (stats.max > VOTE_MAX)
        fail(`a vote map supports at most category ${VOTE_MAX}`);

    const min = stats.nonZeroMin;
    const max = stats.nonZeroMax;

    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max > VOTE_MAX) {
        fail('the vote map has no non-zero categories within 1-14');
    }

    const paletteSize = max <= 7 ? 7 : 14;
    return {
        range: { min, max },
        palette: {
            id: `colour${paletteSize}_rainbow`,
            asset: `Tomo_plot/Models_Web/VoteMaps/colour${paletteSize}_rainbow.cpt`,
            legacyAsset: 'Tomo_plot/Models_Web/VoteMaps/P_votes_14_rainbow',
        },
        bins: Array.from({ length: max - min + 1 }, (_, index) => {
            const value = min + index;
            return { value, label: `vote ${value}` };
        }),
    };
}


//de D3INT-headertekst opnieuw opbouwen uit gevalideerde waarden (nooit uit het bestand zelf)
function descriptorHeader(descriptor) {
    if (!descriptor || typeof descriptor !== 'object')
        fail('a validated D3INT descriptor is missing');

    const dimensions = ['nx', 'ny', 'nz'].map((key) => {
        const value = finite(descriptor[key], key);
        if (!Number.isInteger(value) || value <= 0) fail(`${key} must be a positive whole number`);
        return value;
    });

    const values = [
        ...dimensions,
        finite(descriptor.dx, 'dx'),
        finite(descriptor.dy, 'dy'),
        finite(descriptor.origin && descriptor.origin.longitude, 'xcl'),
        finite(descriptor.origin && descriptor.origin.latitude, 'ycl'),
        finite(descriptor.projection && descriptor.projection.longitude, 'xazp'),
        finite(descriptor.projection && descriptor.projection.latitude, 'yazp'),
        finite(descriptor.projection && descriptor.projection.azimuth, 'azp'),
        finite(descriptor.igr, 'igr'),
        finite(descriptor.isp, 'isp'),
    ];

    if (![0, 1].includes(descriptor.igr) || ![0, 1].includes(descriptor.isp)) {
        fail('igr and isp must be 0 or 1');
    }

    if (!Array.isArray(descriptor.depths) || descriptor.depths.length === 0) {
        fail('depth values are missing');
    }

    const depths = descriptor.depths.map((value, index) => finite(value, `depth ${index + 1}`));

    return [
        values.map((value, index) => numeric(value, `header value ${index + 1}`)).join(' '),
        depths.map((value, index) => numeric(value, `depth ${index + 1}`)).join(' '),
    ];
}


//de rasterhoeken van het model, in zijn eigen (eventueel gedraaide) stelsel
function gridCoordinates(descriptor) {
    const offset = descriptor.igr === 0 ? 0.5 : 0;
    const x1 = descriptor.origin.longitude + offset * descriptor.dx;
    const y1 = descriptor.origin.latitude + offset * descriptor.dy;

    return {
        x1,
        y1,
        x2: x1 + (descriptor.nx - 1) * descriptor.dx,
        y2: y1 + (descriptor.ny - 1) * descriptor.dy,
    };
}


function outward(value, direction) {
    //drijvende-kommaruis weg vóór het afronden naar buiten
    const clean = Math.round(value * 1e9) / 1e9;
    const scaled = direction < 0 ? Math.floor(clean * 1e6) : Math.ceil(clean * 1e6);

    return scaled / 1e6;
}


function inward(value, direction) {
    const clean = Math.round(value * 1e9) / 1e9;
    const scaled = direction < 0 ? Math.ceil(clean * 1e6) : Math.floor(clean * 1e6);

    return scaled / 1e6;
}


function inscribedBounds(frame, grid, envelope) {
    const localCenter = {
        x: (grid.x1 + grid.x2) / 2,
        y: (grid.y1 + grid.y2) / 2,
    };
    const center = fromRotated(frame, localCenter.x, localCenter.y);
    const extents = {
        left: center.lng - envelope.x1,
        right: envelope.x2 - center.lng,
        bottom: center.lat - envelope.y1,
        top: envelope.y2 - center.lat,
    };

    function candidate(scale) {
        return {
            x1: center.lng - extents.left * scale,
            y1: center.lat - extents.bottom * scale,
            x2: center.lng + extents.right * scale,
            y2: center.lat + extents.top * scale,
        };
    }

    function contained(bounds) {
        for (let index = 0; index <= EDGE_SAMPLES; index += 1) {
            const fraction = index / EDGE_SAMPLES;
            const longitude = bounds.x1 + (bounds.x2 - bounds.x1) * fraction;
            const latitude = bounds.y1 + (bounds.y2 - bounds.y1) * fraction;
            const points = [
                [longitude, bounds.y1], [longitude, bounds.y2],
                [bounds.x1, latitude], [bounds.x2, latitude],
            ];
            for (const [lng, lat] of points) {
                const local = toRotated(frame, lng, lat);
                const x = nearestLng(local.x, localCenter.x);
                if (x < grid.x1 - EPSILON || x > grid.x2 + EPSILON ||
                    local.y < grid.y1 - EPSILON || local.y > grid.y2 + EPSILON) return false;
            }
        }
        return true;
    }

    let lower = 0;
    let upper = 1;
    for (let iteration = 0; iteration < 40; iteration += 1) {
        const middle = (lower + upper) / 2;
        if (contained(candidate(middle))) lower = middle;
        else upper = middle;
    }
    //kleine marge tussen de bemonsterde randpunten
    const safe = candidate(lower * 0.999);
    return {
        x1: inward(safe.x1, -1),
        y1: inward(safe.y1, -1),
        x2: inward(safe.x2, 1),
        y2: inward(safe.y2, 1),
    };
}


export function deriveLayerFootprint(descriptor) {
    // Validate all required values before calculating geometry.
    descriptorHeader(descriptor);

    const cellOffset = descriptor.igr === 0 ? 0 : -1;
    const coveredLongitude = (descriptor.nx + cellOffset) * descriptor.dx;
    const coveredLatitude = (descriptor.ny + cellOffset) * descriptor.dy;

    if (coveredLongitude >= 360 - EPSILON && coveredLatitude >= 180 - EPSILON) {
        return {
            kind: 'global',
            coordinateSystem: 'spherical',
            layerBounds: null,
        };
    }

    const grid = gridCoordinates(descriptor);

    if (grid.x2 <= grid.x1 || grid.y2 <= grid.y1) {
        return {
            kind: 'unsupported-layer-grid',
            coordinateSystem: 'rotated',
            layerBounds: null,
        };
    }

    if (grid.y1 < -90 - EPSILON || grid.y2 > 90 + EPSILON || grid.x2 - grid.x1 >= 360 - EPSILON) {
        return {
            kind: 'unbounded-regional',
            coordinateSystem: 'rotated',
            reason: 'grid cannot be represented by one geographic bounding box',
            layerBounds: null,
        };
    }

    const projection = descriptor.projection;
    const conventional = Math.abs(projection.longitude) < EPSILON &&
        Math.abs(projection.latitude) < EPSILON &&
        Math.abs(projection.azimuth - 90) < EPSILON;
    const frame = frameFromAzimuth(projection.longitude, projection.latitude, projection.azimuth);
    const points = [];

    for (let index = 0; index <= EDGE_SAMPLES; index += 1) {
        const fraction = index / EDGE_SAMPLES;
        const x = grid.x1 + (grid.x2 - grid.x1) * fraction;
        const y = grid.y1 + (grid.y2 - grid.y1) * fraction;
        points.push(
            fromRotated(frame, x, grid.y1),
            fromRotated(frame, x, grid.y2),
            fromRotated(frame, grid.x1, y),
            fromRotated(frame, grid.x2, y),
        );
    }

    const longitudes = points.map((point) => point.lng);
    const latitudes = points.map((point) => point.lat);
    const minLongitude = Math.min(...longitudes);
    const maxLongitude = Math.max(...longitudes);

    //één rechthoek kan een datumgrensovergang niet veilig weergeven
    if (maxLongitude - minLongitude > 180) {
        return {
            kind: 'dateline-crossing',
            coordinateSystem: conventional ? 'conventional' : 'rotated',
            reason: 'regional footprint crosses the longitude seam',
            layerBounds: null,
        };
    }

    const envelope = {
        x1: Math.max(-180, outward(minLongitude, -1)),
        y1: Math.max(-90, outward(Math.min(...latitudes), -1)),
        x2: Math.min(180, outward(maxLongitude, 1)),
        y2: Math.min(90, outward(Math.max(...latitudes), 1)),
    };

    return {
        kind: 'regional',
        coordinateSystem: conventional ? 'conventional' : 'rotated',
        gridBounds: grid,
        geographicEnvelope: envelope,
        layerBounds: conventional ? envelope : inscribedBounds(frame, grid, envelope),
    };
}


//het f.<id>-bestand voor de rekencode; labels en bestandsnamen van de gebruiker komen er nooit in
function legacyMetadataText(classification, directory, filename) {
    return [
        `TOMO_TYPE=${classification}`,
        `DIR=${directory}`,
        `FILE1=$DIR/${filename}`,
        'FILE2=$DIR',
        'FILE3=$DIR',
        'FILE4=$DIR',
        'FILE5=$DIR',
        'FILE6=$DIR',
        `MAP=${MAP_PATH}`,
        `EVENTS= -d ${EVENTS_PATH}`,
        '',
    ].join('\n');
}


export function createSessionRuntimeMetadata(model, mode) {
    if (!model || !SESSION_ID.test(model.id || ''))
        fail('invalid internal model id');
    if (mode !== 'slice' && mode !== 'layer')
        fail(`unknown mode '${mode}'`);

    const descriptor = model.descriptors && model.descriptors[mode];
    const d3intHeader = descriptorHeader(descriptor);
    const capabilities = classificationCapabilities(model.classification);
    const voteRendering = model.classification === 'votemap'
        ? deriveVoteRendering(descriptor)
        : null;
    const directory = `${SESSION_ROOT}/${model.id}`;
    const filename = mode === 'layer' && model.separateLayer ? 'layer.d3int' : 'model.d3int';
    const modelVirtualPath = `${directory}/${filename}`;
    const footprint = deriveLayerFootprint(descriptor);
    const depthRangeKm = {
        min: descriptor.depths[0],
        max: descriptor.depths[descriptor.depths.length - 1],
    };

    return {
        id: model.id,
        source: 'session-upload',
        scientificStatus: 'unproven',
        classification: model.classification,
        mode,
        capabilities,
        voteRendering,
        modelVirtualPath,
        metadataVirtualPath: `/work/Tomo_plot/F.files_Web/f.${model.id}`,
        metadataText: legacyMetadataText(model.classification, directory, filename),
        d3intHeader,
        depthRangeKm,
        validationMs: Number.isFinite(descriptor.inspectionMs) ? descriptor.inspectionMs : null,
        footprint,
        layerBounds: footprint.layerBounds,
        mapMode: 'map',
    };
}


export function updateSessionRuntimeMetadata(model) {
    if (!model || !model.runtimeMetadata)
        fail('the model state has no runtimeMetadata');

    const next = {};

    for (const mode of ['slice', 'layer']) {
        next[mode] = model.classification && model.descriptors && model.descriptors[mode]
            ? createSessionRuntimeMetadata(model, mode)
            : null;
    }

    Object.assign(model.runtimeMetadata, next);

    return model.runtimeMetadata;
}
