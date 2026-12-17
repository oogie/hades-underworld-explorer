// Kleurenpalet op de PostScript van P: alleen de standaardkleuren van de datapennen c49-c65 worden
// vervangen, even lang als het origineel; andere kleurblokken op dezelfde pennen blijven staan.
// De regels hieronder zijn letterlijk uit de uitvoer van de wasm-backend (run_backend_job_node.js,
// slice_uu_p07.json): het eerste kleurblok (kaart) en het tweede (data) op dezelfde pennen.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PALETTES, applyPalette, penDefinition } from '../src/shared/postscript/palette.js';

const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);

//het datablok (met de witruimte tot 50 tekens), het kaartblok op dezelfde pennen, en de afwijkende regel voor c2
const CLASSIC_49 = '/c49 {  .000  .000  .678 setrgbcolor } def       ';
const CLASSIC_57 = '/c57 {  .820  .922  .753 setrgbcolor } def       ';
const CLASSIC_65 = '/c65 {  .812  .000  .000 setrgbcolor } def       ';
const MAP_49 = '/c49 {  .361  .243  .675 setrgbcolor } def       ';
const C48 = '/c48 { 1.000  .910  .753 setrgbcolor } def       ';
const sample = () => enc(['%!PS', '/c2 { 0 0 0 setrgbcolor} def', CLASSIC_49, CLASSIC_57, CLASSIC_65, 'c49 0 0 moveto', MAP_49, CLASSIC_49, C48, ''].join('\n'));

test('de keuzes: classic eerst', () => {
    assert.deepEqual(PALETTES.map((p) => p.value), ['classic', 'vik', 'roma']);
});

test('penDefinition schrijft zoals wrtdef in coldef.f via libf2c (f6.3 zonder voorloopnul)', () => {
    assert.equal(penDefinition(49, [0, 0, 173]), CLASSIC_49.trim());
    assert.equal(penDefinition(57, [209, 235, 192]), CLASSIC_57.trim());
    assert.equal(penDefinition(65, [207, 0, 0]), CLASSIC_65.trim());
    assert.equal(penDefinition(48, [255, 232, 192]), C48.trim(), '1.000 houdt zijn voorloopcijfer');
});

test('classic of een onbekend palet laat de bytes met rust', () => {
    const original = dec(sample());
    assert.equal(dec(applyPalette(sample(), 'classic')), original);
    assert.equal(dec(applyPalette(sample(), undefined)), original);
    assert.equal(dec(applyPalette(sample(), 'nope')), original);
});

test('vik: c49 (hoog) blauw en c65 (laag) rood, elke keer dat het blok voorkomt, even lang', () => {
    const before = sample();
    const after = dec(applyPalette(before, 'vik'));
    const lines = after.split('\n');
    assert.equal(after.length, dec(sample()).length);
    //c49 = vik[0] (donkerblauw), c65 = vik[255] (donkerrood), c57 = vik[128] (bijna wit)
    assert.equal(lines[2], '/c49 {  .000  .071  .380 setrgbcolor } def       ');
    assert.equal(lines[4], '/c65 {  .349  .000  .031 setrgbcolor } def       ');
    assert.match(lines[3], /^\/c57 \{  \.9\d\d  \.[89]\d\d  \.8\d\d setrgbcolor \} def {7}$/);
    assert.equal(lines[7], lines[2], 'het tweede datablok ook');
    assert.equal(lines[1], '/c2 { 0 0 0 setrgbcolor} def');
    assert.equal(lines[5], 'c49 0 0 moveto', 'aanroepen blijven staan');
    assert.equal(lines[6], MAP_49, 'de kaartkleur op c49 blijft staan');
    assert.equal(lines[8], C48, 'c48 hoort niet bij de data');
});

test('roma: c65 (laag) rood, c49 (hoog) blauw, het midden lichtgroen', () => {
    const lines = dec(applyPalette(sample(), 'roma')).split('\n');
    assert.equal(lines[4], '/c65 {  .494  .090  .000 setrgbcolor } def       ');
    assert.equal(lines[2], '/c49 {  .012  .192  .596 setrgbcolor } def       ');
    assert.match(lines[3], /^\/c57 \{  \.7\d\d  \.9\d\d  \.7\d\d setrgbcolor \} def {7}$/);
});

test('alle 17 pennen van het datablok worden vervangen', () => {
    const classic = [
        [0, 0, 173], [22, 34, 175], [44, 68, 176], [66, 102, 178], [87, 135, 179], [109, 169, 181], [131, 203, 182], [153, 237, 184],
        [209, 235, 192], [245, 248, 161], [240, 213, 138], [234, 177, 115], [229, 142, 92], [223, 106, 69], [218, 71, 46], [212, 35, 23], [207, 0, 0],
    ];
    const block = classic.map((rgb, i) => penDefinition(49 + i, rgb)).join('\n');
    const after = dec(applyPalette(enc(block), 'vik')).split('\n');
    after.forEach((line, i) => {
        assert.notEqual(line, penDefinition(49 + i, classic[i]), `c${49 + i} is vervangen`);
        assert.match(line, new RegExp(`^/c${49 + i} \\{ [ 1]\\.\\d{3} [ 1]\\.\\d{3} [ 1]\\.\\d{3} setrgbcolor \\} def$`));
    });
});
