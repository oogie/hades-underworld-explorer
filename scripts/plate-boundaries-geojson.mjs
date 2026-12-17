// Zet de MORVEL56-plaatgrenzen van P (P_MORVEL56_plate_boundaries, niet in deze repo) om naar src/shared/assets/geo/plate_boundaries.json,
// met het grenstype en de subductiekant uit Bird (2003), scripts/data/PB2002_steps.dat. Alleen nodig
// als een bronbestand verandert; de uitvoer staat in de broncode en gaat mee in de build.
//
//   npm run plates:geojson -- morvel-bestand [steps-bestand]

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseMorvel, parseSteps, toGeoJson } from '../src/shared/geo/plate_boundaries_convert.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const morvel = process.argv[2];
if (!morvel) {
    console.error('Gebruik: npm run plates:geojson -- <morvel-bestand> [steps-bestand]');
    process.exit(1);
}
const stepsFile = process.argv[3] || path.join(ROOT, 'scripts/data/PB2002_steps.dat');
const target = path.join(ROOT, 'src/shared/assets/geo/plate_boundaries.json');

const plates = parseMorvel(fs.readFileSync(morvel, 'utf8'));
const steps = parseSteps(fs.readFileSync(stepsFile, 'utf8'));
const geojson = toGeoJson(plates, steps);
fs.writeFileSync(target, JSON.stringify(geojson));

const count = {};
for (const f of geojson.features) count[f.properties.type] = (count[f.properties.type] || 0) + 1;
const points = geojson.features.reduce((n, f) => n + f.geometry.coordinates.length, 0);
console.log(`${plates.length} plates, ${steps.length} Bird steps -> ${geojson.features.length} line pieces, ${points} points`);
console.log(JSON.stringify(count), `-> ${path.relative(ROOT, target)} (${fs.statSync(target).size} bytes)`);
