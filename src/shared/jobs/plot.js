// Van paneelparameters naar het `plot`-blok van het jobcontract. Gedeeld door layers en slices;
// wat hier niet staat vult de backend zelf aan uit zijn defaults.

import { hasLegend, hasMap } from '../params/common.js';

export class JobError extends Error {}

function fail(message) {
    throw new JobError(message);
}

//het gekozen product (paneelwaarde) → { type, wave }: P en S zijn `data` van die golfsoort (`data` zelf volgt
//de golfsoort van het model), Ptemp en Stemp temperatuur; votemap heeft geen golfsoort
export function productOf(value) {
    const id = String(value ?? '').trim();
    if (id === 'data') return { type: 'data' };
    if (id === 'P' || id === 'S') return { type: 'data', wave: id };
    if (id === 'Ptemp' || id === 'Stemp') return { type: 'temperature', wave: id[0] };
    if (id === 'votemap') return { type: 'votemap' };
    fail(`Plot data ${id || '(none)'} is not available`);
}

//params.colorScale: een getal n is ±n, 'other' zijn de eigen grenzen (params.clim), 'auto' volgt de golfsoort van het
//product of anders het model (product `data`). Slices kennen geen auto (contract), behalve votemaps, die gehele grenzen
//binnen het manifestbereik eisen; temperatuur krijgt zonder eigen grenzen ±250 K
function colorScale(params, product, voteRange, mode, modelWave) {
    const wave = product.wave || modelWave;
    const choice = params.colorScale;
    let scale = typeof choice === 'number'
        ? { mode: 'explicit', min: -choice, max: choice }
        : choice === 'other'
            ? { mode: 'explicit', min: params.clim?.min, max: params.clim?.max }
            : { mode: wave === 'S' ? 'autoS' : wave === 'P' ? 'autoP' : 'auto' };

    if (mode === 'slice' && scale.mode !== 'explicit' && product.type !== 'votemap')
        fail('Slices need fixed colour limits');
    if (scale.mode === 'explicit' && !(scale.max > scale.min))
        fail('The colour scale maximum must be greater than the minimum');

    if (product.type === 'votemap') {
        if (!voteRange) fail('This model has no known vote range');
        if (scale.mode !== 'explicit') scale = { mode: 'explicit', min: voteRange.min, max: voteRange.max };
        if (!Number.isInteger(scale.min) || !Number.isInteger(scale.max) || scale.min < voteRange.min || scale.max > voteRange.max)
            fail(`Vote counts must be whole numbers from ${voteRange.min} to ${voteRange.max}`);
    }
    else if (product.type === 'temperature' && scale.mode !== 'explicit') {
        scale = { mode: 'explicit', min: -250, max: 250 };
    }

    return scale;
}

export function buildPlot(params, { mode, product, voteRange = null, modelWave = null }) {
    const plot = {
        colorScale: colorScale(params, product, voteRange, mode, modelWave),
        irregularGrid: { visible: false },
        legendOptions: !hasLegend(mode, params)
            ? { visible: false }
            : {
                visible: true,
                height: params.legendHeight,
                separation: params.legendSeparation,
                labelSize: params.legendLabelSize,
                ...(mode === 'slice' ? { length: params.legendLength } : {}),
            },
        mapGrid: params.mapGrid === 'none'
            ? { visible: false }
            : {
                visible: true,
                labels: Boolean(params.mapGridLabels),
                style: params.mapGrid,
                coordinateSystem: params.mapGridRotated ? 'rotated' : 'conventional',
                majorStepDegrees: params.mapGridStep,
                minorStepDegrees: params.mapGridMinorStep,
                labelSize: params.mapGridLabelSize,
            },
    };

    if (mode === 'slice') {
        plot.map = { visible: hasMap(params) };
        const bathy = params.bathymetry;
        if (bathy && bathy.min !== undefined && bathy.max !== undefined) {
            if (!(bathy.max > bathy.min)) fail('The bathymetry maximum must be greater than the minimum');
            plot.bathymetry = { minMeters: bathy.min, maxMeters: bathy.max };
        }
    }

    return plot;
}
