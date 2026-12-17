// Symbolen langs een lijn in schermpixels: posities op vaste afstand (zodat inzoomen meer
// symbolen oplevert, niet grotere) en een parallel verschoven lijn. Zuivere meetkunde in het
// vlak met y omlaag, zoals Leaflets layer points; de tekenlaag staat in workbench/plate_boundaries.js.

//posities om de `spacing` px langs de lijn, de eerste op `phase` px; elk met de eenheidsrichting
//(ux, uy) van het lijnstuk waarop hij ligt
export function alongLine(points, spacing, phase = spacing / 2) {
    const out = [];
    let next = phase;
    let walked = 0;
    for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        if (len === 0) continue;
        const ux = dx / len, uy = dy / len;
        while (next <= walked + len) {
            const t = next - walked;
            out.push({ x: a.x + ux * t, y: a.y + uy * t, ux, uy });
            next += spacing;
        }
        walked += len;
    }
    return out;
}

//de lijn `d` px opzij geschoven; d > 0 naar rechts van de looprichting (met y omlaag is dat
//(-uy, ux)). Op de knikken de gemiddelde normaal, met de verstek-lengte begrensd zodat een scherpe
//hoek geen uitschieter geeft
export function offsetLine(points, d) {
    const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
    if (pts.length < 2) return [];

    const normals = [];
    for (let i = 1; i < pts.length; i++) {
        const dx = pts[i].x - pts[i - 1].x, dy = pts[i].y - pts[i - 1].y;
        const len = Math.hypot(dx, dy);
        normals.push({ x: -dy / len, y: dx / len });
    }

    return pts.map((p, i) => {
        const n1 = normals[Math.max(0, i - 1)], n2 = normals[Math.min(normals.length - 1, i)];
        let nx = n1.x + n2.x, ny = n1.y + n2.y;
        const len = Math.hypot(nx, ny);
        if (len < 1e-9) { nx = n1.x; ny = n1.y; }
        else {
            //verstek: 1/cos(halve hoek), begrensd op 2
            const cosHalf = Math.max(0.5, len / 2);
            nx = (nx / len) / cosHalf; ny = (ny / len) / cosHalf;
        }
        return { x: p.x + nx * d, y: p.y + ny * d };
    });
}

//SVG-pad van gevulde driehoekjes met de basis op de lijn en de punt naar `side` ('left' of
//'right' van de looprichting); `base` en `height` in px
export function teethPath(points, { spacing = 14, base = 7, height = 6, side = 'right' }) {
    let d = '';
    for (const p of alongLine(points, spacing)) {
        const sx = side === 'right' ? -p.uy : p.uy;
        const sy = side === 'right' ? p.ux : -p.ux;
        const hx = p.ux * base / 2, hy = p.uy * base / 2;
        d += `M${r(p.x - hx)} ${r(p.y - hy)}L${r(p.x + hx)} ${r(p.y + hy)}L${r(p.x + sx * height)} ${r(p.y + sy * height)}Z`;
    }
    return d;
}

//SVG-pad van een lijn
export function linePath(points) {
    return points.length < 2 ? '' : 'M' + points.map((p) => `${r(p.x)} ${r(p.y)}`).join('L');
}

const r = (x) => Math.round(x * 10) / 10;
