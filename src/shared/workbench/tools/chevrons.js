// Kleine carets (>) langs een lijn op het scherm, met de punt in de looprichting van de lijn. Zuivere
// beeldpuntmeetkunde zonder Leaflet, zodat het in Node te toetsen is; map_tool.js doet de projectie.

//om de `spacing` beeldpunten een caret, symmetrisch verdeeld over de lengte; een korte lijn krijgt er
//één in het midden, een lijn korter dan `size` geen
const DEFAULTS = { spacing: 40, size: 5, halfAngle: 40 };

//points: [{x, y}] van één aaneengesloten lijn. Geeft per caret [been, punt, been].
export function chevronsAlong(points, options = {}) {
    const { spacing, size, halfAngle } = { ...DEFAULTS, ...options };
    const cum = [0];
    for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distance(points[i - 1], points[i]));
    const total = cum[cum.length - 1];
    if (total < size) return [];

    const n = Math.max(1, Math.floor(total / spacing));
    const first = (total - (n - 1) * spacing) / 2;
    const out = [];
    for (let k = 0; k < n; k++) out.push(chevronAt(points, cum, first + k * spacing, size, halfAngle));
    return out;
}

//de caret op afstand d langs de lijn: punt op de lijn, de benen tegen de richting in
function chevronAt(points, cum, d, size, halfAngle) {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const a = points[i - 1];
    const b = points[i];
    const seg = cum[i] - cum[i - 1];
    const t = seg ? (d - cum[i - 1]) / seg : 0;
    const dir = seg ? { x: (b.x - a.x) / seg, y: (b.y - a.y) / seg } : { x: 1, y: 0 };
    const tip = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };

    const rad = halfAngle * Math.PI / 180;
    const back = { x: -dir.x * Math.cos(rad), y: -dir.y * Math.cos(rad) };
    const side = { x: -dir.y * Math.sin(rad), y: dir.x * Math.sin(rad) };
    return [
        { x: tip.x + (back.x + side.x) * size, y: tip.y + (back.y + side.y) * size },
        tip,
        { x: tip.x + (back.x - side.x) * size, y: tip.y + (back.y - side.y) * size },
    ];
}

function distance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
}
