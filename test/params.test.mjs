// Parameterdefinities: defaults, zichtbaarheid en validatie.
import assert from 'node:assert/strict';

import { defaultsOf, depthDef, isBound, isVisible, isOtherChosen, isPresetChoice, optionsOf, labelOf, validate, defaultFps, followFps, createLabel, isVideo, colorScaleOptions, unitOf } from '../src/shared/params/common.js';
import { layerParams, layerFrameCount, isDepthSeries } from '../src/shared/params/layer_params.js';
import { sliceParams, sliceFrameCount } from '../src/shared/params/slice_params.js';

for (const defs of [layerParams, sliceParams]) {
    const keys = defs.map((d) => d.key);
    assert.equal(new Set(keys).size, keys.length, 'sleutels zijn uniek');
    const defaults = defaultsOf(defs);

    //de getalvelden van een rij (type row) tellen mee als gewone definities
    for (const def of defs.flatMap((d) => (d.type === 'row' ? [d, ...d.fields] : [d]))) {
        assert.ok(def.label, `${def.key} heeft een label`);
        assert.ok(['select', 'choice', 'number', 'boolean', 'range', 'row', 'coordinates', 'depth', 'model'].includes(def.type), `${def.key} heeft een bekend type`);
        if (def.type === 'row') assert.ok(def.fields.length > 0 && def.fields.every((f) => f.type === 'number'), `${def.key}: een rij bevat alleen getalvelden`);
        if (isBound(def)) assert.ok(def.fields && def.read && def.write, `${def.key}: gebonden veld heeft fields, read en write`);
        if ((def.type === 'select' || def.type === 'choice') && !def.source) {
            assert.ok(optionsOf(def, defaults).some((o) => o.value === def.default), `${def.key}: default staat in de opties`);
        }
        if (def.type === 'number') {
            //een veld zonder max (aantal layers, profielen) heeft alleen een ondergrens
            assert.ok(def.default >= def.min && (def.max === undefined || def.default <= def.max), `${def.key}: default binnen bereik`);
        }
    }
}

const layer = defaultsOf(layerParams);
assert.equal(layer.model, 'UU-P07');
assert.equal(layer.product, null, 'product volgt uit de catalogus');
assert.equal(layer.colorScale, 1.5);
assert.deepEqual(layer.clim, { min: -1.5, max: 1.5 });

const byKey = (defs, key) => defs.find((d) => d.key === key);
//de rij (type row) waar een getalveld in staat
const rowOf = (defs, key) => defs.find((d) => d.type === 'row' && d.fields.some((f) => f.key === key));
assert.ok(!byKey(layerParams, 'product').advanced, 'plot data is een basisveld');
for (const defs of [layerParams, sliceParams]) {
    assert.ok(defs.findIndex((d) => d.key === 'product') < defs.findIndex((d) => d.key === 'quality'), 'model en plot data staan boven de beeldkwaliteit');
}
assert.equal(byKey(layerParams, 'depth').advanced, true, 'diepte staat onder Advanced');
assert.equal(byKey(layerParams, 'model').type, 'model');
for (const defs of [layerParams, sliceParams]) {
    assert.equal(byKey(defs, 'colorScale').parent, 'product', 'de kleurschaal hangt onder plot data');
    assert.ok(defs.findIndex((d) => d.key === 'colorScale') > defs.findIndex((d) => d.key === 'product'), 'en staat erna in de lijst');
}
assert.deepEqual(validate(layerParams, { ...layer, product: 'P', model: null }), { model: 'Choose an option' });
const colorScale = byKey(layerParams, 'colorScale');
assert.deepEqual(optionsOf(colorScale, layer).map((o) => o.value), ['auto', 1.5, 3, 'other']);
assert.deepEqual(optionsOf(byKey(sliceParams, 'colorScale'), { product: 'P' }).map((o) => o.value), [1.5, 3, 'other'], 'slices zonder auto');
assert.deepEqual(colorScaleOptions('layer', 'K').map((o) => o.label), ['±150K', '±250K', 'other']);
assert.deepEqual(colorScaleOptions('slice', 'votes').map((o) => o.value), ['auto', 'other']);
assert.deepEqual(['P', 'S', 'data', 'Ptemp', 'Stemp', 'votemap', null].map(unitOf), ['%', '%', '%', 'K', 'K', 'votes', '%']);

//eigen grenzen alleen onder "other"; een ander product met een andere eenheid zet de keuze en de grenzen terug
assert.equal(isVisible(byKey(layerParams, 'depthCount'), layer), true, 'het aantal lagen staat er altijd');
assert.equal(isVisible(byKey(layerParams, 'mapGridLabelSize'), { ...layer, mapGrid: 'lines' }), false);
assert.equal(isVisible(byKey(layerParams, 'mapGridLabelSize'), { ...layer, mapGrid: 'lines', mapGridLabels: true }), true);
assert.deepEqual(colorScale.normalize({ ...layer, colorScale: 1.5 }), { ...layer, colorScale: 1.5 }, 'geldige keuze blijft');
assert.deepEqual(colorScale.normalize({ ...layer, product: 'Ptemp', colorScale: 1.5 }), { ...layer, product: 'Ptemp', colorScale: 250, clim: { min: -250, max: 250 } });
assert.deepEqual(colorScale.normalize({ ...layer, product: 'votemap', colorScale: 3 }).colorScale, 'auto');
assert.equal(colorScale.normalize({ ...layer, product: 'votemap', colorScale: 'other', clim: { min: 1, max: 7 } }).clim.min, 1, 'other blijft bij votemap');
//"other" start met de grenzen van de vorige keuze; stappen van 0.1, bij stemmen 1
assert.deepEqual(colorScale.onOther({ ...layer, colorScale: 3 }), { clim: { min: -3, max: 3 } });
assert.deepEqual(colorScale.onOther({ ...layer, colorScale: 'auto' }), { clim: { min: -1.5, max: 1.5 } });
assert.deepEqual(colorScale.onOther({ ...layer, product: 'votemap', colorScale: 'auto' }, { products: [{ value: 'votemap', voteRange: { min: 1, max: 7 } }] }), { clim: { min: 1, max: 7 } });
assert.deepEqual(colorScale.onOther({ ...layer, product: 'votemap', colorScale: 'auto' }, { products: [] }), {}, 'zonder bereik blijft clim staan');
//votemap: gehele stemmen binnen het bereik van het model, al vóór create
const voteContext = { products: [{ value: 'votemap', voteRange: { min: 1, max: 7 } }] };
const votes = { ...layer, product: 'votemap', colorScale: 'other' };
assert.deepEqual(validate(layerParams, { ...votes, clim: { min: 1, max: 7 } }, voteContext), {});
assert.match(validate(layerParams, { ...votes, clim: { min: 0, max: 7 } }, voteContext).clim, /covers 1 to 7/);
assert.match(validate(layerParams, { ...votes, clim: { min: 1, max: 8 } }, voteContext).clim, /covers 1 to 7/);
assert.match(validate(layerParams, { ...votes, clim: { min: 1.5, max: 7 } }, voteContext).clim, /whole numbers/);
assert.deepEqual(validate(layerParams, { ...votes, clim: { min: 0, max: 9 } }), {}, 'zonder catalogus geen bereik om op te keuren');
assert.equal(labelOf(layerParams, 'clim'), 'Colour scale', 'de fout van het other-veld staat onder de choice');
assert.equal(labelOf(sliceParams, 'profileCountOther'), 'Profile count');
assert.equal(labelOf(layerParams, 'depthCount'), 'Number of layers');
assert.equal(colorScale.other.step({ product: 'P' }), 0.1);
assert.equal(colorScale.other.step({ product: 'votemap' }), 1);

//validatie: product ontbreekt, verborgen velden tellen niet mee
let errors = validate(layerParams, layer);
assert.deepEqual(Object.keys(errors), ['product']);
errors = validate(layerParams, { ...layer, product: 'data', clim: { min: 99, max: 1 } });
assert.deepEqual(errors, {}, 'verborgen clim telt niet');
errors = validate(layerParams, { ...layer, product: 'data', colorScale: 'other', clim: { min: 99, max: 1 } });
assert.match(errors.clim, /greater than/);
errors = validate(layerParams, { ...layer, product: 'data', colorScale: 'other', clim: { min: -1, max: null } });
assert.match(errors.clim, /both numbers/);

//slices: kaartgrid alleen als de kaart in beeld is (contract: mapGrid vereist map.visible)
const slice = defaultsOf(sliceParams);
assert.equal(isVisible(byKey(sliceParams, 'mapGrid'), slice), true);
assert.equal(isVisible(byKey(sliceParams, 'mapGrid'), { ...slice, imageElements: 'legend' }), false);
assert.equal(isVisible(byKey(sliceParams, 'bathymetry'), { ...slice, imageElements: 'none' }), false);
assert.equal(isVisible(rowOf(sliceParams, 'legendLength'), { ...slice, imageElements: 'map' }), false);
assert.equal(isVisible(rowOf(sliceParams, 'legendLength'), { ...slice, imageElements: 'legend' }), true);
assert.equal(byKey(sliceParams, 'legend'), undefined, 'slices: legenda zit in imageElements');
assert.equal(isVisible(byKey(sliceParams, 'profileCount'), slice), false);
assert.equal(isVisible(byKey(sliceParams, 'profileCount'), { ...slice, pathType: 'line' }), true);
//slicing mode: single en line staan er altijd, curve, rotate en path zitten achter "advanced" (def.more)
assert.deepEqual(byKey(sliceParams, 'pathType').options.map((o) => o.value), ['simple', 'line']);
assert.deepEqual(byKey(sliceParams, 'pathType').more.options.map((o) => o.value), ['curve', 'rotate', 'path']);
assert.equal(validate(sliceParams, { ...slice, pathType: 'path' }).pathType, undefined, 'een padtype uit more is een gewone waarde');
//een pad: aantal profielen en waar het pad op de doorsnede ligt, geen A en B en geen invoervorm
assert.equal(slice.pathAnchor, 'middle');
assert.equal(isVisible(byKey(sliceParams, 'profileCount'), { ...slice, pathType: 'path' }), true);
assert.equal(isVisible(byKey(sliceParams, 'pathAnchor'), { ...slice, pathType: 'path' }), true);
assert.equal(isVisible(byKey(sliceParams, 'pathAnchor'), { ...slice, pathType: 'rotate' }), false);
assert.equal(isVisible(byKey(sliceParams, 'sliceInput'), { ...slice, pathType: 'path' }), false);
assert.equal(isVisible(byKey(sliceParams, 'linkedLength'), { ...slice, pathType: 'path' }), false);
assert.ok(rowOf(sliceParams, 'legendLength'), 'slices hebben een legendalengte');
assert.equal(rowOf(layerParams, 'legendLength'), undefined, 'layers niet');
//de velden van een rij tellen als gewone getalvelden: eigen default, eigen fout, zichtbaar met de rij
assert.equal(slice.legendLength, 5);
assert.equal(defaultsOf(sliceParams).legendSizes, undefined, 'de rij zelf heeft geen waarde');
assert.equal(validate(sliceParams, { ...slice, legendHeight: 0 }).legendHeight, 'At least 0.1');
assert.equal(validate(sliceParams, { ...slice, imageElements: 'none', legendHeight: 0 }).legendHeight, undefined, 'zonder legenda geen keuring');
assert.equal(labelOf(sliceParams, 'legendHeight'), 'Legend sizes (cm)');

//video: alleen bij een reeks; de snelheid volgt het aantal frames; de create-knop zegt wat er komt
assert.equal(layerFrameCount(layer), 1);
assert.equal(layerFrameCount({ ...layer, depthCount: 7 }), 7);
assert.equal(sliceFrameCount({ ...slice, pathType: 'curve', profileCount: 12 }), 12);
assert.equal(sliceFrameCount({ ...slice, pathType: 'line', profileCount: null }), 1, 'een leeg veld telt als één');
assert.equal(isVisible(byKey(layerParams, 'output'), layer), false);
assert.equal(isVisible(byKey(layerParams, 'output'), { ...layer, depthCount: 5 }), true);
assert.equal(isVisible(byKey(layerParams, 'fps'), { ...layer, depthCount: 5, output: 'images' }), false);
assert.equal(isVisible(byKey(sliceParams, 'fpsLocked'), slice), false, 'het slot heeft geen eigen veld');
assert.equal(byKey(sliceParams, 'fps').lockKey, 'fpsLocked');
assert.deepEqual([1, 20, 21, 50, 51, 150, 151, 200].map(defaultFps), [2, 2, 5, 5, 10, 10, 30, 30]);
//de snelheid is een preset-choice met een eigen getal onder "other"; volgen zet een preset en "other" dicht
assert.equal(byKey(sliceParams, 'fps').type, 'choice');
assert.equal(slice.fpsOther, false, 'de vlag heeft een default');
assert.equal(isOtherChosen(byKey(sliceParams, 'fps'), { ...slice, fps: 7 }), true, 'een eigen getal telt als "other"');
assert.equal(isOtherChosen(byKey(sliceParams, 'fps'), { ...slice, fps: 5 }), false);
assert.equal(validate(sliceParams, { ...slice, pathType: 'curve', profileCount: 12, fps: 0, fpsOther: true }).fps, 'At least 1');
assert.equal(validate(sliceParams, { ...slice, pathType: 'curve', profileCount: 12, fps: 31, fpsOther: true }).fps, 'At most 30');
assert.deepEqual(followFps({ fps: 7, fpsOther: true, fpsLocked: false }, 60), { fps: 10, fpsOther: false, fpsLocked: false });
assert.deepEqual(followFps({ fps: 7, fpsOther: true, fpsLocked: true }, 60), { fps: 7, fpsOther: true, fpsLocked: true }, 'op slot: niets');
const followed = { fps: 2, fpsOther: false, fpsLocked: false };
assert.equal(followFps(followed, 10), followed, 'al goed: hetzelfde object');
assert.equal(createLabel(layer, 1), 'create image');
assert.equal(createLabel(layer, 5), 'create video');
assert.equal(createLabel({ ...layer, output: 'images' }, 5), 'create images');
assert.equal(createLabel(layer, 5, { restart: true }), 'restart creating video');
assert.equal(isVideo(layer, 1), false);
assert.equal(isVideo({ ...layer, output: 'images' }, 3), false);

console.log('params ok');

//diepteveld: één diepte of van/tot, afgerond en binnen het bereik, van/tot gesorteerd
{
    const def = depthDef({ seriesIf: isDepthSeries });
    assert.deepEqual(def.fields({ depthCount: 1 }).map((f) => f.key), ['depth']);
    assert.deepEqual(def.fields({ depthCount: 3 }).map((f) => f.key), ['from', 'to']);
    assert.deepEqual(def.read([300]), { depth: 300 });
    assert.deepEqual(def.read([100, 800]), { from: 100, to: 800 });
    assert.deepEqual(def.write({ depth: 412.6 }, [300]), [413]);
    assert.deepEqual(def.write({ depth: 5000 }, [300]), [2891]);
    assert.deepEqual(def.write({ from: 900 }, [100, 800]), [800, 900]);
    assert.deepEqual(def.write({ to: -5 }, [100, 800]), [0, 100]);
    assert.equal(defaultsOf(layerParams).depth, undefined, 'depth heeft geen eigen paramwaarde');
}

//choice met other: het other-veld krijgt zijn default en telt alleen mee als de laatste optie gekozen is
{
    const defs = [
        { key: 'mode', label: 'Mode', type: 'choice', default: 'a',
            options: [{ value: 'a', label: 'a' }, { value: 'other', label: 'other' }],
            other: { key: 'custom', label: 'Custom', type: 'number', default: 3, min: 1, max: 10 } },
    ];
    assert.deepEqual(defaultsOf(defs), { mode: 'a', custom: 3 });
    assert.equal(isOtherChosen(defs[0], { mode: 'a' }), false);
    assert.equal(isOtherChosen(defs[0], { mode: 'other' }), true);
    assert.deepEqual(validate(defs, { mode: 'a', custom: 99 }), {});
    assert.deepEqual(validate(defs, { mode: 'other', custom: 99 }), { custom: 'At most 10' });
    assert.deepEqual(validate(defs, { mode: null, custom: 3 }), { mode: 'Choose an option' });
}

//preset-choice: dezelfde parameter, de vlag of een niet-preset waarde opent "other"
{
    const def = { key: 'n', label: 'N', type: 'choice', default: 5, otherKey: 'nOther',
        options: [{ value: 5, label: '5' }, { value: 20, label: '20' }, { value: 'other', label: 'other' }],
        other: { key: 'n', label: 'N', type: 'number', default: 5, min: 2, step: 1 } };
    assert.equal(isPresetChoice(def), true);
    assert.deepEqual(defaultsOf([def]), { n: 5, nOther: false });
    assert.equal(isOtherChosen(def, { n: 5, nOther: false }), false);
    assert.equal(isOtherChosen(def, { n: 5, nOther: true }), true);
    assert.equal(isOtherChosen(def, { n: 7, nOther: false }), true, 'oude creatie met eigen aantal');
    assert.deepEqual(validate([def], { n: 20, nOther: false }), {});
    assert.deepEqual(validate([def], { n: 1, nOther: true }), { n: 'At least 2' });
}

//de kaartprojectie staat in beide werkbladen onder Advanced, met mercator als standaard
assert.equal(byKey(layerParams, 'mapProjection').advanced, true);
assert.equal(byKey(sliceParams, 'mapProjection').advanced, true);
assert.equal(layer.mapProjection, 'mercator');
assert.deepEqual(optionsOf(byKey(sliceParams, 'mapProjection'), slice).map((o) => o.value), ['mercator', 'robinson', 'mollweide', 'hammer', 'winkel3', 'polar']);
assert.equal(byKey(sliceParams, 'mapProjection').help, undefined, 'geen uitleg bij de projectie');
//het middelpunt hangt onder de projectie en verschijnt alleen bij Mollweide en Robinson
assert.equal(byKey(layerParams, 'mapCentre').parent, 'mapProjection');
assert.equal(isVisible(byKey(layerParams, 'mapCentre'), layer), false);
assert.equal(isVisible(byKey(layerParams, 'mapCentre'), { ...layer, mapProjection: 'robinson' }), true);
assert.equal(isVisible(byKey(layerParams, 'mapCentre'), { ...layer, mapProjection: 'hammer' }), true);
assert.equal(isVisible(byKey(layerParams, 'mapCentre'), { ...layer, mapProjection: 'winkel3' }), true);
//de projectie van de plot zelf is een andere keuze: onder View mode, niet onder Advanced, alleen bij global
assert.equal(byKey(layerParams, 'globalProjection').parent, 'mode');
assert.equal(byKey(layerParams, 'globalProjection').advanced, undefined);
assert.equal(layer.globalProjection, 'equirectangular');
assert.equal(isVisible(byKey(layerParams, 'globalProjection'), layer), false, 'niet bij een venster');
assert.equal(isVisible(byKey(layerParams, 'globalProjection'), { ...layer, mode: 'global' }), true);
assert.deepEqual(optionsOf(byKey(layerParams, 'globalProjection'), layer).map((o) => o.value), ['equirectangular', 'hammer', 'winkel3']);
assert.equal(sliceParams.some((def) => def.key === 'globalProjection'), false, 'slices hebben geen globale plot');
assert.equal(isVisible(byKey(layerParams, 'mapCentre'), { ...layer, mapProjection: 'polar' }), false, 'een poolkaart heeft geen middenmeridiaan');
//de pool hangt onder de projectie en verschijnt alleen bij de poolkaart; noord is standaard
assert.equal(byKey(layerParams, 'mapPole').parent, 'mapProjection');
assert.equal(isVisible(byKey(layerParams, 'mapPole'), layer), false);
assert.equal(isVisible(byKey(layerParams, 'mapPole'), { ...layer, mapProjection: 'polar' }), true);
assert.deepEqual(optionsOf(byKey(sliceParams, 'mapPole'), slice).map((o) => o.value), [90, -90]);
assert.equal(layer.mapPole, 90);

//het kleurenpalet staat in beide werkbladen onder Advanced, classic als standaard, met uitleg
for (const defs of [layerParams, sliceParams]) {
    assert.equal(byKey(defs, 'palette').advanced, true);
    assert.deepEqual(optionsOf(byKey(defs, 'palette'), defaultsOf(defs)).map((o) => o.value), ['classic', 'vik', 'roma']);
    assert.ok(byKey(defs, 'palette').help);
}
assert.equal(layer.palette, 'classic');
//een vote map houdt de eigen kleuren: alleen classic, met de kleuren van de telling in het label, en een
//eerder gekozen Crameri-palet valt terug
assert.deepEqual(optionsOf(byKey(layerParams, 'palette'), { ...layer, product: 'votemap' }), [{ value: 'classic', label: 'classic (brown-blue)' }]);
assert.deepEqual(byKey(layerParams, 'palette').normalize({ ...layer, product: 'votemap', palette: 'vik' }), { ...layer, product: 'votemap', palette: 'classic' });
assert.deepEqual(byKey(layerParams, 'palette').normalize({ ...layer, product: 'P', palette: 'vik' }), { ...layer, product: 'P', palette: 'vik' });
assert.deepEqual(optionsOf(byKey(layerParams, 'mapCentre'), layer).map((o) => o.value), [0, 90, 180, 270]);
assert.equal(layer.mapCentre, 0);
