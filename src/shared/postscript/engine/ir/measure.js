// Bounding box en crop.
//
// De crop volgt het gedrag van `convert -trim` op een gerasterde pagina:
//  1. er wordt gerenderd op een pagina van 612x792 pt en alles daarbuiten valt
//     weg. Sommige plots hebben inkt ver buiten de pagina (tot y = 1487 pt); de
//     paginarechthoek vangt dat op zonder heuristiek.
//  2. verf in de achtergrondkleur telt als achtergrond. P verft delen van de
//     pagina wit (`c1`); een geometrische box geeft dus alleen dezelfde uitsnede
//     als kleur == page.background wordt uitgesloten.

import { replay } from './replay.js';
import { toBase14 } from '../render/fonts.js';
import { stringWidth, verticalExtent } from '../render/text_metrics.js';

export function emptyBox() {
  return { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
}

export function isEmptyBox(b) { return !(b.x1 > b.x0 && b.y1 > b.y0); }

export function extend(b, x, y) {
  if (x < b.x0) b.x0 = x;
  if (y < b.y0) b.y0 = y;
  if (x > b.x1) b.x1 = x;
  if (y > b.y1) b.y1 = y;
}

export function intersect(a, b) {
  return {
    x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1),
  };
}

export function padBox(b, pad) {
  return pad ? { x0: b.x0 - pad, y0: b.y0 - pad, x1: b.x1 + pad, y1: b.y1 + pad } : { ...b };
}

export function boxWidth(b) { return b.x1 - b.x0; }
export function boxHeight(b) { return b.y1 - b.y0; }

/**
 * De meting als Sink.
 *
 * Elke primitief krijgt eerst zijn eigen box, en die wordt op de pagina
 * gesneden voordat hij in de inkt-box wordt opgenomen. Een driehoek op
 * (40000, 40000) valt zo weg, net als bij een rasterdevice. Eerst samenvoegen
 * en dan snijden zou de volledige pagina opleveren.
 *
 * Dit is een Sink en geen lus over de display list, zodat de streaming-modus
 * dezelfde box uitrekent zonder display list. `measure(dl)` is deze sink
 * achter `replay()`.
 */
export class MeasureSink {
  /** @param {{background?: number, page?: object, fontSubstitution?: object, text?: string}} [opts] */
  constructor(opts = {}) {
    this.background = opts.background === undefined ? 0xffffff : opts.background;
    this.page = opts.page || null;
    this.fontSubstitution = opts.fontSubstitution;
    // `text: 'skip'` bepaalt ook de meting, zie onText.
    this.text = opts.text || 'render';

    this.geomBox = emptyBox();
    this.inkBox = emptyBox();
    this.inkBoxClipped = emptyBox();

    this.rgb = 0x000000;
    this.lw = 0;
    this.fontBase14 = 'Times-Roman';
    this.fontExpansion = 1;

    // Box van de primitief die op dit moment gemeten wordt.
    this.bx0 = Infinity; this.by0 = Infinity;
    this.bx1 = -Infinity; this.by1 = -Infinity;
  }

  pt(x, y) {
    if (x < this.bx0) this.bx0 = x;
    if (y < this.by0) this.by0 = y;
    if (x > this.bx1) this.bx1 = x;
    if (y > this.by1) this.by1 = y;
  }

  flush() {
    const { bx0, by0, bx1, by1 } = this;
    if (!(bx1 >= bx0)) return;
    extend(this.geomBox, bx0, by0); extend(this.geomBox, bx1, by1);
    if (this.rgb !== this.background) {
      extend(this.inkBox, bx0, by0); extend(this.inkBox, bx1, by1);
      let cx0 = bx0, cy0 = by0, cx1 = bx1, cy1 = by1;
      const page = this.page;
      if (page !== null) {
        cx0 = Math.max(cx0, page.x0); cy0 = Math.max(cy0, page.y0);
        cx1 = Math.min(cx1, page.x1); cy1 = Math.min(cy1, page.y1);
      }
      if (cx1 >= cx0 && cy1 >= cy0) {
        extend(this.inkBoxClipped, cx0, cy0); extend(this.inkBoxClipped, cx1, cy1);
      }
    }
    this.bx0 = Infinity; this.by0 = Infinity;
    this.bx1 = -Infinity; this.by1 = -Infinity;
  }

  onBegin() {}
  onEnd() {}
  onColour(rgb) { this.rgb = rgb; }
  onLineWidth(w) { this.lw = w; }
  onFont(family, size, expansion) {
    this.fontBase14 = toBase14(family, this.fontSubstitution);
    this.fontExpansion = expansion;
  }

  onFillTriangle(x1, y1, x2, y2, x3, y3) {
    this.pt(x1, y1); this.pt(x2, y2); this.pt(x3, y3);
    this.flush();
  }

  onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4) {
    this.pt(x1, y1); this.pt(x2, y2); this.pt(x3, y3); this.pt(x4, y4);
    this.flush();
  }

  onFillDisc(cx, cy, r) {
    this.pt(cx - r, cy - r); this.pt(cx + r, cy + r);
    this.flush();
  }

  onFillRect(x, y, w, h) {
    this.pt(x, y); this.pt(x + w, y + h);
    this.flush();
  }

  onFillPath(xy, brk, nPts, nSub) { this.pathBox(xy, brk, nPts, nSub, 0); }

  onStrokePath(xy, brk, nPts, nSub) { this.pathBox(xy, brk, nPts, nSub, this.lw / 2); }

  // Per subpad afronden: een polylijn met een uitschietend segment mag niet de
  // hele rest meesleuren.
  pathBox(xy, brk, nPts, nSub, half) {
    for (let s = 0; s < nSub; s++) {
      const a = brk[s];
      const b = s + 1 < nSub ? brk[s + 1] : nPts;
      for (let k = a; k < b; k++) {
        const x = xy[k * 2], y = xy[k * 2 + 1];
        if (half) { this.pt(x - half, y - half); this.pt(x + half, y + half); }
        else this.pt(x, y);
      }
      this.flush();
    }
  }

  onText(x, y, angle, size, str, mode) {
    // Slaat de renderer de tekst over, dan wordt hij ook niet gemeten:
    // `crop: 'ink'` belooft de uitsnede om de inkt in de uitvoer, en `blank`
    // of er inkt in staat.
    if (this.text === 'skip') return;
    // Verankerde tekstbox uit echte AFM-metrieken (zie render/text_metrics.js),
    // om het anker gedraaid. `charpath` wordt gestroket, dus daar komt de halve
    // lijndikte aan alle kanten bij.
    const pad = mode === 1 ? this.lw / 2 : 0;
    const v = verticalExtent(this.fontBase14, size);
    const w = stringWidth(this.fontBase14, str, size, this.fontExpansion) + pad;
    const asc = v.ascent + pad;
    const desc = v.descent + pad;
    const rad = (angle * Math.PI) / 180;
    const ca = Math.cos(rad), sa = Math.sin(rad);
    for (const [dx, dy] of [[-pad, -desc], [w, -desc], [w, asc], [-pad, asc]]) {
      this.pt(x + dx * ca - dy * sa, y + dx * sa + dy * ca);
    }
    this.flush();
  }

  /** @returns {{geomBox, inkBox, inkBoxClipped}} */
  boxes() {
    return { geomBox: this.geomBox, inkBox: this.inkBox, inkBoxClipped: this.inkBoxClipped };
  }
}

/**
 * Loopt de display list één keer door en levert de boxen.
 *
 * @param {import('./display_list.js').DisplayList} dl
 * @param {{background?: number, page?: object}} [opts]
 * @returns {{geomBox, inkBox, inkBoxClipped}}
 */
export function measure(dl, opts = {}) {
  const sink = new MeasureSink(opts);
  replay(dl, sink);
  return sink.boxes();
}

/** De meet-opties die uit een genormaliseerd options-object volgen. */
export function measureOptions(options) {
  return {
    background: options.page.background,
    page: { x0: 0, y0: 0, x1: options.page.widthPt, y1: options.page.heightPt },
    fontSubstitution: options.fontSubstitution,
    text: options.text,
  };
}

/**
 * Zet de `crop`-optie om in een concrete rechthoek in PostScript-punten.
 *
 * 'ink'        (default) geometrische inkt-box, kleur != achtergrond, doorsneden
 *              met de pagina, reproduceert `convert -trim`
 * 'page'       de volle pagina; volledig deterministisch, geen meet-pass
 * 'unclipped'  inkt-box zonder paginaclip
 * {x,y,w,h}    expliciet
 */
export function resolveCrop(dl, options) {
  const fixed = cropWithoutMeasure(options);
  if (fixed) return fixed;
  return cropFromBoxes(measure(dl, measureOptions(options)), options);
}

/**
 * De crop voor zover die zonder meetpass vaststaat: `page` en een expliciete
 * rechthoek. Levert `null` als er wel gemeten moet worden.
 *
 * Hiermee bepaalt de streaming-modus of de eerste pass kan vervallen.
 */
export function cropWithoutMeasure(options) {
  const page = options.page;
  const pageBox = { x0: 0, y0: 0, x1: page.widthPt, y1: page.heightPt };
  const crop = options.crop;
  if (crop && typeof crop === 'object') {
    return { box: { x0: crop.x, y0: crop.y, x1: crop.x + crop.w, y1: crop.y + crop.h }, pageBox, empty: false };
  }
  if (crop === 'page') return { box: pageBox, pageBox, empty: false };
  return null;
}

/** De staart van resolveCrop: gemeten boxen -> croprechthoek. */
export function cropFromBoxes(boxes, options) {
  const page = options.page;
  const pageBox = { x0: 0, y0: 0, x1: page.widthPt, y1: page.heightPt };
  const crop = options.crop;
  const { geomBox, inkBox, inkBoxClipped } = boxes;
  let box = crop === 'unclipped' ? inkBox : inkBoxClipped;
  let empty = isEmptyBox(box);
  if (empty) {
    // Niets geverfd dat van de achtergrond verschilt. Val terug op de geometrie
    // zodat een volledig witte plot niet in een 0x0 canvas eindigt.
    box = crop === 'unclipped' ? geomBox : intersect(geomBox, pageBox);
    empty = isEmptyBox(box);
  }
  if (empty) return { box: pageBox, pageBox, empty: true };
  return { box: padBox(box, options.pad || 0), pageBox, empty: false, geomBox, inkBox };
}

/** Pixelbox in de conventie van `convert -trim … info:` (oorsprong linksboven). */
export function boxToPixels(box, pageBox, dpi) {
  const s = dpi / 72;
  return {
    w: Math.max(1, Math.round(boxWidth(box) * s)),
    h: Math.max(1, Math.round(boxHeight(box) * s)),
    x: Math.round((box.x0 - pageBox.x0) * s),
    y: Math.round((pageBox.y1 - box.y1) * s),
  };
}
