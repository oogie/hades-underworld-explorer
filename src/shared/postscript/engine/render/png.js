// PNG-encoder. Pixelbuffer (RGBA) -> bytes.
//
// Eigen code en geen `canvas.convertToBlob({type:'image/png'})`: dat geeft geen
// controle over kleurtype, filterkeuze of fysieke resolutie, en levert per
// browser een ander bestand. Een PNG-schrijver is bovendien klein.
//
// Twee keuzes:
//
//  1. `CompressionStream('deflate')` levert het zlib-formaat (RFC 1950), precies
//     wat een IDAT-chunk bevat. Een eigen deflate is niet nodig; `deflate-raw`
//     zou een onleesbaar bestand geven.
//  2. P gebruikt hooguit een paar honderd kleuren. Bij <= 256 unieke kleuren is
//     de geïndexeerde variant bit-exact dezelfde afbeelding op een derde van de
//     bytes.
//
// De filterkeuze per scanlijn volgt de heuristiek uit de PNG-spec (bijlage 12.8):
// probeer alle vijf, kies de laagste som van |byte als signed|. Dat scheelt op
// deze plaatjes een factor 2 ten opzichte van filter 0 overal.

import { provenanceFor, provenanceJson } from '../provenance.js';

const SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

const COLOUR_GREY = 0;
const COLOUR_RGB = 2;
const COLOUR_PALETTE = 3;
const COLOUR_RGBA = 6;

let CRC_TABLE = null;

function crcTable() {
  if (CRC_TABLE) return CRC_TABLE;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  CRC_TABLE = t;
  return t;
}

/** CRC-32 zoals PNG hem definieert: over chunktype + chunkdata, niet over de lengte. */
export function crc32(bytes, start = 0, end = bytes.length) {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = t[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Bepaalt het zuinigste kleurtype dat de buffer verliesvrij weergeeft.
 *
 * Eén pass. Bij meer dan 256 kleuren stopt het paletonderzoek.
 *
 * @param {Uint8Array|Uint8ClampedArray} px RGBA, 4 bytes per pixel
 * @returns {{colourType:number, palette:number[]|null, index:Map|null, opaque:boolean, colours:number}}
 */
export function analysePixels(px, width, height, allowPalette = true) {
  const n = width * height;
  let opaque = true;
  const index = allowPalette ? new Map() : null;
  let overflow = !allowPalette;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (px[p + 3] !== 255) { opaque = false; if (overflow) break; }
    if (!overflow) {
      const key = (px[p] << 16) | (px[p + 1] << 8) | px[p + 2];
      if (!index.has(key)) {
        if (index.size === 256) { overflow = true; if (!opaque) break; continue; }
        index.set(key, index.size);
      }
    }
  }

  // Een palet met alfa zou een tRNS-chunk vergen. Dat komt hier niet voor: is
  // er transparantie, dan is de achtergrond uitgezet en is RGBA passend.
  if (!opaque) return { colourType: COLOUR_RGBA, palette: null, index: null, opaque, colours: -1 };
  if (!overflow && index.size > 0) {
    const palette = [...index.keys()];
    return { colourType: COLOUR_PALETTE, palette, index, opaque, colours: index.size };
  }
  return { colourType: COLOUR_RGB, palette: null, index: null, opaque, colours: overflow ? -1 : index.size };
}

function bytesPerPixel(colourType) {
  switch (colourType) {
    case COLOUR_RGBA: return 4;
    case COLOUR_RGB: return 3;
    case COLOUR_PALETTE: return 1;
    case COLOUR_GREY: return 1;
    default: throw new Error(`unknown colour type ${colourType}`);
  }
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = p > a ? p - a : a - p;
  const pb = p > b ? p - b : b - p;
  const pc = p > c ? p - c : c - p;
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

/**
 * Zet de pixelbuffer om in de gefilterde bytestroom die IDAT moet bevatten.
 * Elke scanlijn krijgt één filterbyte vooraf.
 */
export function filterScanlines(px, width, height, plan) {
  const bpp = bytesPerPixel(plan.colourType);
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  const cand = [new Uint8Array(stride), new Uint8Array(stride), new Uint8Array(stride),
    new Uint8Array(stride), new Uint8Array(stride)];
  let o = 0;

  for (let y = 0; y < height; y++) {
    // 1. onbewerkte scanlijn opbouwen
    let p = y * width * 4;
    if (plan.colourType === COLOUR_RGBA) {
      for (let i = 0; i < stride; i++) cur[i] = px[p + i];
    } else if (plan.colourType === COLOUR_RGB) {
      for (let x = 0, q = 0; x < width; x++, p += 4) {
        cur[q++] = px[p]; cur[q++] = px[p + 1]; cur[q++] = px[p + 2];
      }
    } else {
      for (let x = 0; x < width; x++, p += 4) {
        cur[x] = plan.index.get((px[p] << 16) | (px[p + 1] << 8) | px[p + 2]);
      }
    }

    // 2. alle vijf filters proberen en de goedkoopste kiezen
    let best = 0;
    let bestCost = Infinity;
    for (let f = 0; f < 5; f++) {
      const c = cand[f];
      let cost = 0;
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0;
        const b = prev[i];
        const d = i >= bpp ? prev[i - bpp] : 0;
        let v;
        switch (f) {
          case 0: v = cur[i]; break;
          case 1: v = cur[i] - a; break;
          case 2: v = cur[i] - b; break;
          case 3: v = cur[i] - ((a + b) >> 1); break;
          default: v = cur[i] - paeth(a, b, d);
        }
        v &= 0xff;
        c[i] = v;
        cost += v < 128 ? v : 256 - v;
      }
      if (cost < bestCost) { bestCost = cost; best = f; }
    }

    out[o++] = best;
    out.set(cand[best], o);
    o += stride;
    prev.set(cur);
  }
  return out;
}

function writeChunk(parts, type, data) {
  const len = data.length;
  const buf = new Uint8Array(12 + len);
  buf[0] = (len >>> 24) & 0xff; buf[1] = (len >>> 16) & 0xff;
  buf[2] = (len >>> 8) & 0xff; buf[3] = len & 0xff;
  for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
  buf.set(data, 8);
  const c = crc32(buf, 4, 8 + len);
  buf[8 + len] = (c >>> 24) & 0xff; buf[9 + len] = (c >>> 16) & 0xff;
  buf[10 + len] = (c >>> 8) & 0xff; buf[11 + len] = c & 0xff;
  parts.push(buf);
}

// keyword \0 tekst, allebei Latin-1. Het sleutelwoord mag 1..79 tekens zijn en
// geen nulbyte bevatten; de tekst mag alles behalve een nulbyte.
function textChunk(keyword, text) {
  const out = new Uint8Array(keyword.length + 1 + text.length);
  for (let i = 0; i < keyword.length; i++) out[i] = keyword.charCodeAt(i) & 0xff;
  out[keyword.length] = 0;
  for (let i = 0; i < text.length; i++) out[keyword.length + 1 + i] = text.charCodeAt(i) & 0xff;
  return out;
}

function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/**
 * @param {Uint8Array|Uint8ClampedArray} px RGBA, width*height*4 bytes
 * @param {number} width
 * @param {number} height
 * @param {object} options genormaliseerde opties
 * @param {object} platform platformadapter (voor compress)
 * @returns {Promise<{bytes: Uint8Array, colourType: number, colours: number, filtered: number}>}
 */
export async function encodePng(px, width, height, options, platform) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`invalid size ${width}x${height}`);
  }
  if (px.length < width * height * 4) {
    throw new RangeError(`pixel buffer is ${px.length} bytes, expected ${width * height * 4}`);
  }

  const plan = analysePixels(px, width, height, options.optimise.paletteWhenPossible);
  const raw = filterScanlines(px, width, height, plan);
  const idat = await platform.compress(raw, 'deflate');

  const parts = [SIGNATURE];

  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  ihdr[8] = 8;                    // bitdiepte
  ihdr[9] = plan.colourType;
  ihdr[10] = 0;                   // compressiemethode: deflate, de enige die bestaat
  ihdr[11] = 0;                   // filtermethode: adaptief per scanlijn, idem
  ihdr[12] = 0;                   // geen interlace
  writeChunk(parts, 'IHDR', ihdr);

  if (plan.colourType === COLOUR_PALETTE) {
    const plte = new Uint8Array(plan.palette.length * 3);
    for (let i = 0; i < plan.palette.length; i++) {
      const c = plan.palette[i];
      plte[i * 3] = (c >> 16) & 0xff;
      plte[i * 3 + 1] = (c >> 8) & 0xff;
      plte[i * 3 + 2] = c & 0xff;
    }
    writeChunk(parts, 'PLTE', plte);
  }

  // pHYs met de dpi waarmee gerasterd is. Zonder deze chunk opent de PNG op
  // 72 dpi.
  const ppm = Math.round(options.dpi / 0.0254);
  const phys = new Uint8Array(9);
  new DataView(phys.buffer).setUint32(0, ppm);
  new DataView(phys.buffer).setUint32(4, ppm);
  phys[8] = 1;                    // eenheid: meter
  writeChunk(parts, 'pHYs', phys);

  // tEXt met de standaard-sleutelwoorden uit de PNG-spec (§11.3.4.2): viewers
  // en exiftool lezen `Software`. Latin-1 is voorgeschreven, dus het record
  // gaat er als ASCII in (zie provenanceJson).
  const prov = provenanceFor(options);
  if (prov.level !== 'none') {
    writeChunk(parts, 'tEXt', textChunk('Software', prov.generator));
    if (prov.record) writeChunk(parts, 'tEXt', textChunk('Comment', provenanceJson(prov.record)));
  }

  writeChunk(parts, 'IDAT', idat);
  writeChunk(parts, 'IEND', new Uint8Array(0));

  return {
    bytes: concat(parts),
    colourType: plan.colourType,
    colours: plan.colours,
    filtered: raw.length,
  };
}

export const PNG = {
  SIGNATURE, COLOUR_GREY, COLOUR_RGB, COLOUR_PALETTE, COLOUR_RGBA,
};
