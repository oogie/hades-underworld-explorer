// De omzetting van P's MORVEL56-plaatgrenzen naar GeoJSON: het bestandsformaat, en het knippen
// van lijnen die over de datumgrens lopen (Leaflet trekt anders een streep over de hele kaart).

import { parseMorvel, parseSteps, splitAtAntimeridian, uniqueChains, classifier, splitByClass, toGeoJson } from '../src/shared/geo/plate_boundaries_convert.js';

let fails = 0;
const check = (msg, cond) => {
    console.log((cond ? '  ok   ' : ' FAIL  ') + msg);
    if (!cond) fails++;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

const sample = ` -999  aa
  2            3
   10.0   20.0
   11.0   21.0
   12.0   22.0
 -999  bb
  2            2
  179.0    0.0
 -179.0    2.0
`;

const plates = parseMorvel(sample);
check('twee platen met code', plates.length === 2 && plates[0].code === 'aa' && plates[1].code === 'bb');
check('punten per plaat', plates[0].points.length === 3 && plates[1].points.length === 2);
check('lon lat volgorde', near(plates[0].points[1].lng, 11) && near(plates[0].points[1].lat, 21));

// gewone lijn blijft één stuk
check('zonder sprong één stuk', splitAtAntimeridian(plates[0].points).length === 1);

// sprong van 179 naar -179: twee stukken die elkaar op de datumgrens raken, op de helft van de breedtes
const pieces = splitAtAntimeridian(plates[1].points);
check('over de datumgrens twee stukken', pieces.length === 2);
check('eerste stuk eindigt op +180', near(pieces[0][1].lng, 180) && near(pieces[0][1].lat, 1));
check('tweede stuk begint op -180', near(pieces[1][0].lng, -180) && near(pieces[1][0].lat, 1));

// de andere kant op: van -179 naar 179
const back = splitAtAntimeridian([{ lng: -179, lat: 0 }, { lng: 179, lat: 2 }]);
check('andersom eindigt op -180', back.length === 2 && near(back[0][1].lng, -180) && near(back[1][0].lng, 180));

// een los punt na het knippen levert geen stuk van één punt op
const lone = splitAtAntimeridian([{ lng: 179, lat: 0 }, { lng: -179, lat: 0 }, { lng: 179.5, lat: 0 }]);
check('elk stuk heeft minstens twee punten', lone.every((pc) => pc.length > 1));

const geo = toGeoJson(plates);
check('GeoJSON: LineString per stuk, zonder steps alles "boundary"', geo.features.length === 3
    && geo.features.every((f) => f.geometry.type === 'LineString' && f.properties.type === 'boundary'));
check('GeoJSON: lon vóór lat en afgerond', geo.features[0].geometry.coordinates[0][0] === 10
    && geo.features[2].geometry.coordinates[0][0] === -180);

// gedeelde randen: plaat cc loopt dezelfde rand als aa terug, die vervalt; de eigen rand blijft
const shared = parseMorvel(sample + ` -999  cc
  2            4
   12.0   22.0
   11.0   21.0
   10.0   20.0
   10.0   25.0
`);
const chains = uniqueChains(shared);
check('gedeelde rand maar één keer', chains.length === 3 && chains[2].length === 2 && chains[2][1].lat === 25);

// Bird-stappen: "A\B" is A onder B (overrijdend rechts van de stap), "A/B" is B onder A (links)
const steps = parseSteps(`   1  NZ\\SA  -72.0 -30.0  -72.0 -29.0  111  0  7  90  -7  0  -5000  40  SUB
   2 :OK/PA   143.0  40.0  143.0  41.0  111  0  8  90  -8  0  -7000  130 :SUB*
   3  AF-AN    -0.4 -54.8   -0.0 -54.7   32  53  13  48  1  13  -1584  2  OTF
   4  AF-AN     0.4 -54.4    0.9 -54.8   54 142  13  47  13  -1  -1687  4  OSR*
   5  EU-IN    70.0  35.0   71.0  35.0   90  90  3  10  -3  0  3000  0  CCB
`);
check('stappen gelezen met type', steps.length === 5 && steps[2].type === 'transform' && steps[3].type === 'ridge' && steps[4].type === 'convergent');
check('Chili: Nazca onder Zuid-Amerika, overrijdend rechts van noordwaarts', steps[0].type === 'subduction' && steps[0].over === 'right');
check('Japan: Pacific onder Okhotsk, overrijdend links van noordwaarts', steps[1].over === 'left');

// classificatie van MORVEL-stukken: zelfde plek, tandjes naar de overrijdende kant in de eigen looprichting
const classify = classifier(steps);
check('noordwaarts langs Chili: tandjes rechts (oost)', classify({ lng: -72, lat: -30 }, { lng: -72, lat: -29.5 }).teeth === 'right');
check('zuidwaarts langs Chili: tandjes links (oost)', classify({ lng: -72, lat: -29.5 }, { lng: -72, lat: -30 }).teeth === 'left');
check('ver van elke stap: boundary', classify({ lng: 0, lat: 0 }, { lng: 1, lat: 0 }).type === 'boundary');
check('transform zonder tandjes', classify({ lng: -0.4, lat: -54.8 }, { lng: -0.1, lat: -54.7 }).teeth === null);

// een keten in runs van gelijk type
const runs = splitByClass([{ lng: -72, lat: -30 }, { lng: -72, lat: -29.5 }, { lng: -72, lat: -29 }, { lng: -72, lat: -27 }], classify);
check('runs: subductie en daarna boundary', runs.length === 2 && runs[0].type === 'subduction' && runs[0].points.length === 3 && runs[1].type === 'boundary');

console.log(fails === 0 ? '\nALLE TESTS OK' : `\n${fails} TEST(S) GEFAALD`);
process.exit(fails === 0 ? 0 : 1);
