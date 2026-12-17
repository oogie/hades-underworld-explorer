// PDF-backend. Streaming Sink -> contentstream, daarna één bestandsopbouw.
//
// De gebruikersruimte van PDF is gelijk aan die van PostScript: eenheid is een
// punt, y loopt omhoog, oorsprong linksonder. Anders dan bij SVG hoeft er dus
// niets omgeklapt te worden: de crop is één `cm` aan het begin van de stream,
// en de MediaBox begint op 0 0.
//
// Fonts worden niet ingebed. Alle 35 namen die P kent worden via toBase14()
// teruggebracht tot de standaard 14, die elke PDF-lezer met de juiste
// metrieken kent. Het bestand blijft zo klein en bevat geen fontdata.
//
// Tekst gaat als echte tekst mee (`Tj`), niet als outlines: selecteerbaar,
// doorzoekbaar, en scherp op elke zoom.

import { ByteWriter } from '../util/bytes.js';
import { writeNum } from '../util/numfmt.js';
import { unpackR, unpackG, unpackB } from '../parser/colours.js';
import { toBase14 } from './fonts.js';
import {
  PdfDocument, name, ref, str, writePdfString, pdfDate,
} from './pdf_objects.js';
import { encodeJpeg, pdfColourSpaceFor } from './jpeg.js';
import { readPixels } from './canvas.js';
import { provenanceFor, provenanceJson } from '../provenance.js';

// De Bézier-benadering van een kwartcirkel. PDF heeft geen booboperator, dus
// een schijf wordt vier kubieke segmenten. De maximale radiale fout is 2.7e-4
// van de straal, bij een stip van 2 pt op 600 dpi is dat 4e-3 pixel.
const KAPPA = 0.5522847498307936;

// Fonts met een eigen ingebouwde codering; die krijgen geen /WinAnsiEncoding,
// anders verschuiven alle glyphs naar de Latijnse betekenis.
const SYMBOLIC = new Set(['Symbol', 'ZapfDingbats']);

export class PdfContentSink {
  /**
   * @param {{x0:number,y0:number,x1:number,y1:number}} box croprechthoek in punten
   * @param {object} options genormaliseerde opties
   * @param {ByteWriter} [writer] eigen writer; in de streaming-modus schrijft de
   *   sink rechtstreeks in het PDF-bestand, tussen `stream` en `endstream` in
   */
  constructor(box, options, writer = null) {
    this.box = box;
    this.opt = options;
    this.prec = Math.max(2, options.precision);
    this.w = writer || new ByteWriter(1 << 18);

    this.rgb = 0x000000;
    this.lineWidth = 1;
    this.font = { family: 'Times-Roman', size: 10, expansion: 1 };

    this.curFill = -1;             // laatst uitgeschreven vulkleur
    this.curStroke = -1;
    this.curWidth = -1;
    this.curFontRes = -1;          // /F<n> zoals in Tf staat
    this.curFontSize = -1;
    this.curTz = 100;              // horizontale tekstschaling (percentage)
    this.curTr = 0;                // tekstrendermodus

    this.fonts = new Map();        // base-14 naam -> resource-index
    this.counts = { paths: 0, text: 0, fonts: 0 };
  }

  // --- schrijfhulpjes --------------------------------------------------------

  num(v) { writeNum(this.w, v, this.prec); this.w.byte(32); }

  /** Getal met een eigen precisie, voor kleuren en matrices. */
  numP(v, p) { writeNum(this.w, v, p); this.w.byte(32); }

  op(text) { this.w.ascii(text); this.w.byte(10); }

  // --- grafische toestand ----------------------------------------------------

  // Kleur en lijndikte worden lazy geschreven: bij een wisseling is nog niet
  // bekend of er gevuld of gelijnd wordt. Pas bij de verfoperatie wordt `rg` of
  // `RG` geschreven.
  ensureFill() {
    if (this.curFill === this.rgb) return;
    this.numP(unpackR(this.rgb) / 255, 4);
    this.numP(unpackG(this.rgb) / 255, 4);
    this.numP(unpackB(this.rgb) / 255, 4);
    this.op('rg');
    this.curFill = this.rgb;
  }

  ensureStroke() {
    if (this.curStroke === this.rgb) return;
    this.numP(unpackR(this.rgb) / 255, 4);
    this.numP(unpackG(this.rgb) / 255, 4);
    this.numP(unpackB(this.rgb) / 255, 4);
    this.op('RG');
    this.curStroke = this.rgb;
  }

  ensureWidth() {
    if (this.curWidth === this.lineWidth) return;
    this.numP(this.lineWidth, 4);
    this.op('w');
    this.curWidth = this.lineWidth;
  }

  fontResource(family) {
    const b14 = toBase14(family, this.opt.fontSubstitution);
    let idx = this.fonts.get(b14);
    if (idx === undefined) {
      idx = this.fonts.size;
      this.fonts.set(b14, idx);
      this.counts.fonts++;
    }
    return idx;
  }

  // --- padopbouw -------------------------------------------------------------

  moveTo(x, y) { this.num(x); this.num(y); this.op('m'); }
  lineTo(x, y) { this.num(x); this.num(y); this.op('l'); }
  close() { this.op('h'); }

  // --- Sink ------------------------------------------------------------------

  onBegin() {
    // Verschuif de gebruikersruimte zodat de crop op (0,0) begint.
    this.numP(1, 0); this.numP(0, 0); this.numP(0, 0); this.numP(1, 0);
    this.numP(-this.box.x0, this.prec); this.numP(-this.box.y0, this.prec);
    this.op('cm');
    this.op('1 J');    // ronde lijnuiteinden, net als P's `1 setlinecap`
    this.op('1 j');    // ronde verstekken
    if (this.opt.page.background !== null) {
      const bg = this.opt.page.background;
      this.numP(unpackR(bg) / 255, 4);
      this.numP(unpackG(bg) / 255, 4);
      this.numP(unpackB(bg) / 255, 4);
      this.op('rg');
      this.num(this.box.x0); this.num(this.box.y0);
      this.num(this.box.x1 - this.box.x0); this.num(this.box.y1 - this.box.y0);
      this.op('re f');
      this.curFill = bg;
    }
  }

  onColour(rgb) { this.rgb = rgb; }

  onLineWidth(wPt) { this.lineWidth = wPt; }

  onFont(family, size, expansion) { this.font = { family, size, expansion }; }

  onFillTriangle(x1, y1, x2, y2, x3, y3) {
    this.ensureFill();
    this.moveTo(x1, y1); this.lineTo(x2, y2); this.lineTo(x3, y3);
    this.op('h f');
    this.counts.paths++;
  }

  onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4) {
    this.ensureFill();
    this.moveTo(x1, y1); this.lineTo(x2, y2); this.lineTo(x3, y3); this.lineTo(x4, y4);
    this.op('h f');
    this.counts.paths++;
  }

  onFillRect(x, y, wPt, hPt) {
    this.ensureFill();
    this.num(x); this.num(y); this.num(wPt); this.num(hPt);
    this.op('re f');
    this.counts.paths++;
  }

  onFillDisc(cx, cy, r) {
    this.ensureFill();
    const k = r * KAPPA;
    this.moveTo(cx + r, cy);
    this.curve(cx + r, cy + k, cx + k, cy + r, cx, cy + r);
    this.curve(cx - k, cy + r, cx - r, cy + k, cx - r, cy);
    this.curve(cx - r, cy - k, cx - k, cy - r, cx, cy - r);
    this.curve(cx + k, cy - r, cx + r, cy - k, cx + r, cy);
    this.op('h f');
    this.counts.paths++;
  }

  curve(x1, y1, x2, y2, x3, y3) {
    this.num(x1); this.num(y1); this.num(x2); this.num(y2); this.num(x3); this.num(y3);
    this.op('c');
  }

  onFillPath(xy, brk, nPts, nSub, closed) {
    this.ensureFill();
    this.emitPath(xy, brk, nPts, nSub, closed, true);
    this.op('f');
    this.counts.paths++;
  }

  onStrokePath(xy, brk, nPts, nSub, closed) {
    this.ensureStroke();
    this.ensureWidth();
    this.emitPath(xy, brk, nPts, nSub, closed, false);
    this.op('S');
    this.counts.paths++;
  }

  // Alle subpaden worden opgebouwd en daarna in één keer geverfd. Bij vullen
  // sluit PDF een open subpad impliciet, maar `h` staat er expliciet: voor een
  // lijn maakt het verschil (ronde verstek in plaats van twee losse doppen).
  emitPath(xy, brk, nPts, nSub, closed) {
    for (let s = 0; s < nSub; s++) {
      const a = brk[s];
      const b = s + 1 < nSub ? brk[s + 1] : nPts;
      if (b - a === 0) continue;
      this.moveTo(xy[a * 2], xy[a * 2 + 1]);
      for (let i = a + 1; i < b; i++) this.lineTo(xy[i * 2], xy[i * 2 + 1]);
      if (closed && closed[s]) this.close();
    }
  }

  onText(x, y, angleDeg, sizePt, string, mode) {
    if (this.opt.text === 'skip') return;
    if (mode === 1) { this.ensureStroke(); this.ensureWidth(); } else this.ensureFill();

    const res = this.fontResource(this.font.family);
    const tz = Math.round(this.font.expansion * 10000) / 100;

    this.op('BT');
    if (res !== this.curFontRes || sizePt !== this.curFontSize) {
      this.w.ascii(`/F${res} `);
      this.numP(sizePt, 4);
      this.op('Tf');
      this.curFontRes = res; this.curFontSize = sizePt;
    }
    // Tz en Tr horen bij de tekststatus en blijven na ET gelden. Ze worden dus
    // expliciet teruggezet zodra een volgende string de standaard nodig heeft.
    if (tz !== this.curTz) { this.numP(tz, 2); this.op('Tz'); this.curTz = tz; }
    if (mode !== this.curTr) { this.numP(mode, 0); this.op('Tr'); this.curTr = mode; }

    if (Math.abs(angleDeg) > 1e-9) {
      const rad = angleDeg * Math.PI / 180;
      const c = Math.cos(rad), s = Math.sin(rad);
      this.numP(c, 6); this.numP(s, 6); this.numP(-s, 6); this.numP(c, 6);
      this.num(x); this.num(y);
      this.op('Tm');
    } else {
      this.numP(1, 0); this.numP(0, 0); this.numP(0, 0); this.numP(1, 0);
      this.num(x); this.num(y);
      this.op('Tm');
    }
    writePdfString(this.w, string);
    this.w.byte(32);
    this.op('Tj');
    this.op('ET');
    this.counts.text++;
  }

  onEnd() {}

  /** @returns {Uint8Array} de ruwe contentstream */
  content() { return this.w.take(); }
}

/**
 * Zet een gevulde contentstream om in een compleet PDF-bestand.
 *
 * @param {PdfContentSink} sink
 * @param {{x0:number,y0:number,x1:number,y1:number}} box
 * @param {object} options
 * @param {object} platform platformadapter (voor compress)
 * @returns {Promise<{bytes: Uint8Array, objects: number, compressed: boolean}>}
 */
export async function assemblePdf(sink, box, options, platform) {
  const widthPt = box.x1 - box.x0;
  const heightPt = box.y1 - box.y0;

  let content = sink.content();
  let compressed = false;
  const filters = {};
  if (options.pdf.compressStreams) {
    // CompressionStream('deflate') levert het zlib-formaat (RFC 1950), precies
    // wat FlateDecode verwacht. 'deflate-raw' zou een onleesbaar bestand geven.
    content = await platform.compress(content, 'deflate');
    filters.Filter = name('FlateDecode');
    compressed = true;
  }

  const doc = new PdfDocument();
  const catalogId = doc.alloc();
  const pagesId = doc.alloc();
  const pageId = doc.alloc();
  const contentId = doc.alloc();

  const fontIds = allocFonts(doc, sink.fonts);

  doc.put(catalogId, { Type: name('Catalog'), Pages: ref(pagesId) });
  doc.put(pagesId, { Type: name('Pages'), Kids: [ref(pageId)], Count: 1 });
  doc.put(pageId, pageDict(pagesId, contentId, widthPt, heightPt, fontIds));
  doc.putStream(contentId, filters, content);
  writeFonts(doc, fontIds);
  const infoId = writeInfo(doc, options);

  return { bytes: doc.finish({ root: catalogId, info: infoId }), objects: doc.count, compressed };
}

/**
 * Een PDF waarin de contentstream rechtstreeks wordt geschreven, zonder hem
 * eerst compleet in het geheugen te zetten.
 *
 * De volgorde is omgekeerd aan die van assemblePdf: de fonts zijn pas bekend
 * als de hele stream voorbij is, dus het pagina-object komt erna. Voor PDF
 * maakt dat niet uit; de xref-tabel bepaalt waar alles staat.
 *
 * @returns {{sink: PdfContentSink, finish: () => {objects:number, length:number, contentBytes:number}}}
 */
export function openStreamingPdf(box, options, writer) {
  const widthPt = box.x1 - box.x0;
  const heightPt = box.y1 - box.y0;
  const doc = new PdfDocument(writer);
  const catalogId = doc.alloc();
  const pagesId = doc.alloc();
  const pageId = doc.alloc();
  const contentId = doc.alloc();
  const lengthId = doc.alloc();

  doc.beginStream(contentId, {}, lengthId);
  const sink = new PdfContentSink(box, options, doc.w);

  return {
    sink,
    finish() {
      const contentBytes = doc.endStream();
      doc.put(lengthId, contentBytes);
      const fontIds = allocFonts(doc, sink.fonts);
      writeFonts(doc, fontIds);
      doc.put(pageId, pageDict(pagesId, contentId, widthPt, heightPt, fontIds));
      doc.put(pagesId, { Type: name('Pages'), Kids: [ref(pageId)], Count: 1 });
      doc.put(catalogId, { Type: name('Catalog'), Pages: ref(pagesId) });
      const infoId = writeInfo(doc, options);
      doc.finish({ root: catalogId, info: infoId });
      return { objects: doc.count, length: doc.length, contentBytes };
    },
  };
}

function allocFonts(doc, fonts) {
  const fontIds = [];
  for (const [b14, idx] of fonts) fontIds[idx] = { id: doc.alloc(), b14 };
  return fontIds;
}

function writeFonts(doc, fontIds) {
  for (const { id, b14 } of fontIds) {
    doc.put(id, {
      Type: name('Font'),
      Subtype: name('Type1'),
      BaseFont: name(b14),
      // De standaard 14 hebben geen /Widths nodig: de lezer kent hun metrieken.
      // Symbol en ZapfDingbats houden hun eigen codering.
      Encoding: SYMBOLIC.has(b14) ? undefined : name('WinAnsiEncoding'),
    });
  }
}

function pageDict(pagesId, contentId, widthPt, heightPt, fontIds) {
  const fontRes = {};
  for (let i = 0; i < fontIds.length; i++) fontRes[`F${i}`] = ref(fontIds[i].id);
  return {
    Type: name('Page'),
    Parent: ref(pagesId),
    MediaBox: [0, 0, round6(widthPt), round6(heightPt)],
    Resources: {
      ProcSet: [name('PDF'), name('Text')],
      Font: fontIds.length ? fontRes : undefined,
    },
    Contents: ref(contentId),
  };
}

// /Producer is het standaardveld voor de naam van de software. /PstestProvenance
// is een eigen sleutel in dezelfde dictionary; de spec staat dat toe en een
// lezer die hem niet kent, negeert hem.
function writeInfo(doc, options) {
  const prov = provenanceFor(options);
  const date = options.pdf.producerDate || (options.deterministic ? null : options.date);
  if (prov.level === 'none' && !date) return null;
  const infoId = doc.alloc();
  doc.put(infoId, {
    Producer: str(prov.level === 'none' ? 'pstest' : prov.generator),
    Creator: str('P (plot)'),
    CreationDate: date ? str(pdfDate(date)) : undefined,
    PstestProvenance: prov.record ? str(provenanceJson(prov.record)) : undefined,
  });
  return infoId;
}

function round6(v) { return Math.round(v * 1e6) / 1e6; }

// --- de gerasterde pagina -----------------------------------------------------
//
// Eén pagina met één Image-XObject. Dit is wat `compression: 'lossy'` voor PDF
// betekent, en wat `pdf.rasterFallback` zonder verlies doet.
//
// Tekst is dan geen tekst meer: niet te selecteren of te doorzoeken, en onscherp
// voorbij de gekozen dpi. Voor plots is de vectoruitvoer bovendien meestal
// kleiner. Deze weg is bedoeld voor een pagina met zoveel primitieven dat een
// PDF-lezer er traag van wordt.

/**
 * Rastert het doel uit createRasterTarget naar een inbedbare afbeelding.
 *
 * @param {{canvas:object, ctx:object, width:number, height:number}} target
 * @param {object} options genormaliseerde opties
 * @param {object} platform platformadapter
 * @returns {Promise<{data:Uint8Array, width:number, height:number,
 *   colourSpace:string, filter:string, components:number}>}
 */
export async function rasterPdfImage(target, options, platform) {
  if (options.compression === 'lossy') {
    const { bytes, info } = await encodeJpeg(target.canvas, options, platform);
    return {
      data: bytes,
      width: info.width,
      height: info.height,
      components: info.components,
      colourSpace: pdfColourSpaceFor(info),
      filter: 'DCTDecode',
    };
  }

  // Verliesvrij: de ruwe pixels zonder alfa, door FlateDecode. Een PDF-beeld
  // heeft geen alfakanaal (dat vergt een aparte /SMask), en de achtergrond is
  // hier altijd ingevuld.
  const px = readPixels(target.ctx, target.width, target.height);
  const n = target.width * target.height;
  const rgb = new Uint8Array(n * 3);
  for (let i = 0, p = 0, q = 0; i < n; i++, p += 4, q += 3) {
    rgb[q] = px[p]; rgb[q + 1] = px[p + 1]; rgb[q + 2] = px[p + 2];
  }
  return {
    data: await platform.compress(rgb, 'deflate'),
    width: target.width,
    height: target.height,
    components: 3,
    colourSpace: 'DeviceRGB',
    filter: 'FlateDecode',
  };
}

/**
 * Bouwt een PDF van één pagina waarin die ene afbeelding de hele MediaBox vult.
 * Synchroon: de bytes zijn al gecomprimeerd.
 *
 * @param {object} image uit rasterPdfImage(), of zelf samengesteld
 * @param {{x0:number,y0:number,x1:number,y1:number}} box
 * @param {object} options
 * @returns {{bytes: Uint8Array, objects: number}}
 */
export function assembleRasterPdf(image, box, options) {
  const widthPt = round6(box.x1 - box.x0);
  const heightPt = round6(box.y1 - box.y0);

  const doc = new PdfDocument();
  const catalogId = doc.alloc();
  const pagesId = doc.alloc();
  const pageId = doc.alloc();
  const contentId = doc.alloc();
  const imageId = doc.alloc();

  // Een XObject wordt getekend in het eenheidsvierkant; de `cm` rekt dat op tot
  // de volle pagina. De MediaBox begint op 0 0, net als bij de vectorpagina, dus
  // de crop zit al in de afmeting verwerkt.
  const content = new ByteWriter(64);
  content.ascii(`q\n${widthPt} 0 0 ${heightPt} 0 0 cm\n/Im0 Do\nQ\n`);

  doc.put(catalogId, { Type: name('Catalog'), Pages: ref(pagesId) });
  doc.put(pagesId, { Type: name('Pages'), Kids: [ref(pageId)], Count: 1 });
  doc.put(pageId, {
    Type: name('Page'),
    Parent: ref(pagesId),
    MediaBox: [0, 0, widthPt, heightPt],
    Resources: {
      ProcSet: [name('PDF'), name(image.colourSpace === 'DeviceGray' ? 'ImageB' : 'ImageC')],
      XObject: { Im0: ref(imageId) },
    },
    Contents: ref(contentId),
  });
  doc.putStream(contentId, {}, content.take());
  doc.putStream(imageId, {
    Type: name('XObject'),
    Subtype: name('Image'),
    Width: image.width,
    Height: image.height,
    ColorSpace: name(image.colourSpace),
    BitsPerComponent: 8,
    Filter: name(image.filter),
  }, image.data);

  const infoId = writeInfo(doc, options);

  return { bytes: doc.finish({ root: catalogId, info: infoId }), objects: doc.count };
}
