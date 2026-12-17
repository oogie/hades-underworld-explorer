// De Sink-interface: het enige contract tussen parser en backends.
//
// Afspraken die elke Sink mag aannemen:
//  - alle coordinaten in PostScript-punten, CTM al toegepast, y omhoog
//  - alle kleuren als gepakte 24-bit RGB (0xRRGGBB)
//  - `onColour` / `onLineWidth` / `onFont` vuren alleen bij een echte wisseling
//  - de arrays van onFillPath/onStrokePath zijn geleend: een Sink die ze bewaart, kopieert ze
//  - vulregel is non-zero winding (P gebruikt nooit eofill)

/** @typedef {object} Sink */

/**
 * Stijl-poort: houdt kleur, lijndikte en font vast en geeft ze pas door
 * vlak voordat er werkelijk iets geverfd wordt.
 *
 * Zonder deze poort zou elke `stroke` op een pad dat niets oplevert (P schrijft
 * rijen `x y m` + `s`) toch een SET_LINEWIDTH achterlaten, en elke
 * `cN`-aanroep een SET_RGB.
 *
 * Zowel de VM als het snelle pad schrijven door deze poort, zodat beide
 * dezelfde uitvoer geven.
 */
export class StyleGate {
  constructor(sink) {
    this.sink = sink;
    this.rgb = -1; this.lw = -1; this.fontKey = null;
    this.wantRgb = 0x000000;
    this.wantLw = -1;
    this.wantFamily = ''; this.wantSize = 0; this.wantExp = 1;
  }

  setColour(rgb) { this.wantRgb = rgb; }
  setLineWidth(w) { this.wantLw = w; }
  setFont(family, size, expansion) {
    this.wantFamily = family; this.wantSize = size; this.wantExp = expansion;
  }

  flush(needLw, needFont) {
    if (this.wantRgb !== this.rgb) { this.rgb = this.wantRgb; this.sink.onColour(this.rgb); }
    if (needLw && this.wantLw !== this.lw) { this.lw = this.wantLw; this.sink.onLineWidth(this.lw); }
    if (needFont) {
      const key = `${this.wantFamily}|${this.wantSize}|${this.wantExp}`;
      if (key !== this.fontKey) {
        this.fontKey = key;
        this.sink.onFont(this.wantFamily, this.wantSize, this.wantExp);
      }
    }
  }

  onBegin(info) { this.sink.onBegin(info); }
  onEnd() { this.sink.onEnd(); }
  onColour(rgb) { this.setColour(rgb); }
  onLineWidth(w) { this.setLineWidth(w); }
  onFont(f, s, e) { this.setFont(f, s, e); }

  onFillTriangle(x1, y1, x2, y2, x3, y3) {
    this.flush(false, false);
    this.sink.onFillTriangle(x1, y1, x2, y2, x3, y3);
  }
  onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4) {
    this.flush(false, false);
    this.sink.onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4);
  }
  onFillDisc(cx, cy, r) { this.flush(false, false); this.sink.onFillDisc(cx, cy, r); }
  onFillRect(x, y, w, h) { this.flush(false, false); this.sink.onFillRect(x, y, w, h); }
  onFillPath(xy, brk, n, ns, closed) { this.flush(false, false); this.sink.onFillPath(xy, brk, n, ns, closed); }
  onStrokePath(xy, brk, n, ns, closed) { this.flush(true, false); this.sink.onStrokePath(xy, brk, n, ns, closed); }
  onText(x, y, a, s, str, mode) {
    this.flush(mode === 1, true);
    this.sink.onText(x, y, a, s, str, mode);
  }
}

export class NullSink {
  onBegin() {}
  onColour() {}
  onLineWidth() {}
  onFont() {}
  onFillTriangle() {}
  onFillQuad() {}
  onFillDisc() {}
  onFillRect() {}
  onFillPath() {}
  onStrokePath() {}
  onText() {}
  onEnd() {}
}

/** Telt records per soort, de goedkoopste manier om een bestand te profileren. */
export class CountingSink extends NullSink {
  constructor() {
    super();
    this.counts = {
      colour: 0, lineWidth: 0, font: 0, triangle: 0, quad: 0,
      disc: 0, rect: 0, fillPath: 0, strokePath: 0, text: 0,
      pathPoints: 0, subpaths: 0,
    };
    this.colours = new Set();
  }
  onColour(rgb) { this.counts.colour++; this.colours.add(rgb); }
  onLineWidth() { this.counts.lineWidth++; }
  onFont() { this.counts.font++; }
  onFillTriangle() { this.counts.triangle++; }
  onFillQuad() { this.counts.quad++; }
  onFillDisc() { this.counts.disc++; }
  onFillRect() { this.counts.rect++; }
  onFillPath(xy, brk, nPts, nSub) { this.counts.fillPath++; this.counts.pathPoints += nPts; this.counts.subpaths += nSub; }
  onStrokePath(xy, brk, nPts, nSub) { this.counts.strokePath++; this.counts.pathPoints += nPts; this.counts.subpaths += nSub; }
  onText() { this.counts.text++; }
}

/** Neemt elke aanroep letterlijk op. Voor tests. */
export class RecordingSink extends NullSink {
  constructor() { super(); this.calls = []; }
  onBegin(info) { this.calls.push(['begin', info]); }
  onColour(rgb) { this.calls.push(['colour', rgb]); }
  onLineWidth(w) { this.calls.push(['lineWidth', w]); }
  onFont(family, size, exp) { this.calls.push(['font', family, size, exp]); }
  onFillTriangle(...a) { this.calls.push(['tri', ...a]); }
  onFillQuad(...a) { this.calls.push(['quad', ...a]); }
  onFillDisc(...a) { this.calls.push(['disc', ...a]); }
  onFillRect(...a) { this.calls.push(['rect', ...a]); }
  onFillPath(xy, brk, nPts, nSub) { this.calls.push(['fillPath', Array.from(xy.subarray(0, nPts * 2)), Array.from(brk.subarray(0, nSub))]); }
  onStrokePath(xy, brk, nPts, nSub) { this.calls.push(['strokePath', Array.from(xy.subarray(0, nPts * 2)), Array.from(brk.subarray(0, nSub))]); }
  onText(...a) { this.calls.push(['text', ...a]); }
  onEnd() { this.calls.push(['end']); }

  ops(kind) { return this.calls.filter((c) => c[0] === kind); }
}
