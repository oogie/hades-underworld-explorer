// MP4-muxer (ISO/IEC 14496-12 + -15), alleen schrijven.
//
// Een MP4 is een boom van boxes met een lengte en een naam van vier tekens. Het
// lastige zijn de kruisverwijzingen: `stco` bevat absolute posities in het
// bestand, dus de sample-tabel hangt af van de plek waar hij zelf staat. `moov`
// wordt daarom twee keer gebouwd: eerst om zijn lengte te weten, dan met de
// echte posities, met de controle dat beide even lang zijn.
//
// Twee keuzes:
//
//  1. `moov` staat vóór `mdat` ("faststart"), zodat een speler meteen kan
//     beginnen zonder eerst het hele bestand te laden.
//  2. Eén sample per chunk. Dat maakt `stsc` één regel en `stco` een tabel die
//     regel voor regel te controleren is: elke offset wijst op het begin van
//     zijn eigen sample. Dat kost vier bytes per beeld.
//
// B-frames worden niet ondersteund. Er is geen `ctts`: video.js weigert een
// encoder die beelden in een andere volgorde teruggeeft dan hij ze kreeg.

import { parseAvcC, parseSps, buildAvcC, profileName } from './h264.js';

export class Mp4Error extends Error {
  constructor(message) { super(message); this.name = 'Mp4Error'; }
}

/** Filmtijdbasis. 90 000 deelt exact door 24, 25, 30, 50, 60 én 1000/1001. */
export const MEDIA_TIMESCALE = 90000;
const MOVIE_TIMESCALE = 1000;
const U32_MAX = 0xffffffff;
// H.264 tabel E-3/E-4/E-5: 2 = Unspecified, voor primaries, transfer én matrix.
const UNSPECIFIED = 2;

// --- boxes --------------------------------------------------------------------

function fourcc(s) {
  if (s.length !== 4) throw new Mp4Error(`box name '${s}' is not four characters`);
  return [s.charCodeAt(0) & 0xff, s.charCodeAt(1) & 0xff, s.charCodeAt(2) & 0xff, s.charCodeAt(3) & 0xff];
}

function u32(n) {
  if (!Number.isInteger(n) || n < 0 || n > U32_MAX) {
    throw new Mp4Error(`${n} does not fit in a 32-bit field`);
  }
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u16(n) {
  if (!Number.isInteger(n) || n < 0 || n > 0xffff) throw new Mp4Error(`${n} does not fit in a 16-bit field`);
  return [(n >> 8) & 0xff, n & 0xff];
}

/** 16.16 vaste komma, zoals tkhd voor breedte en hoogte gebruikt. */
function fixed1616(n) { return u32(Math.round(n * 65536)); }

function zeros(n) { return new Array(n).fill(0); }

// Een onderdeel van een box is een byte, een lijst van onderdelen of een
// Uint8Array. Zo kan een box zijn kinderen en velden door elkaar opsommen
// zonder tussenbuffer per veld.
function emit(part, out) {
  if (part instanceof Uint8Array) {
    for (let i = 0; i < part.length; i++) out.push(part[i]);
    return;
  }
  if (Array.isArray(part)) {
    for (const p of part) emit(p, out);
    return;
  }
  if (typeof part === 'number') {
    if (!Number.isInteger(part) || part < 0 || part > 0xff) {
      throw new Mp4Error(`loose byte ${part} falls outside 0..255`);
    }
    out.push(part);
    return;
  }
  throw new Mp4Error(`unusable box part: ${typeof part}`);
}

function box(type, ...parts) {
  const body = [];
  emit(parts, body);
  const out = new Uint8Array(8 + body.length);
  out.set(u32(out.length), 0);
  out.set(fourcc(type), 4);
  out.set(body, 8);
  return out;
}

function full(type, version, flags, ...parts) {
  return box(type, [version & 0xff, (flags >> 16) & 0xff, (flags >> 8) & 0xff, flags & 0xff], ...parts);
}

// Eenheidsmatrix in 16.16 / 2.30, zoals elke speler hem verwacht.
const UNITY_MATRIX = [
  ...u32(0x00010000), ...u32(0), ...u32(0),
  ...u32(0), ...u32(0x00010000), ...u32(0),
  ...u32(0), ...u32(0), ...u32(0x40000000),
];

// --- controle op de samples ---------------------------------------------------

/**
 * Loopt de lengteprefixen van een sample na.
 *
 * Dit vangt de meest voorkomende vergissing: een Annex B-stream (startcodes
 * 00 00 00 01) rechtstreeks als avc1-sample doorgeven. Spelers geven daar
 * geen foutmelding op, maar tonen een zwart beeld of niets.
 */
export function checkNalChain(data, lengthSize = 4) {
  let p = 0;
  let count = 0;
  while (p < data.length) {
    if (p + lengthSize > data.length) {
      return { ok: false, count, reason: `length field at position ${p} runs past the end of the sample` };
    }
    let len = 0;
    for (let i = 0; i < lengthSize; i++) len = len * 256 + data[p + i];
    if (len === 0) return { ok: false, count, reason: `NAL of length 0 at position ${p}` };
    p += lengthSize + len;
    count++;
    if (p > data.length) {
      return { ok: false, count, reason: `NAL at position ${p - lengthSize - len} claims ${len} bytes and runs ${p - data.length} bytes past the end of the sample` };
    }
  }
  if (count === 0) return { ok: false, count, reason: 'empty sample' };
  return { ok: true, count, reason: null };
}

const ANNEXB_HINT = 'starts with an Annex B start code (00 00 00 01); avc1 samples carry ' +
  'length prefixes, not start codes. Set the encoder to avc: { format: \'avc\' } or ' +
  'use annexBToSamples() from ./h264.js';

// --- muxer --------------------------------------------------------------------

// Welke kleurbeschrijving gaat de container in? 'auto' neemt de bitstream over,
// null laat de box weg, en met een object legt de aanroeper hem zelf vast.
//
// Een object mag de bitstream niet tegenspreken: een bestand waarin container
// en stream iets verschillends melden speelt bij de ene speler goed af en bij
// de andere niet. Bij tegenspraak wordt daarom geweigerd. Dit wordt per
// component beoordeeld, en een component telt als niet gemeld als de SPS geen
// kleurbeschrijving heeft of de waarde 2 (Unspecified, H.264 tabel E-3/E-4/E-5)
// draagt. Het bereik (`video_full_range_flag`) staat in de VUI los van de
// kleurbeschrijving en heeft geen "onbekend"-waarde; het wordt altijd
// vergeleken zodra de VUI het meldt.
//
// Uitzondering: heeft de engine de kleurconversie zelf gedaan (`colourMeasured`,
// gezet door de i420-weg in index.js), dan komt er wel een bestand, met de
// tegenspraak in `info`. In de box wint dan de bitstream, zie decideColourBox.

/**
 * Beslist wat er in de colr-box komt.
 *
 * @param {?{fullRange:boolean, primaries:?number, transfer:?number, matrix:?number}} streamColour
 *   wat de VUI van de SPS zegt; null als de stream er niets over meldt
 * @param {'auto'|null|object|undefined} requested  wat de aanroeper wil
 * @param {boolean} measured  heeft de engine de kleurconversie zelf gedaan?
 * @returns {{colour: ?object, disagreement: ?string}}
 */
export function decideColourBox(streamColour, requested, measured = false) {
  const gevraagd = requested === undefined ? 'auto' : requested;
  if (gevraagd === 'auto') return { colour: streamColour, disagreement: null };
  if (gevraagd === null) return { colour: null, disagreement: null };

  const strijdig = (uitStream, vanAanroeper) =>
    uitStream !== UNSPECIFIED && uitStream !== vanAanroeper;
  const bereik = (v) => (v ? 'full' : 'limited');
  const verschil = [];
  if (streamColour) {
    if (streamColour.primaries != null) {
      if (strijdig(streamColour.primaries, gevraagd.primaries)) {
        verschil.push(`primaries ${streamColour.primaries} vs ${gevraagd.primaries}`);
      }
      if (strijdig(streamColour.transfer, gevraagd.transfer)) {
        verschil.push(`transfer ${streamColour.transfer} vs ${gevraagd.transfer}`);
      }
      if (strijdig(streamColour.matrix, gevraagd.matrix)) {
        verschil.push(`matrix ${streamColour.matrix} vs ${gevraagd.matrix}`);
      }
    }
    if (streamColour.fullRange !== gevraagd.fullRange) {
      verschil.push(`range ${bereik(streamColour.fullRange)} vs ${bereik(gevraagd.fullRange)}`);
    }
  }
  if (!verschil.length) return { colour: gevraagd, disagreement: null };
  if (!measured) {
    throw new Mp4Error(
      `the bitstream reports colour ${streamColour.primaries}/${streamColour.transfer}/` +
      `${streamColour.matrix} range ${bereik(streamColour.fullRange)}, the caller ` +
      `${gevraagd.primaries}/${gevraagd.transfer}/${gevraagd.matrix} range ` +
      `${bereik(gevraagd.fullRange)}; those two must not diverge`,
    );
  }

  // Bij tegenspraak wint de bitstream, per component waar hij iets meldt. De
  // waarden van de aanroeper beschrijven de invoer van de encoder, de SPS
  // beschrijft zijn uitvoer, en de `colr`-box beschrijft de bytes in het
  // bestand. Voorbeeld: Safari meldt vol bereik over samples die `rgbaToI420`
  // met beperkt bereik aanleverde; de metingen passen alleen bij een encoder
  // die de samples zelf heeft opgerekt. Zo spreken container en stream elkaar
  // niet tegen.
  const uitStream = (v) => v != null && v !== UNSPECIFIED;
  return {
    colour: {
      primaries: uitStream(streamColour.primaries) ? streamColour.primaries : gevraagd.primaries,
      transfer: uitStream(streamColour.transfer) ? streamColour.transfer : gevraagd.transfer,
      matrix: uitStream(streamColour.matrix) ? streamColour.matrix : gevraagd.matrix,
      // Het bereikbit heeft geen "onbekend"-waarde.
      fullRange: streamColour.fullRange,
    },
    disagreement: verschil.join(', '),
  };
}

/**
 * Bouwt een MP4 met één H.264-videotrack.
 *
 * @param {object} spec
 * @param {number} spec.width  breedte in pixels zoals de container hem meldt
 * @param {number} spec.height
 * @param {{data: Uint8Array, duration: number, keyFrame: boolean}[]} spec.samples
 *   `duration` in eenheden van `timescale`, in decodeervolgorde
 * @param {Uint8Array} spec.avcC  AVCDecoderConfigurationRecord
 * @param {number} [spec.timescale]  mediatijdbasis (default 90000)
 * @param {string} [spec.compressorName]
 * @param {number} [spec.creationTime]  seconden sinds 1904-01-01; default 0,
 *   zodat dezelfde invoer dezelfde bytes geeft
 * @returns {{bytes: Uint8Array, mdatOffset: number, sampleOffsets: number[], info: object}}
 */
export function muxMp4(spec) {
  const {
    width, height, samples, avcC,
    timescale = MEDIA_TIMESCALE,
    compressorName = 'pstest',
    creationTime = 0,
  } = spec;

  if (!Array.isArray(samples) || samples.length === 0) {
    throw new Mp4Error('an MP4 without samples has no track to write');
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Mp4Error(`size ${width}x${height} is not a valid image`);
  }
  if (width % 2 || height % 2) {
    throw new Mp4Error(
      `H.264 with 4:2:0 chroma requires even dimensions, got ${width}x${height}; ` +
      'enable video.padToEven or choose another dpi',
    );
  }
  if (!(avcC instanceof Uint8Array)) throw new Mp4Error('avcC is missing or not a Uint8Array');

  const config = parseAvcC(avcC);
  if (config.lengthSize !== 4) {
    throw new Mp4Error(
      `this muxer writes samples with 4-byte length prefixes, but the avcC reports ${config.lengthSize}`,
    );
  }
  // Moesten de parametersets hersteld worden, dan gaat de oorspronkelijke avcC
  // niet het bestand in: een decoder mag een SPS met een verdubbelde kopbyte
  // weigeren. Opnieuw opbouwen uit de herstelde sets zet ook de gereserveerde
  // bits goed.
  const avcCOut = config.repaired ? buildAvcC(config.sps, config.pps) : avcC;

  const sps = parseSps(config.sps[0]);
  // De container en de bitstream moeten hetzelfde beeld beschrijven. Anders
  // speelt het bestand uitgerekt of verkeerd uitgesneden af, zonder
  // foutmelding. Daarom is dit een fout en geen waarschuwing.
  if (sps.width !== width || sps.height !== height) {
    throw new Mp4Error(
      `the bitstream is ${sps.width}x${sps.height} but the container would report ${width}x${height}; ` +
      'that yields a file that silently plays back wrong',
    );
  }

  // Zie decideColourBox: wat er in de colr-box komt, en wanneer een verschil
  // met de bitstream een fout is.
  const { colour: kleur, disagreement: kleurOnenigheid } =
    decideColourBox(sps.colour, spec.colour, spec.colourMeasured === true);

  let mediaDuration = 0;
  let mdatSize = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (!(s.data instanceof Uint8Array) || s.data.length === 0) {
      throw new Mp4Error(`sample ${i} has no data`);
    }
    if (!Number.isFinite(s.duration) || s.duration <= 0) {
      throw new Mp4Error(`sample ${i} has duration ${s.duration}; that must be a positive integer`);
    }
    const chain = checkNalChain(s.data, 4);
    if (!chain.ok) {
      const annexb = s.data.length >= 4 && s.data[0] === 0 && s.data[1] === 0 && s.data[2] === 0 && s.data[3] === 1;
      throw new Mp4Error(`sample ${i} ${annexb ? ANNEXB_HINT : `is not split correctly: ${chain.reason}`}`);
    }
    mediaDuration += s.duration;
    mdatSize += s.data.length;
  }
  if (!samples[0].keyFrame) {
    throw new Mp4Error('the first sample is not a keyframe: the file could then not be opened from the start');
  }
  if (mdatSize + 8 > U32_MAX) {
    throw new Mp4Error(
      `mdat becomes ${Math.round(mdatSize / 1e6)} MB and does not fit in a 32-bit box length; ` +
      'this format does not write largesize/co64',
    );
  }

  const movieDuration = Math.round(mediaDuration * MOVIE_TIMESCALE / timescale);

  const ftyp = box('ftyp',
    fourcc('isom'), u32(512),
    fourcc('isom'), fourcc('iso2'), fourcc('avc1'), fourcc('mp41'));

  const udtaBox = udta(spec.provenance);

  const buildMoov = (mdatBase) => {
    const offsets = [];
    for (const off of sampleOffsets(samples, mdatBase)) offsets.push(u32(off));
    const stco = full('stco', 0, 0, u32(samples.length), offsets);
    return box('moov',
      mvhd(creationTime, movieDuration),
      box('trak',
        tkhd(creationTime, movieDuration, width, height),
        box('mdia',
          mdhd(creationTime, timescale, mediaDuration),
          hdlr(),
          box('minf',
            full('vmhd', 0, 1, u16(0), u16(0), u16(0), u16(0)),
            box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
            box('stbl',
              stsd(width, height, avcCOut, compressorName, kleur),
              stts(samples),
              stss(samples),
              full('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1)),
              stsz(samples),
              stco)))),
      udtaBox);
  };

  // Eerste bouw alleen om de lengte te weten; stco staat vol nullen.
  const probe = buildMoov(0);
  const mdatBase = ftyp.length + probe.length + 8;
  const moov = buildMoov(mdatBase);
  if (moov.length !== probe.length) {
    throw new Mp4Error('moov changed length because of the offsets; the sample table would have shifted');
  }

  const mdatHeader = new Uint8Array(8);
  mdatHeader.set(u32(mdatSize + 8), 0);
  mdatHeader.set(fourcc('mdat'), 4);

  const bytes = new Uint8Array(mdatBase + mdatSize);
  bytes.set(ftyp, 0);
  bytes.set(moov, ftyp.length);
  bytes.set(mdatHeader, ftyp.length + moov.length);
  let p = mdatBase;
  for (const s of samples) { bytes.set(s.data, p); p += s.data.length; }

  return {
    bytes,
    mdatOffset: mdatBase,
    sampleOffsets: sampleOffsets(samples, mdatBase),
    info: {
      width, height, timescale, frames: samples.length,
      keyFrames: samples.reduce((n, s) => n + (s.keyFrame ? 1 : 0), 0),
      durationSeconds: mediaDuration / timescale,
      profile: profileName(config.profileIdc),
      profileIdc: config.profileIdc,
      levelIdc: config.levelIdc,
      mdatBytes: mdatSize,
      moovBytes: moov.length,
      // Waar de samples liggen. stsz en stco bevatten dat ook, maar hiermee kan
      // een aanroeper de beelden decoderen zonder de container te parsen:
      // `mdatOffset` plus de opeenvolgende maten.
      mdatOffset: mdatBase,
      sampleSizes: samples.map((s) => s.data.length),
      // Wat er over kleur besloten is, en wat de bitstream zelf meldde.
      colour: kleur,
      streamColour: sps.colour,
      colourDisagreement: kleurOnenigheid,
    },
  };
}

// Herkomst in de container: moov/udta/meta/ilst, de iTunes-indeling. Die wordt
// breed gelezen: `ffprobe -show_format` toont `©too` als `encoder` en `©cmt`
// als `comment`, en QuickTime en VLC tonen ze ook.
//
// Zonder herkomst komt er geen lege box: een lege Uint8Array valt in emit() weg.
function udta(prov) {
  if (!prov || prov.level === 'none') return new Uint8Array(0);
  const items = [itunesItem('\xa9too', prov.generator)];
  if (prov.json) items.push(itunesItem('\xa9cmt', prov.json));
  return box('udta',
    full('meta', 0, 0,
      full('hdlr', 0, 0, u32(0), fourcc('mdir'), fourcc('appl'), zeros(8), [0]),
      box('ilst', items)));
}

// Eén ilst-element: de box heet naar de sleutel en bevat één 'data'-box met
// typemarkering 1 (UTF-8) en een lege locale.
function itunesItem(key, text) {
  const utf8 = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) utf8.push(c);
    else if (c < 0x800) utf8.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else utf8.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
  }
  return box(key, box('data', u32(1), u32(0), utf8));
}

function sampleOffsets(samples, base) {
  const out = new Array(samples.length);
  let p = base;
  for (let i = 0; i < samples.length; i++) { out[i] = p; p += samples[i].data.length; }
  return out;
}

function mvhd(creationTime, duration) {
  return full('mvhd', 0, 0,
    u32(creationTime), u32(creationTime), u32(MOVIE_TIMESCALE), u32(duration),
    u32(0x00010000),        // rate 1.0
    u16(0x0100),            // volume 1.0
    u16(0), zeros(8),
    UNITY_MATRIX, zeros(24),
    u32(2));                // next_track_ID
}

function tkhd(creationTime, duration, width, height) {
  // flags 7 = enabled | in movie | in preview. Zonder bit 0 laat een speler de
  // track weg, en dan is het bestand leeg zonder foutmelding.
  return full('tkhd', 0, 7,
    u32(creationTime), u32(creationTime), u32(1), u32(0), u32(duration),
    zeros(8), u16(0), u16(0), u16(0), u16(0),
    UNITY_MATRIX,
    fixed1616(width), fixed1616(height));
}

function mdhd(creationTime, timescale, duration) {
  // 0x55c4 = 'und' in de 5-bits-per-letter-codering van ISO 639-2/T.
  return full('mdhd', 0, 0,
    u32(creationTime), u32(creationTime), u32(timescale), u32(duration),
    u16(0x55c4), u16(0));
}

function hdlr() {
  const name = 'VideoHandler';
  const nameBytes = new Uint8Array(name.length + 1);
  for (let i = 0; i < name.length; i++) nameBytes[i] = name.charCodeAt(i);
  return full('hdlr', 0, 0, u32(0), fourcc('vide'), zeros(12), nameBytes);
}

/**
 * `colr` (nclx): de kleurbeschrijving voor de speler. Zonder deze box raadt een
 * speler op afmeting (onder 720p doorgaans BT.601), en dan wijken kleuren af.
 *
 * Welke waarden erin komen bepaalt decideColourBox. Is er niets te melden, dan
 * blijft de box weg.
 */
function colr(colour) {
  if (!colour || colour.primaries == null || colour.matrix == null) return null;
  return box('colr', fourcc('nclx'),
    u16(colour.primaries), u16(colour.transfer), u16(colour.matrix),
    [colour.fullRange ? 0x80 : 0x00]);
}

function stsd(width, height, avcC, compressorName, colour = null) {
  // compressorname is een pascal-string in een veld van 32 bytes: eerst de
  // lengte, dan de tekens, de rest nul.
  const compressor = new Uint8Array(32);
  const text = compressorName.slice(0, 31);
  compressor[0] = text.length;
  for (let i = 0; i < text.length; i++) compressor[i + 1] = text.charCodeAt(i) & 0x7f;

  const colrBox = colr(colour);
  const avc1 = box('avc1',
    zeros(6), u16(1),                    // reserved + data_reference_index
    u16(0), u16(0), zeros(12),           // pre_defined / reserved
    u16(width), u16(height),
    u32(0x00480000), u32(0x00480000),    // 72 dpi horizontaal en verticaal
    u32(0), u16(1),                      // reserved, frame_count
    compressor,
    u16(0x0018), u16(0xffff),            // depth, pre_defined = -1
    box('avcC', avcC),
    colrBox || []);
  return full('stsd', 0, 0, u32(1), avc1);
}

/** Loopt de duren samen: bij vaste beeldsnelheid blijft er één regel over. */
function stts(samples) {
  const entries = [];
  for (const s of samples) {
    const last = entries[entries.length - 1];
    if (last && last[1] === s.duration) last[0]++;
    else entries.push([1, s.duration]);
  }
  const table = [];
  for (const [count, delta] of entries) table.push(...u32(count), ...u32(delta));
  return full('stts', 0, 0, u32(entries.length), table);
}

/**
 * Keyframes, 1-gebaseerd. Zijn alle samples keyframes, dan blijft `stss` weg:
 * de box betekent "alleen deze zijn keyframes".
 */
function stss(samples) {
  const nums = [];
  for (let i = 0; i < samples.length; i++) if (samples[i].keyFrame) nums.push(i + 1);
  if (nums.length === samples.length) return [];
  const table = [];
  for (const n of nums) table.push(...u32(n));
  return full('stss', 0, 0, u32(nums.length), table);
}

function stsz(samples) {
  let uniform = true;
  for (const s of samples) if (s.data.length !== samples[0].data.length) { uniform = false; break; }
  if (uniform) return full('stsz', 0, 0, u32(samples[0].data.length), u32(samples.length));
  const table = [];
  for (const s of samples) table.push(...u32(s.data.length));
  return full('stsz', 0, 0, u32(0), u32(samples.length), table);
}
