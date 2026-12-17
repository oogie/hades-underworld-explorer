// JPEG-uitvoer.
//
// Dit bestand bevat geen encoder: elke browser heeft een goede JPEG-encoder.
// (Bij PNG is dat anders, omdat de encoder daar het kleurtype en de
// filterkeuze bepaalt.)
//
// Wat de browser niet doet, staat hier:
//
//  1. de dichtheid in het bestand zetten. `convertToBlob` schrijft een JFIF-kop
//     met eenheid 0 ("alleen beeldverhouding"), waardoor het bestand op 72 dpi
//     opent. Vergelijk de pHYs-chunk in de PNG.
//  2. de markers lezen, zodat bekend is wat de browser teruggaf. Een JPEG die
//     als DCTDecode-stream een PDF in gaat, moet baseline zijn met 8 bits en
//     1 of 3 componenten; een progressive JPEG geeft daar een bestand dat de
//     lezer niet kan openen.
//
// De markerlezer stopt bij SOS. Alles wat nodig is (SOFn, APP0) staat daarvóór,
// en de entropie-gecodeerde data erna heeft geen segmentlengtes.

import { UnsupportedError } from '../platform.js';
import { provenanceFor, provenanceJson } from '../provenance.js';

const M_SOI = 0xd8;
const M_EOI = 0xd9;
const M_SOS = 0xda;
const M_COM = 0xfe;
const M_APP0 = 0xe0;
const M_APP14 = 0xee;
const M_TEM = 0x01;

// SOF-markers: C0..CF, behalve C4 (DHT), C8 (gereserveerd) en CC (DAC).
function isSof(m) {
  return m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
}

// Alleen deze twee mag een PDF-lezer als DCTDecode verwachten.
const DCT_SAFE = new Set([0xc0, 0xc1]);
const PROGRESSIVE = new Set([0xc2, 0xc6, 0xca]);

const SOF_NAMES = {
  0xc0: 'baseline', 0xc1: 'extended sequential', 0xc2: 'progressive',
  0xc3: 'lossless', 0xc5: 'differential sequential', 0xc6: 'differential progressive',
  0xc7: 'differential lossless', 0xc9: 'arithmetic sequential',
  0xca: 'arithmetic progressive', 0xcb: 'arithmetic lossless',
  0xcd: 'differential arithmetic sequential', 0xce: 'differential arithmetic progressive',
  0xcf: 'differential arithmetic lossless',
};

/** Leesbare naam van een SOF-marker, voor foutmeldingen. */
export function sofName(marker) {
  return SOF_NAMES[marker] || `SOF 0x${marker.toString(16)}`;
}

export class JpegError extends Error {
  constructor(message) { super(message); this.name = 'JpegError'; }
}

/**
 * Leest de markerketen tot en met SOS.
 *
 * @param {Uint8Array} bytes
 * @returns {{width:number, height:number, components:number, precision:number,
 *   sofMarker:number, baseline:boolean, progressive:boolean,
 *   jfif:{offset:number, unit:number, x:number, y:number}|null,
 *   adobe:boolean, markers:number[]}}
 */
export function parseJpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== M_SOI) {
    throw new JpegError('not a JPEG: the file does not start with SOI (FF D8)');
  }

  let p = 2;
  let sof = null;
  let jfif = null;
  let adobe = false;
  const markers = [];

  while (p < bytes.length) {
    if (bytes[p] !== 0xff) {
      throw new JpegError(`expected a marker at position ${p}, got 0x${bytes[p].toString(16)}`);
    }
    // Vulbytes zijn toegestaan: een marker mag door willekeurig veel FF's
    // worden voorafgegaan.
    while (p < bytes.length && bytes[p] === 0xff) p++;
    if (p >= bytes.length) break;

    const start = p - 1;
    const marker = bytes[p++];
    markers.push(marker);

    // Losstaande markers zonder lengteveld.
    if (marker === M_EOI) break;
    if (marker === M_TEM || (marker >= 0xd0 && marker <= 0xd7)) continue;

    if (p + 1 >= bytes.length) throw new JpegError(`truncated segment at position ${start}`);
    const len = (bytes[p] << 8) | bytes[p + 1];
    if (len < 2 || p + len > bytes.length) {
      throw new JpegError(`segment length ${len} at position ${start} runs past the end of the file`);
    }
    const body = p + 2;

    if (isSof(marker)) {
      if (len < 8) throw new JpegError(`SOF segment at ${start} is too short (${len} bytes)`);
      sof = {
        marker,
        precision: bytes[body],
        height: (bytes[body + 1] << 8) | bytes[body + 2],
        width: (bytes[body + 3] << 8) | bytes[body + 4],
        components: bytes[body + 5],
      };
    } else if (marker === M_APP0 && len >= 16 &&
        bytes[body] === 0x4a && bytes[body + 1] === 0x46 &&
        bytes[body + 2] === 0x49 && bytes[body + 3] === 0x46 && bytes[body + 4] === 0x00) {
      jfif = {
        offset: start,
        unit: bytes[body + 7],
        x: (bytes[body + 8] << 8) | bytes[body + 9],
        y: (bytes[body + 10] << 8) | bytes[body + 11],
      };
    } else if (marker === M_APP14 && len >= 8 &&
        bytes[body] === 0x41 && bytes[body + 1] === 0x64 && bytes[body + 2] === 0x6f) {
      adobe = true;
    }

    p += len;
    if (marker === M_SOS) break;
  }

  if (!sof) {
    throw new JpegError('no SOF marker found: this file never states its size');
  }
  if (sof.width === 0 || sof.height === 0) {
    throw new JpegError(`SOF reports a size of ${sof.width}x${sof.height}`);
  }

  return {
    width: sof.width,
    height: sof.height,
    components: sof.components,
    precision: sof.precision,
    sofMarker: sof.marker,
    baseline: DCT_SAFE.has(sof.marker),
    progressive: PROGRESSIVE.has(sof.marker),
    jfif,
    adobe,
    markers,
  };
}

// Een compleet JFIF-APP0-segment: FF E0, lengte 16, "JFIF\0", versie 1.1,
// eenheid, twee dichtheden, en een miniatuur van 0x0.
const JFIF_LEN = 18;

/**
 * Zet de fysieke resolutie in de JFIF-kop. Zonder dit opent elke JPEG uit
 * `convertToBlob` op 72 dpi.
 *
 * Een bestaande JFIF-APP0 wordt ter plekke aangepast en het bestand blijft
 * even lang; anders komt er een nieuwe direct na SOI, de plek die JFIF
 * voorschrijft. Een APP0 korter dan 16 bytes is ongeldig en krijgt een geldige
 * vóór zich.
 *
 * @param {Uint8Array} bytes
 * @param {number} dpi
 * @returns {Uint8Array} een nieuwe buffer; de invoer blijft ongemoeid
 */
export function setJpegDensity(bytes, dpi) {
  const d = Math.max(1, Math.min(0xffff, Math.round(dpi)));
  const info = parseJpeg(bytes);

  if (info.jfif) {
    const out = bytes.slice();
    const u = info.jfif.offset + 11;   // FF E0 len(2) "JFIF\0"(5) versie(2) -> eenheid
    out[u] = 1;                        // 1 = punten per inch
    out[u + 1] = d >> 8; out[u + 2] = d & 0xff;
    out[u + 3] = d >> 8; out[u + 4] = d & 0xff;
    return out;
  }

  const out = new Uint8Array(bytes.length + JFIF_LEN);
  out.set(bytes.subarray(0, 2), 0);
  out.set([
    0xff, M_APP0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,      // "JFIF\0"
    1, 1,                              // versie 1.1
    1,                                 // eenheid: punten per inch
    d >> 8, d & 0xff, d >> 8, d & 0xff,
    0, 0,                              // geen miniatuur
  ], 2);
  out.set(bytes.subarray(2), 2 + JFIF_LEN);
  return out;
}

/**
 * Zet COM-segmenten in het bestand, direct na de JFIF-APP0.
 *
 * COM is het enige commentaarsegment dat JPEG kent en mag overal tussen de
 * markers vóór SOS staan. `exiftool` en `identify -verbose` tonen het als
 * "Comment"; een decoder slaat het over, dus de pixels veranderen niet.
 *
 * De tekst gaat er als Latin-1 in en wordt op 65533 bytes afgekapt, want de
 * lengte van een segment is een 16-bits veld inclusief het veld zelf.
 *
 * @param {Uint8Array} bytes
 * @param {string[]} comments
 * @returns {Uint8Array}
 */
export function addJpegComments(bytes, comments) {
  const texts = comments.filter((c) => c && c.length > 0);
  if (texts.length === 0) return bytes;
  const info = parseJpeg(bytes);

  // Ná een bestaande JFIF-APP0 invoegen; anders direct na SOI. JFIF eist dat
  // zijn APP0 het eerste segment is, dus ervóór schuiven mag niet.
  let at = 2;
  if (info.jfif) {
    const len = (bytes[info.jfif.offset + 2] << 8) | bytes[info.jfif.offset + 3];
    at = info.jfif.offset + 2 + len;
  }

  const segs = texts.map((text) => {
    const t = text.length > 65533 ? text.slice(0, 65533) : text;
    const seg = new Uint8Array(4 + t.length);
    seg[0] = 0xff; seg[1] = M_COM;
    seg[2] = ((t.length + 2) >> 8) & 0xff;
    seg[3] = (t.length + 2) & 0xff;
    for (let i = 0; i < t.length; i++) seg[4 + i] = t.charCodeAt(i) & 0xff;
    return seg;
  });

  const extra = segs.reduce((a, s) => a + s.length, 0);
  const out = new Uint8Array(bytes.length + extra);
  out.set(bytes.subarray(0, at), 0);
  let p = at;
  for (const s of segs) { out.set(s, p); p += s.length; }
  out.set(bytes.subarray(at), p);
  return out;
}

/**
 * Canvas -> JPEG-bytes, met de dpi erin en de markers nagelezen.
 *
 * @param {object} canvas het canvas uit de platformadapter
 * @param {object} options genormaliseerde opties
 * @param {object} platform platformadapter
 * @returns {Promise<{bytes: Uint8Array, info: object}>}
 */
export async function encodeJpeg(canvas, options, platform) {
  if (typeof platform.encodeImage !== 'function') {
    throw new UnsupportedError(
      'this platform adapter cannot encode images; JPEG requires the browser',
    );
  }
  const raw = await platform.encodeImage(canvas, 'image/jpeg', options.quality);
  if (!(raw instanceof Uint8Array) || raw.length === 0) {
    throw new JpegError('the platform adapter returned no JPEG bytes');
  }
  const prov = provenanceFor(options);
  const comments = prov.level === 'none'
    ? []
    : [prov.generator, prov.record ? provenanceJson(prov.record) : ''];
  const bytes = addJpegComments(setJpegDensity(raw, options.dpi), comments);
  const info = parseJpeg(bytes);

  // Klopt de afmeting niet met het canvas, dan gaf de browser iets anders terug
  // dan gevraagd.
  if (info.width !== canvas.width || info.height !== canvas.height) {
    throw new JpegError(
      `the encoder returned ${info.width}x${info.height} while the canvas ` +
      `is ${canvas.width}x${canvas.height}`,
    );
  }
  return { bytes, info };
}

/**
 * Toetst of een JPEG als DCTDecode-stream in een PDF mag, en weigert met een
 * uitleg als de lezer hem niet aankan.
 *
 * @param {object} info uit parseJpeg
 * @returns {'DeviceGray'|'DeviceRGB'}
 */
export function pdfColourSpaceFor(info) {
  if (!info.baseline) {
    throw new UnsupportedError(
      `DCTDecode in a PDF requires a baseline JPEG; this is ${sofName(info.sofMarker)}. ` +
      'Choose compression lossless, or supply a baseline JPEG.',
    );
  }
  if (info.precision !== 8) {
    throw new UnsupportedError(`a JPEG with ${info.precision} bits per component cannot be embedded here`);
  }
  if (info.components === 1) return 'DeviceGray';
  if (info.components === 3) return 'DeviceRGB';
  throw new UnsupportedError(
    `a JPEG with ${info.components} components cannot be embedded here; ` +
    'only greyscale (1) and RGB (3)',
  );
}
