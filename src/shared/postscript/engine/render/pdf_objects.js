// De PDF-bestandslaag: objecten, streams, xref-tabel, trailer.
//
// Een klassieke cross-reference-tabel (PDF 1.4) en geen xref-stream: de tabel
// is platte ASCII, met het oog te controleren, en elke lezer begrijpt hem. Een
// xref-stream levert hier niets op, want de contentstream bepaalt de
// bestandsgrootte.
//
// xref-offsets zijn exacte byteposities. Daarom schrijft alles in deze module
// via één ByteWriter en wordt de positie genoteerd op het moment dat een object
// begint.

import { ByteWriter } from '../util/bytes.js';
import { writeNum } from '../util/numfmt.js';

/** `/Naam` in plaats van een string. */
export class PdfName {
  constructor(value) { this.value = value; }
}

/** `n 0 R`: een indirecte verwijzing. */
export class PdfRef {
  constructor(id) { this.id = id; }
}

/** `(letterlijk)`: een PDF-string. */
export class PdfString {
  constructor(value) { this.value = value; }
}

/** Al geserialiseerde PDF-syntax; wordt ongewijzigd doorgegeven. */
export class PdfRaw {
  constructor(text) { this.text = text; }
}

export const name = (v) => new PdfName(v);
export const ref = (id) => new PdfRef(id);
export const str = (v) => new PdfString(v);
export const raw = (t) => new PdfRaw(t);

// Tekens die in een /Naam met #xx gecodeerd moeten worden. De namen hier zijn
// in de praktijk [A-Za-z0-9], maar een fontnaam uit een substitutietabel is
// gebruikersinvoer en mag het bestand niet kunnen breken.
function writeName(w, value) {
  w.byte(0x2f); // '/'
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c > 0x20 && c < 0x7f && c !== 0x23 && c !== 0x2f && c !== 0x28 && c !== 0x29 &&
        c !== 0x3c && c !== 0x3e && c !== 0x5b && c !== 0x5d && c !== 0x7b && c !== 0x7d && c !== 0x25) {
      w.byte(c);
    } else {
      w.byte(0x23); // '#'
      w.ascii(c.toString(16).padStart(2, '0').toUpperCase());
    }
  }
}

/**
 * Een letterlijke PDF-string.
 *
 * PostScript-strings komen binnen als JS-strings waarvan elk teken één
 * bronbyte is (de scanner leest bytes, niet UTF-8), in feite Latin-1.
 * WinAnsiEncoding is gelijk aan Latin-1 behalve in 0x80..0x9F. Alles buiten
 * 0..255 kan een base-14 font niet tonen en wordt '?'.
 */
export function writePdfString(w, value) {
  w.byte(0x28); // '('
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x28 || c === 0x29 || c === 0x5c) { w.byte(0x5c); w.byte(c); }
    else if (c >= 0x20 && c < 0x7f) w.byte(c);
    else if (c === 0x0a) { w.byte(0x5c); w.byte(0x6e); }
    else if (c === 0x0d) { w.byte(0x5c); w.byte(0x72); }
    else if (c === 0x09) { w.byte(0x5c); w.byte(0x74); }
    else if (c < 0x100) { w.byte(0x5c); w.ascii(c.toString(8).padStart(3, '0')); }
    else w.byte(0x3f); // '?'
  }
  w.byte(0x29); // ')'
}

/** Serialiseer een JS-waarde als PDF-object. */
export function writeValue(w, v) {
  if (v === null) { w.ascii('null'); return; }
  if (v === true) { w.ascii('true'); return; }
  if (v === false) { w.ascii('false'); return; }
  if (typeof v === 'number') { writeNum(w, v, 6); return; }
  if (v instanceof PdfName) { writeName(w, v.value); return; }
  if (v instanceof PdfRef) { w.ascii(`${v.id} 0 R`); return; }
  if (v instanceof PdfString) { writePdfString(w, v.value); return; }
  if (v instanceof PdfRaw) { w.ascii(v.text); return; }
  if (Array.isArray(v)) {
    w.byte(0x5b); // '['
    for (let i = 0; i < v.length; i++) { if (i) w.byte(32); writeValue(w, v[i]); }
    w.byte(0x5d); // ']'
    return;
  }
  if (typeof v === 'object') {
    w.ascii('<<');
    let first = true;
    for (const k of Object.keys(v)) {
      if (v[k] === undefined) continue;
      // De spatie is syntactisch overbodig (een '/' sluit het vorige token al
      // af), maar maakt een ongecomprimeerde PDF leesbaar.
      if (!first) w.byte(32);
      first = false;
      writeName(w, k);
      w.byte(32);
      writeValue(w, v[k]);
    }
    w.ascii('>>');
    return;
  }
  throw new TypeError(`cannot write ${typeof v} as a PDF object`);
}

export class PdfDocument {
  /**
   * @param {ByteWriter} [writer] eigen writer; in de streaming-modus een
   *   `ByteWriter.chunked(...)`. Alle offsets komen uit `w.pos`, niet uit `w.n`,
   *   want `w.n` loopt terug zodra er een chunk weg is.
   */
  constructor(writer = null) {
    this.w = writer || new ByteWriter(1 << 16);
    this.offsets = [0];            // index = objectnummer; 0 is het vrije object
    this.count = 0;
    this.streamStart = -1;
    this.w.ascii('%PDF-1.4\n');
    // Een commentaarregel met vier bytes > 127 markeert het bestand als binair.
    // Zonder dat mag een transportlaag hem als tekst behandelen en regeleindes
    // vertalen, wat elke xref-offset ongeldig maakt.
    this.w.ascii('%');
    this.w.bytes(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3]));
    this.w.ascii('\n');
  }

  /** Reserveer een objectnummer zonder het al te schrijven. */
  alloc() {
    this.count++;
    this.offsets.push(-1);
    return this.count;
  }

  /** Schrijf een gewoon object. */
  put(id, value) {
    this.offsets[id] = this.w.pos;
    this.w.ascii(`${id} 0 obj\n`);
    writeValue(this.w, value);
    this.w.ascii('\nendobj\n');
    return id;
  }

  /**
   * Schrijf een stream-object. `/Length` wordt direct ingevuld, want de bytes
   * zijn al bekend.
   */
  putStream(id, dict, data) {
    this.offsets[id] = this.w.pos;
    this.w.ascii(`${id} 0 obj\n`);
    writeValue(this.w, { ...dict, Length: data.length });
    this.w.ascii('\nstream\n');
    this.w.bytes(data);
    this.w.ascii('\nendstream\nendobj\n');
    return id;
  }

  /**
   * Open een stream waarvan de lengte nog niet bekend is.
   *
   * `/Length` verwijst naar een object dat na de stream komt; de spec staat dat
   * toe. Zo hoeft de contentstream niet eerst volledig opgebouwd te worden om
   * zijn lengte te kennen.
   *
   * @param {number} id
   * @param {object} dict
   * @param {number} lengthId objectnummer waar de lengte in komt te staan
   */
  beginStream(id, dict, lengthId) {
    if (this.streamStart >= 0) throw new Error('a stream is already open');
    this.offsets[id] = this.w.pos;
    this.w.ascii(`${id} 0 obj\n`);
    writeValue(this.w, { ...dict, Length: ref(lengthId) });
    this.w.ascii('\nstream\n');
    this.streamStart = this.w.pos;
    return id;
  }

  /** Sluit de open stream en levert het aantal bytes dat erin ging. */
  endStream() {
    if (this.streamStart < 0) throw new Error('no stream is open');
    const length = this.w.pos - this.streamStart;
    this.streamStart = -1;
    this.w.ascii('\nendstream\nendobj\n');
    return length;
  }

  /**
   * Sluit het bestand af met xref en trailer.
   * @param {{root: number, info?: number|null}} opts
   * @returns {Uint8Array|null} null als er naar een stream geschreven is
   */
  finish({ root, info = null }) {
    for (let i = 1; i <= this.count; i++) {
      if (this.offsets[i] < 0) throw new Error(`PDF object ${i} was reserved but never written`);
    }
    const start = this.w.pos;
    const w = this.w;
    w.ascii(`xref\n0 ${this.count + 1}\n`);
    // Elke entry is exact 20 bytes: 10 cijfers, spatie, 5 cijfers, spatie,
    // type, spatie, newline.
    w.ascii('0000000000 65535 f \n');
    for (let i = 1; i <= this.count; i++) {
      w.ascii(`${String(this.offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    w.ascii('trailer\n');
    writeValue(w, { Size: this.count + 1, Root: ref(root), Info: info ? ref(info) : undefined });
    w.ascii(`\nstartxref\n${start}\n%%EOF\n`);
    this.length = w.pos;
    if (w.onChunk !== null) { w.drain(); return null; }
    return w.take();
  }
}

/** `D:YYYYMMDDHHmmSSZ`: de PDF-datumvorm, altijd in UTC. */
export function pdfDate(date) {
  const p = (n, len = 2) => String(n).padStart(len, '0');
  return `D:${p(date.getUTCFullYear(), 4)}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}` +
    `${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}
