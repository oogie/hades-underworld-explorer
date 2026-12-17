// Canvas2D-backend. Sink -> een 2D-context.
//
// Rasteren gebeurt in de browser; er is geen eigen scanline-rasteriser. Dit
// bestand vertaalt het Sink-contract naar Canvas2D.
//
// Drie aandachtspunten:
//
//  1. De basis-CTM klapt y om, want canvas-y loopt omlaag en PostScript-y
//     omhoog. Tekst wordt daarom per string teruggeklapt, anders staat elk
//     label gespiegeld.
//  2. Aangrenzende driehoeken laten bij antialiasing een lichte naad zien. SVG
//     lost dat op met `shape-rendering="crispEdges"`; canvas kent dat niet.
//     Daarom wordt de vulling ook omlijnd met één apparaatpixel in dezelfde
//     kleur (`optimise.seamFix`).
//  3. Opeenvolgende primitieven van dezelfde kleur worden in één pad gebundeld,
//     want honderdduizenden losse `fill()`-aanroepen zijn de grootste
//     kostenpost. Bundelen kan alleen als de vulregel niet verandert: bij
//     non-zero winding heffen twee tegengesteld georiënteerde vlakken elkaar in
//     de overlap op. Daarom wordt de oriëntatie van elke driehoek en vierhoek
//     genormaliseerd, en worden vrije vulpaden niet gebundeld.

import { hexRgb } from '../parser/colours.js';
import { cssFont } from './fonts.js';

const KIND_NONE = 0;
const KIND_FILL = 1;
const KIND_STROKE = 2;

export class CanvasSink {
  /**
   * @param {CanvasRenderingContext2D} ctx
   * @param {{x0:number,y0:number,x1:number,y1:number}} box croprechthoek in punten
   * @param {object} options genormaliseerde opties
   * @param {{width:number,height:number}} [size] doelraster; standaard uit dpi
   */
  constructor(ctx, box, options, size = null) {
    this.ctx = ctx;
    this.box = box;
    this.opt = options;
    const dim = size || rasterSize(box, options.dpi);
    this.width = dim.width;
    this.height = dim.height;
    // Schaal exact op het doelraster in plaats van op dpi/72: de crop moet het
    // canvas tot op de pixel vullen. Het verschil is subpixel en anisotroop.
    this.sx = this.width / (box.x1 - box.x0);
    this.sy = this.height / (box.y1 - box.y0);
    this.hairline = 1 / Math.min(this.sx, this.sy);

    this.rgb = 0x000000;
    this.lineWidth = 1;
    this.font = { family: 'Times-Roman', size: 10, expansion: 1 };

    this.batch = KIND_NONE;
    this.batchRgb = -1;
    this.batchWidth = -1;
    this.grouping = options.optimise.groupByColour !== 'off';
    this.counts = { fills: 0, strokes: 0, text: 0, batches: 0 };
  }

  // --- bundeling -------------------------------------------------------------

  // Opent (of vervolgt) een bundel. Een wisseling van soort, kleur of lijndikte
  // sluit de lopende bundel eerst af; anders zou de nieuwe stijl met terugwerkende
  // kracht op alles gelden wat er al in het pad zit.
  begin(kind, width) {
    if (this.batch === kind && this.batchRgb === this.rgb &&
        (kind === KIND_FILL || this.batchWidth === width) && this.grouping) {
      return;
    }
    this.flush();
    this.ctx.beginPath();
    this.batch = kind;
    this.batchRgb = this.rgb;
    this.batchWidth = width;
  }

  flush() {
    if (this.batch === KIND_NONE) return;
    const ctx = this.ctx;
    const hex = hexRgb(this.batchRgb);
    if (this.batch === KIND_FILL) {
      ctx.fillStyle = hex;
      ctx.fill();
      if (this.opt.optimise.seamFix) {
        // Eén apparaatpixel breed, in dezelfde kleur: dekt precies de halve
        // pixel die de antialiasing aan weerszijden van de rand open laat.
        ctx.strokeStyle = hex;
        ctx.lineWidth = this.hairline;
        ctx.stroke();
      }
      this.counts.fills++;
    } else {
      ctx.strokeStyle = hex;
      ctx.lineWidth = this.batchWidth;
      ctx.stroke();
      this.counts.strokes++;
    }
    this.counts.batches++;
    this.batch = KIND_NONE;
  }

  // --- Sink ------------------------------------------------------------------

  onBegin() {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.opt.page.background !== null) {
      ctx.fillStyle = hexRgb(this.opt.page.background);
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      ctx.clearRect(0, 0, this.width, this.height);
    }
    // Van PostScript-punten naar apparaatpixels: schalen, y omklappen, en de
    // crop naar de oorsprong schuiven. Daarna komt elke coordinaat uit het
    // Sink-contract er ongewijzigd in.
    ctx.setTransform(this.sx, 0, 0, -this.sy, -this.box.x0 * this.sx, this.box.y1 * this.sy);
    ctx.lineCap = 'round';      // P zet `1 setlinecap`
    ctx.lineJoin = 'round';
  }

  onColour(rgb) { this.rgb = rgb; }

  onLineWidth(wPt) {
    // PostScript leest lijndikte 0 als "de dunst mogelijke lijn"; canvas tekent
    // er niets mee.
    this.lineWidth = wPt > 0 ? wPt : this.hairline;
  }

  onFont(family, size, expansion) { this.font = { family, size, expansion }; }

  onFillTriangle(x1, y1, x2, y2, x3, y3) {
    this.begin(KIND_FILL, 0);
    const ctx = this.ctx;
    // Oriëntatie normaliseren, zodat bundelen onder non-zero winding veilig is.
    if ((x2 - x1) * (y3 - y1) - (x3 - x1) * (y2 - y1) < 0) {
      ctx.moveTo(x1, y1); ctx.lineTo(x3, y3); ctx.lineTo(x2, y2);
    } else {
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3);
    }
    ctx.closePath();
  }

  onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4) {
    this.begin(KIND_FILL, 0);
    const ctx = this.ctx;
    const area = (x1 * y2 - x2 * y1) + (x2 * y3 - x3 * y2) + (x3 * y4 - x4 * y3) + (x4 * y1 - x1 * y4);
    ctx.moveTo(x1, y1);
    if (area < 0) { ctx.lineTo(x4, y4); ctx.lineTo(x3, y3); ctx.lineTo(x2, y2); }
    else { ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4); }
    ctx.closePath();
  }

  onFillRect(x, y, w, h) {
    this.begin(KIND_FILL, 0);
    // `rect()` loopt altijd met de klok mee in gebruikersruimte, vaste
    // oriëntatie, dus bundelveilig.
    this.ctx.rect(x, y, w, h);
  }

  onFillDisc(cx, cy, r) {
    this.begin(KIND_FILL, 0);
    const ctx = this.ctx;
    ctx.moveTo(cx + r, cy);
    // Met de klok mee in canvas-termen (`anticlockwise: false`), net als `rect()`
    // en de genormaliseerde driehoeken. De CTM is `(sx, 0, 0, -sy, …)`, dus
    // gebruikersruimte staat y-omhoog, en dan geldt:
    //
    //   rect(x,y,w,h)              -> (x,y),(x+w,y),(x+w,y+h),(x,y+h): positief
    //   arc(…, anticlockwise=true) -> hoek loopt af, van 0 naar -2pi: negatief
    //
    // De vlag gaat over de hoekrichting en verandert niet door de y-omklap. Twee
    // tegengestelde subpaden in één gebundelde `fill()` heffen elkaar onder
    // non-zero winding op.
    ctx.arc(cx, cy, r, 0, Math.PI * 2, false);
    ctx.closePath();
  }

  // Een vrij vulpad wordt niet gebundeld: de non-zero-regel over zo'n pad heeft
  // betekenis (zelfdoorsnijding, gaten), en die gaat verloren zodra er andere
  // subpaden bij komen. Deze vullingen krijgen een eigen fill().
  onFillPath(xy, brk, nPts, nSub, closed) {
    this.flush();
    this.ctx.beginPath();
    this.batch = KIND_FILL;
    this.batchRgb = this.rgb;
    this.emitPath(xy, brk, nPts, nSub, closed);
    this.flush();
  }

  onStrokePath(xy, brk, nPts, nSub, closed) {
    this.begin(KIND_STROKE, this.lineWidth);
    this.emitPath(xy, brk, nPts, nSub, closed);
  }

  emitPath(xy, brk, nPts, nSub, closed) {
    const ctx = this.ctx;
    for (let s = 0; s < nSub; s++) {
      const a = brk[s];
      const b = s + 1 < nSub ? brk[s + 1] : nPts;
      if (b - a === 0) continue;
      ctx.moveTo(xy[a * 2], xy[a * 2 + 1]);
      for (let i = a + 1; i < b; i++) ctx.lineTo(xy[i * 2], xy[i * 2 + 1]);
      if (closed && closed[s]) ctx.closePath();
    }
  }

  onText(x, y, angleDeg, sizePt, string, mode) {
    if (this.opt.text === 'skip') return;
    this.flush();
    const ctx = this.ctx;
    const f = cssFont(this.font.family, this.opt.fontSubstitution);
    const hex = hexRgb(this.rgb);

    ctx.save();
    ctx.translate(x, y);
    // De basis-CTM klapt y om; hier wordt teruggeklapt, anders staat de tekst
    // ondersteboven. Na deze scale is de lokale ruimte een zuivere vergroting
    // van apparaatruimte, dus een PostScript-hoek (tegen de klok in) wordt een
    // canvas-hoek met omgekeerd teken.
    ctx.scale(1, -1);
    if (Math.abs(angleDeg) > 1e-9) ctx.rotate(-angleDeg * Math.PI / 180);
    if (Math.abs(this.font.expansion - 1) > 1e-9) ctx.scale(this.font.expansion, 1);
    ctx.font = cssFontShorthand(f, sizePt);
    ctx.textBaseline = 'alphabetic';    // PostScript plaatst op de basislijn
    if (mode === 1) {
      ctx.strokeStyle = hex;
      ctx.lineWidth = this.lineWidth;
      ctx.strokeText(string, 0, 0);
    } else {
      ctx.fillStyle = hex;
      ctx.fillText(string, 0, 0);
    }
    ctx.restore();
    this.counts.text++;
  }

  onEnd() { this.flush(); }
}

/** CSS-shorthand in de voorgeschreven volgorde: style, weight, size, family. */
export function cssFontShorthand(f, sizePt) {
  let s = '';
  if (f.style !== 'normal') s += `${f.style} `;
  if (f.weight !== 'normal') s += `${f.weight} `;
  return `${s}${round4(sizePt)}px ${f.family}`;
}

function round4(v) { return Math.round(v * 10000) / 10000; }

/** Rasterafmeting in hele pixels, in dezelfde conventie als boxToPixels(). */
export function rasterSize(box, dpi) {
  const s = dpi / 72;
  return {
    width: Math.max(1, Math.round((box.x1 - box.x0) * s)),
    height: Math.max(1, Math.round((box.y1 - box.y0) * s)),
  };
}

/**
 * Vergroot de croprechthoek zodat het raster even afmetingen krijgt.
 *
 * H.264 bemonstert chroma op 4:2:0 en kan geen oneven breedte of hoogte aan.
 * De box groeit naar rechts en naar onderen met één pixel, zodat de schaal
 * exact dpi/72 blijft: er komt een strookje achtergrond bij in plaats van dat
 * het beeld wordt uitgerekt.
 */
export function evenRasterBox(box, dpi) {
  const s = dpi / 72;
  const { width, height } = rasterSize(box, dpi);
  const w = width + (width % 2);
  const h = height + (height % 2);
  if (w === width && h === height) return { box: { ...box }, width, height };
  return {
    box: { x0: box.x0, y0: box.y1 - h / s, x1: box.x0 + w / s, y1: box.y1 },
    width: w,
    height: h,
  };
}

/**
 * Maakt een rastercanvas via de platformadapter en levert sink plus context.
 * De aanroeper doet de replay; zo blijft deze module vrij van ir/-imports.
 *
 * @param {object} platform platformadapter
 * @param {{x0:number,y0:number,x1:number,y1:number}} box
 * @param {object} options genormaliseerde opties
 * @param {number} [maxPixels] bovengrens; een crop van 40000 pt zou anders
 *   gigabytes claimen
 */
export function createRasterTarget(platform, box, options, maxPixels = 64e6) {
  const { width, height } = rasterSize(box, options.dpi);
  if (width * height > maxPixels) {
    throw new RangeError(
      `raster of ${width}x${height} px (${Math.round(width * height / 1e6)} MP) ` +
      `exceeds the limit of ${Math.round(maxPixels / 1e6)} MP; lower the dpi or restrict the crop`,
    );
  }
  const canvas = platform.createCanvas(width, height);
  // `willReadFrequently` op elk rastercanvas: met deze vlag houdt de browser het
  // canvas op de CPU. Elk canvas hier wordt omgezet in bytes (via getImageData,
  // convertToBlob of een VideoFrame), en daarvoor moet de inhoud de GPU
  // verlaten. Zonder de vlag komt op Android Chrome een wit of zwart beeld terug.
  const ctx = canvas.getContext('2d', {
    alpha: options.page.background === null,
    willReadFrequently: true,
  });
  if (!ctx) throw new Error('could not get a 2D context from the canvas');
  return { canvas, ctx, width, height, sink: new CanvasSink(ctx, box, options, { width, height }) };
}

/** @returns {Uint8ClampedArray} RGBA, width*height*4 */
export function readPixels(ctx, width, height) {
  return ctx.getImageData(0, 0, width, height).data;
}
