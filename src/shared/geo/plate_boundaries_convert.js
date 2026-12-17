// Plaatgrenzen van P (MORVEL56, hetzelfde bestand dat de plots tekenen) naar GeoJSON voor de
// Leaflet-kaart, met per lijnstuk het grenstype uit Bird (2003): de MORVEL-geometrie is op vier
// grenzen na die van Bird, dus elk stuk krijgt de klasse van de dichtstbijzijnde Bird-stap.
// scripts/plate-boundaries-geojson.mjs draait dit.
//
// P-formaat: per plaat een kop "-999 <code>", een regel "2 <n>" en dan n regels "lon lat". De
// omtrekken zijn gesloten, dus elke gedeelde rand staat twee keer in het bestand; dedupe haalt
// dat eruit, anders komen de symbolen dubbel.
//
// Bird-stappen (PB2002_steps.dat): "seq [:]AA-BB lon1 lat1 lon2 lat2 ... [:]KLASSE[*]". Bij
// subductie staat in plaats van het streepje een \ of /: "A\B" is A onder B, "A/B" is B onder A.
// De eerste plaat ligt links van de looprichting, dus bij \ ligt de overrijdende plaat rechts
// van de stap en bij / links (geverifieerd op Chili, Japan, Java, de Aleoeten en Cascadia).

//[{ code, points: [{lng, lat}] }]
export function parseMorvel(text) {
    const plates = [];
    let plate = null;
    let expected = 0;

    for (const raw of text.split('\n')) {
        const cols = raw.trim().split(/\s+/);
        if (cols.length < 2 || cols[0] === '') continue;

        if (cols[0] === '-999') {
            plate = { code: cols[1], points: [] };
            plates.push(plate);
            expected = 0;
        }
        else if (plate && expected === 0 && cols[0] === '2') {
            expected = Number(cols[1]);
        }
        else if (plate) {
            plate.points.push({ lng: Number(cols[0]), lat: Number(cols[1]) });
        }
    }

    for (const p of plates) {
        if (!p.points.every((q) => Number.isFinite(q.lng) && Number.isFinite(q.lat)))
            throw new Error(`plate ${p.code}: non-numeric coordinate`);
    }
    return plates;
}

//Bird-klassen naar wat de kaart onderscheidt
const TYPE_OF = {
    SUB: 'subduction',
    OSR: 'ridge', CRB: 'ridge',
    OTF: 'transform', CTF: 'transform',
    CCB: 'convergent', OCB: 'convergent',
};

//[{ a: {lng, lat}, b: {lng, lat}, type, over: 'left' | 'right' | null }]; over is de kant van de
//overrijdende plaat gezien in de looprichting a -> b, alleen bij subductie
export function parseSteps(text) {
    const steps = [];
    for (const raw of text.split('\n')) {
        const cols = raw.trim().split(/\s+/);
        if (cols.length < 15) continue;
        const name = cols[1].replace(/^:/, '');
        const cls = cols[cols.length - 1].replace(/^:/, '').replace(/\*$/, '');
        const [lng1, lat1, lng2, lat2] = cols.slice(2, 6).map(Number);
        if (![lng1, lat1, lng2, lat2].every(Number.isFinite)) continue;
        const type = TYPE_OF[cls] || 'boundary';
        const over = type !== 'subduction' ? null : (name.includes('\\') ? 'right' : name.includes('/') ? 'left' : null);
        steps.push({ a: { lng: lng1, lat: lat1 }, b: { lng: lng2, lat: lat2 }, type, over });
    }
    return steps;
}

//knipt een lijn in stukken die elk binnen -180..180 blijven: springt de lengte meer dan 180° dan
//gaat de lijn over de datumgrens; het snijpunt met ±180 sluit het ene stuk af en opent het volgende
export function splitAtAntimeridian(points) {
    const pieces = [];
    let piece = [];

    for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (i > 0) {
            const q = points[i - 1];
            const d = p.lng - q.lng;
            if (Math.abs(d) > 180) {
                //q staat bij de ene rand, p bij de andere; p geschoven naar q's kant voor de interpolatie
                const edge = q.lng > 0 ? 180 : -180;
                const shifted = p.lng + (q.lng > 0 ? 360 : -360);
                const t = (edge - q.lng) / (shifted - q.lng);
                const lat = q.lat + t * (p.lat - q.lat);
                piece.push({ lng: edge, lat });
                pieces.push(piece);
                piece = [{ lng: -edge, lat }];
            }
        }
        piece.push(p);
    }
    if (piece.length) pieces.push(piece);
    return pieces.filter((pc) => pc.length > 1);
}

const round = (x) => Math.round(x * 1000) / 1000;
const key = (p) => `${round(p.lng)},${round(p.lat)}`;

//alle plaatomtrekken als ketens van unieke lijnstukken: een stuk dat al (in welke richting ook)
//voorkwam vervalt, en wat overblijft wordt in bestandsvolgorde aaneengeregen waar het aansluit
export function uniqueChains(plates) {
    const seen = new Set();
    const chains = [];
    let chain = null;

    for (const plate of plates) {
        chain = null;
        const pts = plate.points;
        for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1], b = pts[i];
            const ka = key(a), kb = key(b);
            if (ka === kb) continue;
            const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
            if (seen.has(id)) { chain = null; continue; }
            seen.add(id);
            if (chain && key(chain[chain.length - 1]) === ka) chain.push(b);
            else { chain = [a, b]; chains.push(chain); }
        }
    }
    return chains;
}

//afstand in "graden" van punt p tot lijnstuk ab, met de lengte geschaald op de breedte
function distToSegment(p, a, b) {
    const k = Math.cos((p.lat * Math.PI) / 180);
    const ax = a.lng * k, ay = a.lat, bx = b.lng * k, by = b.lat, px = p.lng * k, py = p.lat;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
    const x = ax + t * dx - px, y = ay + t * dy - py;
    return Math.sqrt(x * x + y * y);
}

//naar welke kant (in de looprichting a -> b) de overrijdende plaat van een subductiestap ligt,
//als eenheidsvector in het geschaalde vlak
function overridingNormal(step) {
    const k = Math.cos(((step.a.lat + step.b.lat) / 2 * Math.PI) / 180);
    const dx = (step.b.lng - step.a.lng) * k, dy = step.b.lat - step.a.lat;
    const len = Math.hypot(dx, dy) || 1;
    //links van (dx, dy) is (-dy, dx) in een vlak met noord omhoog
    const sign = step.over === 'left' ? 1 : -1;
    return { x: (-dy / len) * sign, y: (dx / len) * sign };
}

//Een grof raster op de Bird-stappen zodat het zoeken niet 12.000 x 5.800 afstanden kost
function stepIndex(steps, cell) {
    const grid = new Map();
    const put = (cx, cy, s) => {
        const k = `${cx},${cy}`;
        if (!grid.has(k)) grid.set(k, []);
        grid.get(k).push(s);
    };
    for (const s of steps) {
        const xs = [Math.floor(s.a.lng / cell), Math.floor(s.b.lng / cell)];
        const ys = [Math.floor(s.a.lat / cell), Math.floor(s.b.lat / cell)];
        for (let x = Math.min(...xs); x <= Math.max(...xs); x++)
            for (let y = Math.min(...ys); y <= Math.max(...ys); y++) put(x, y, s);
    }
    return (p) => {
        const cx = Math.floor(p.lng / cell), cy = Math.floor(p.lat / cell);
        const out = [];
        for (let x = cx - 1; x <= cx + 1; x++)
            for (let y = cy - 1; y <= cy + 1; y++) out.push(...(grid.get(`${x},${y}`) || []));
        return out;
    };
}

//classificeert een lijnstuk a -> b naar de dichtstbijzijnde Bird-stap binnen de tolerantie;
//{ type, teeth } met teeth de kant van de overrijdende plaat in de looprichting a -> b
export function classifier(steps, tolerance = 0.25) {
    const near = stepIndex(steps, 1);
    return (a, b) => {
        const mid = { lng: (a.lng + b.lng) / 2, lat: (a.lat + b.lat) / 2 };
        let best = null, bestD = tolerance;
        for (const s of near(mid)) {
            const d = distToSegment(mid, s.a, s.b);
            if (d < bestD) { bestD = d; best = s; }
        }
        if (!best) return { type: 'boundary', teeth: null };
        if (best.type !== 'subduction' || !best.over) return { type: best.type, teeth: null };

        const n = overridingNormal(best);
        const k = Math.cos((mid.lat * Math.PI) / 180);
        const dx = (b.lng - a.lng) * k, dy = b.lat - a.lat;
        //links van a -> b is (-dy, dx); wijst de overrijdende normaal die kant op, dan de tandjes links
        const teeth = -dy * n.x + dx * n.y > 0 ? 'left' : 'right';
        return { type: 'subduction', teeth };
    };
}

//een keten in aaneengesloten runs van gelijk type en gelijke tandkant
export function splitByClass(points, classify) {
    const runs = [];
    let run = null;
    for (let i = 1; i < points.length; i++) {
        const c = classify(points[i - 1], points[i]);
        if (run && run.type === c.type && run.teeth === c.teeth) run.points.push(points[i]);
        else { run = { ...c, points: [points[i - 1], points[i]] }; runs.push(run); }
    }
    return runs;
}

//één LineString per run; coördinaten op drie decimalen (ruim 100 m, meer heeft de kaart niet).
//Zonder steps krijgt alles type 'boundary'
export function toGeoJson(plates, steps = []) {
    const classify = steps.length ? classifier(steps) : () => ({ type: 'boundary', teeth: null });
    const features = [];
    for (const chain of uniqueChains(plates)) {
        for (const piece of splitAtAntimeridian(chain)) {
            for (const run of splitByClass(piece, classify)) {
                const properties = { type: run.type };
                if (run.teeth) properties.teeth = run.teeth;
                features.push({
                    type: 'Feature',
                    properties,
                    geometry: { type: 'LineString', coordinates: run.points.map((p) => [round(p.lng), round(p.lat)]) },
                });
            }
        }
    }
    return { type: 'FeatureCollection', features };
}
