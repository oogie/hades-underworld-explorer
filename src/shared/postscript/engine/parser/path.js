// Padbuffer met echte PostScript-subpad-semantiek.
//
// Het pad wordt getrouw geëmuleerd, zodat de eigenaardigheden van P's uitvoer
// vanzelf goed gaan: `d` en `rfill` doen geen `newpath`, dus een openstaand pad
// telt mee in hun fill.
//
// Canonicalisatie gebeurt alleen in `emitFill`/`emitStroke`. Daardoor geven het
// snelle pad en de volledige VM dezelfde display list.

import { growFloat32, growUint32, growUint8 } from '../util/bytes.js';

export const SUB_POLY = 0;
export const SUB_CIRCLE = 1;

export const CAP_BUTT = 0;
export const CAP_ROUND = 1;
export const CAP_SQUARE = 2;

// Aantal segmenten waarin een cirkel wordt opgedeeld als hij niet als schijf
// kan worden uitgegeven (niet-conforme CTM, of samen met andere subpaden).
const CIRCLE_SEGMENTS = 64;

export class PathBuffer {
  constructor() {
    this.xy = new Float32Array(4096);
    this.n = 0;                                  // aantal punten
    this.brk = new Uint32Array(256);             // startindex per subpad
    this.kind = new Uint8Array(256);
    this.closed = new Uint8Array(256);
    this.circ = new Float32Array(256 * 3);       // cx, cy, r per subpad
    this.nSub = 0;
    this.hasCurrent = false;
    this.cx = 0;                                 // huidig punt, device-ruimte
    this.cy = 0;
    this.startX = 0;                             // begin van het huidige subpad
    this.startY = 0;
  }

  reset() {
    this.n = 0;
    this.nSub = 0;
    this.hasCurrent = false;
  }

  get isEmpty() { return this.nSub === 0; }

  ensureSub(extra) {
    if (this.nSub + extra <= this.brk.length) return;
    const need = this.nSub + extra;
    this.brk = growUint32(this.brk, need);
    this.kind = growUint8(this.kind, need);
    this.closed = growUint8(this.closed, need);
    const circ = new Float32Array(this.brk.length * 3);
    circ.set(this.circ.subarray(0, this.nSub * 3));
    this.circ = circ;
  }

  pushPoint(x, y) {
    this.xy = growFloat32(this.xy, (this.n + 1) * 2);
    this.xy[this.n * 2] = x;
    this.xy[this.n * 2 + 1] = y;
    this.n++;
  }

  moveTo(x, y) {
    // PLRM: staat het pad al op een los moveto-punt, dan vervangt de nieuwe
    // moveto dat punt. P's duplicaatonderdrukking levert rijen `x y m` op;
    // zonder deze regel zou elke rij een extra stip stroken.
    if (this.nSub > 0 &&
        this.kind[this.nSub - 1] === SUB_POLY &&
        this.closed[this.nSub - 1] === 0 &&
        this.n - this.brk[this.nSub - 1] === 1) {
      this.n = this.brk[this.nSub - 1];
      this.nSub--;
    }
    this.ensureSub(1);
    this.brk[this.nSub] = this.n;
    this.kind[this.nSub] = SUB_POLY;
    this.closed[this.nSub] = 0;
    this.nSub++;
    this.pushPoint(x, y);
    this.cx = x; this.cy = y;
    this.startX = x; this.startY = y;
    this.hasCurrent = true;
  }

  lineTo(x, y) {
    // `lineto` zonder huidig punt is in PostScript een fout; P doet dat niet,
    // maar een tolerante lezing (impliciete moveto) is veiliger dan crashen.
    if (!this.hasCurrent) { this.moveTo(x, y); return; }
    if (this.kind[this.nSub - 1] === SUB_CIRCLE) { this.moveTo(x, y); return; }
    this.pushPoint(x, y);
    this.cx = x; this.cy = y;
  }

  closePath() {
    if (this.nSub === 0) return;
    this.closed[this.nSub - 1] = 1;
    // Het huidige punt keert terug naar het begin van het subpad.
    this.cx = this.startX;
    this.cy = this.startY;
  }

  /**
   * Volledige cirkel in device-ruimte. `arc` in PostScript trekt eerst een lijn
   * van het huidige punt naar het startpunt van de boog; bij P's `/d` is het
   * huidige punt het middelpunt, en die radiale lijn heeft geen oppervlak.
   * Staat er verder niets in het subpad, dan is het exact een schijf.
   */
  circle(cx, cy, r) {
    const openSubpath =
      this.nSub > 0 &&
      this.kind[this.nSub - 1] === SUB_POLY &&
      this.n - this.brk[this.nSub - 1] === 1;
    if (openSubpath) {
      // Het losse moveto-punt vervangen door de cirkel.
      this.n = this.brk[this.nSub - 1];
      this.nSub--;
    }
    this.ensureSub(1);
    const s = this.nSub;
    this.brk[s] = this.n;
    this.kind[s] = SUB_CIRCLE;
    this.closed[s] = 1;
    this.circ[s * 3] = cx;
    this.circ[s * 3 + 1] = cy;
    this.circ[s * 3 + 2] = r;
    this.nSub++;
    // Eén ankerpunt zodat brk[] monotoon blijft en punt-tellingen kloppen.
    this.pushPoint(cx + r, cy);
    this.cx = cx + r; this.cy = cy;
    this.startX = cx + r; this.startY = cy;
    this.hasCurrent = true;
  }

  subPointCount(s) {
    const a = this.brk[s];
    const b = s + 1 < this.nSub ? this.brk[s + 1] : this.n;
    return b - a;
  }

  // --- uitgifte -------------------------------------------------------------

  /** Canonieke fill-uitgifte. Roept precies één sink-methode aan, of geen. */
  emitFill(sink) {
    if (this.nSub === 0) return;

    if (this.nSub === 1) {
      if (this.kind[0] === SUB_CIRCLE) {
        sink.onFillDisc(this.circ[0], this.circ[1], this.circ[2]);
        return;
      }
      const n = this.n;
      if (n < 3) return;                          // geen oppervlak
      const xy = this.xy;
      if (n === 3) {
        sink.onFillTriangle(xy[0], xy[1], xy[2], xy[3], xy[4], xy[5]);
        return;
      }
      if (n === 4) {
        const r = rectOf(xy);
        if (r !== null) { sink.onFillRect(r[0], r[1], r[2], r[3]); return; }
        sink.onFillQuad(xy[0], xy[1], xy[2], xy[3], xy[4], xy[5], xy[6], xy[7]);
        return;
      }
    }
    const flat = this.flatten();
    if (flat.nPts < 3) return;
    sink.onFillPath(flat.xy, flat.brk, flat.nPts, flat.nSub, flat.closed);
  }

  /**
   * Canonieke stroke-uitgifte.
   *
   * Ontaarde subpaden volgen de PLRM-regel, zoals het rasterdevice van
   * Ghostscript die toepast:
   *
   *   100 700 moveto stroke                -> niets
   *   100 700 moveto 100 700 lineto stroke -> ronde dop
   *   400 700 moveto closepath stroke      -> ronde dop
   *
   * Een dop verschijnt dus alleen bij >= 2 samenvallende punten of bij een
   * gesloten eenpuntspad, en alleen bij ronde uiteinden. De rijen `x y m` + `s`
   * die P uitschrijft tekenen niets.
   *
   * Een dop wordt als schijf uitgegeven en niet als nulsegment: SVG, PDF en
   * Canvas gaan elk anders om met subpaden van lengte nul.
   */
  emitStroke(sink, lineWidthPt, lineCap) {
    if (this.nSub === 0) return;
    const degenerate = new Uint8Array(this.nSub);
    let nDegenerate = 0;
    let nDot = 0;
    for (let s = 0; s < this.nSub; s++) {
      if (this.kind[s] === SUB_CIRCLE) continue;
      if (!this.isDegenerate(s)) continue;
      nDegenerate++;
      const paints = this.closed[s] === 1 || this.subPointCount(s) >= 2;
      degenerate[s] = paints ? 2 : 1;                 // 2 = ontaard en zichtbaar
      if (paints) nDot++;
    }

    if (nDot > 0 && lineCap === CAP_ROUND && lineWidthPt > 0) {
      const r = lineWidthPt / 2;
      for (let s = 0; s < this.nSub; s++) {
        if (degenerate[s] !== 2) continue;
        const a = this.brk[s] * 2;
        sink.onFillDisc(this.xy[a], this.xy[a + 1], r);
      }
    }

    if (nDegenerate === this.nSub) return;

    const flat = this.flatten(degenerate);
    if (flat.nSub === 0) return;
    sink.onStrokePath(flat.xy, flat.brk, flat.nPts, flat.nSub, flat.closed);
  }

  isDegenerate(s) {
    const a = this.brk[s];
    const b = s + 1 < this.nSub ? this.brk[s + 1] : this.n;
    if (b - a <= 1) return true;
    const xy = this.xy;
    const x0 = xy[a * 2], y0 = xy[a * 2 + 1];
    for (let i = a + 1; i < b; i++) {
      if (xy[i * 2] !== x0 || xy[i * 2 + 1] !== y0) return false;
    }
    return true;
  }

  /**
   * Vlak de padbuffer uit tot polylijnen: cirkels worden veelhoeken, en
   * subpaden waarvan `skip[s]` gezet is vallen weg.
   */
  flatten(skip = null) {
    let nCircle = 0;
    for (let s = 0; s < this.nSub; s++) {
      if (skip && skip[s]) continue;
      if (this.kind[s] === SUB_CIRCLE) nCircle++;
    }
    if (nCircle === 0 && !skip) {
      return { xy: this.xy, brk: this.brk, closed: this.closed, nPts: this.n, nSub: this.nSub };
    }

    const out = new Float32Array((this.n + nCircle * CIRCLE_SEGMENTS) * 2);
    const brk = new Uint32Array(this.nSub);
    const closed = new Uint8Array(this.nSub);
    let p = 0, ns = 0;
    for (let s = 0; s < this.nSub; s++) {
      if (skip && skip[s]) continue;
      brk[ns] = p;
      closed[ns] = this.closed[s];
      if (this.kind[s] === SUB_CIRCLE) {
        const cx = this.circ[s * 3], cy = this.circ[s * 3 + 1], r = this.circ[s * 3 + 2];
        for (let k = 0; k < CIRCLE_SEGMENTS; k++) {
          const th = (2 * Math.PI * k) / CIRCLE_SEGMENTS;
          out[p * 2] = cx + r * Math.cos(th);
          out[p * 2 + 1] = cy + r * Math.sin(th);
          p++;
        }
        closed[ns] = 1;
      } else {
        const a = this.brk[s];
        const b = s + 1 < this.nSub ? this.brk[s + 1] : this.n;
        for (let i = a; i < b; i++) {
          out[p * 2] = this.xy[i * 2];
          out[p * 2 + 1] = this.xy[i * 2 + 1];
          p++;
        }
      }
      ns++;
    }
    return { xy: out, brk, closed, nPts: p, nSub: ns };
  }
}

/**
 * Herkent een asgerichte rechthoek in vier punten en normaliseert naar
 * [x, y, w, h] met w, h > 0. Geeft null bij elke andere vierhoek.
 */
export function rectOf(xy) {
  const x0 = xy[0], y0 = xy[1], x1 = xy[2], y1 = xy[3];
  const x2 = xy[4], y2 = xy[5], x3 = xy[6], y3 = xy[7];
  const vertFirst = x0 === x1 && y1 === y2 && x2 === x3 && y3 === y0;
  const horzFirst = y0 === y1 && x1 === x2 && y2 === y3 && x3 === x0;
  if (!vertFirst && !horzFirst) return null;
  const minX = Math.min(x0, x1, x2, x3), maxX = Math.max(x0, x1, x2, x3);
  const minY = Math.min(y0, y1, y2, y3), maxY = Math.max(y0, y1, y2, y3);
  const w = maxX - minX, h = maxY - minY;
  if (w === 0 || h === 0) return null;            // ontaard: geen rechthoek
  return [minX, minY, w, h];
}
