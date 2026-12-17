import test from 'node:test';
import assert from 'node:assert/strict';

import * as lines from '../src/shared/geo/sliceline.js';
import { splitLineAtAntimeridian, unwrap } from '../src/shared/geo/antimeridian.js';
import { mollweide, centred, wrapLng } from '../src/shared/geo/projections.js';

//een reeks van de Golf van Bengalen over de datumgrens, op een kaart met de middenmeridiaan op
//270E; de kaartrand ligt dan op 90E
const model = {
    a: { p1: { lat: 21.773893896822013, lng: 93.42698401827586 }, p2: { lat: -9.825937933400601, lng: 79.46697665565773 } },
    b: { p1: { lat: 21.909755863457022, lng: 177.98749933380105 }, p2: { lat: -12.250212714639721, lng: -177.53203876291255 } },
    count: 10,
};

//wat map_tool.pieces doet, en dan de x-positie op de kaart zoals de CRS hem rekent (map_projections.js)
function onMap(pieces, lon0) {
    const proj = centred(mollweide, lon0);
    const x = (p) => proj.forward(p.lat, lon0 + wrapLng(p.lng - lon0))[0] / proj.bounds[0];
    return pieces.flatMap((piece) => splitLineAtAntimeridian(unwrap(piece), lon0)).map((piece) => piece.map(x));
}

const noJumps = (pieces, what) => {
    for (const piece of pieces) {
        for (let i = 1; i < piece.length; i++) assert.ok(Math.abs(piece[i] - piece[i - 1]) < 0.5, `${what}: sprong ${piece[i - 1]} -> ${piece[i]}`);
    }
};

for (const centre of [0, 90, 180, 270]) {
    test(`geen lijn dwars over de kaart bij middelpunt ${centre}E`, () => {
        const lon0 = wrapLng(centre);
        const edges = lines.edgePieces(model);
        noJumps(onMap(edges.start, lon0), 'rand A');
        noJumps(onMap(edges.end, lon0), 'rand B');
        const series = lines.interpolate(model);
        noJumps(onMap(lines.profilePieces(series), lon0), 'profielen');
        //de stippellijn naar de rotatiegreep: anker uit het model, greep uit schermcoördinaten (in -180..180)
        noJumps(onMap([[{ lat: -10, lng: 89.9 }, { lat: -10, lng: 90.1 }]], lon0), 'rotatielijn over de rand');
        noJumps(onMap([[{ lat: -10, lng: 179.9 }, { lat: -10, lng: -179.9 }]], lon0), 'rotatielijn over de datumgrens');
    });
}
