// H.264: NAL-eenheden, SPS en de avcC-configuratierecord.
//
// Er wordt hier geen codec geschreven, maar de muxer moet weten wat hij inpakt.
// WebCodecs levert de avcC aan (`decoderConfig.description`), maar niets
// controleert of de afmetingen in de container overeenkomen met die in de
// bitstream. Kloppen ze niet, dan speelt het bestand af met een verkeerd
// uitgesneden of uitgerekt beeld, zonder foutmelding. Daarom worden de bytes
// hier nagelezen.
//
// De SPS-lezer is klein omdat hij maar tot `frame_cropping` hoeft: breedte,
// hoogte, profiel en niveau staan daarvoor. Uit de VUI komt alleen de
// kleurbeschrijving; de beeldsnelheid komt van de aanroeper en staat in de
// container.
//
// Met een Annex B-stream als invoer is de muxer ook zonder WebCodecs te testen.

export class H264Error extends Error {
  constructor(message) { super(message); this.name = 'H264Error'; }
}

/** NAL-soorten met een naam. */
export const NAL = {
  SLICE: 1, DPA: 2, DPB: 3, DPC: 4, IDR: 5, SEI: 6, SPS: 7, PPS: 8,
  AUD: 9, END_SEQ: 10, END_STREAM: 11, FILLER: 12, SPS_EXT: 13,
};

const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

// Elke profile_idc die H.264 definieert. Een andere waarde betekent dat de
// lezer niet op profile_idc staat en dat verder lezen onzin oplevert. Zie
// stripDoubledNalHeader.
const KNOWN_PROFILES = new Set([66, 77, 88, 100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);
const SUB_WIDTH_C = { 0: 1, 1: 2, 2: 2, 3: 1 };
const SUB_HEIGHT_C = { 0: 1, 1: 2, 2: 1, 3: 1 };

/**
 * Haalt de emulatiepreventiebytes eruit: 00 00 03 -> 00 00.
 *
 * Zonder deze stap leest de bitlezer die 0x03 als data en loopt alles daarna
 * één byte uit de pas. Bij korte SPS'en gaat dat vaak toevallig goed.
 */
export function unescapeRbsp(nal) {
  let count = 0;
  for (let i = 2; i < nal.length; i++) {
    if (nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) count++;
  }
  if (count === 0) return nal;
  const out = new Uint8Array(nal.length - count);
  let zeros = 0;
  for (let i = 0, o = 0; i < nal.length; i++) {
    const b = nal[i];
    if (zeros >= 2 && b === 3) { zeros = 0; continue; }
    out[o++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out;
}

/** Bitlezer met de exp-Golomb-codes uit de standaard. */
export class BitReader {
  constructor(bytes, startBit = 0) {
    this.bytes = bytes;
    this.pos = startBit;
  }

  get bitsLeft() { return this.bytes.length * 8 - this.pos; }

  u(n) {
    if (n > 32) throw new H264Error(`u(${n}) does not fit in 32 bits`);
    let v = 0;
    for (let i = 0; i < n; i++) v = (v * 2) + this.bit();
    return v;
  }

  bit() {
    if (this.pos >= this.bytes.length * 8) throw new H264Error('bitstream exhausted');
    const b = (this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1;
    this.pos++;
    return b;
  }

  flag() { return this.bit() === 1; }

  /** ue(v): nullen tellen, dan evenveel bits lezen. */
  ue() {
    let zeros = 0;
    while (this.bit() === 0) {
      zeros++;
      if (zeros > 32) throw new H264Error('exp-Golomb code longer than 32 zeros: this is not a valid SPS');
    }
    return zeros === 0 ? 0 : (1 << zeros) - 1 + this.u(zeros);
  }

  /** se(v): ue(v) gevouwen naar afwisselend positief en negatief. */
  se() {
    const k = this.ue();
    return k & 1 ? (k + 1) >> 1 : -(k >> 1);
  }
}

function skipScalingList(r, size) {
  let lastScale = 8;
  let nextScale = 8;
  for (let j = 0; j < size; j++) {
    if (nextScale !== 0) {
      const delta = r.se();
      nextScale = (lastScale + delta + 256) % 256;
    }
    lastScale = nextScale === 0 ? lastScale : nextScale;
  }
}

/**
 * Leest een SPS-NAL (inclusief de kopbyte) en levert wat de container nodig heeft.
 *
 * @param {Uint8Array} nal
 * @returns {{profileIdc, constraintFlags, levelIdc, chromaFormat, width, height,
 *   mbWidth, mbHeight, frameMbsOnly, crop}}
 */
export function parseSps(nal) {
  if (nal.length < 4) throw new H264Error(`SPS of ${nal.length} bytes is too short`);
  const type = nal[0] & 0x1f;
  if (type !== NAL.SPS) throw new H264Error(`expected an SPS (NAL type 7) but got type ${type}`);

  const rbsp = unescapeRbsp(nal);
  const r = new BitReader(rbsp, 8);          // kopbyte overslaan
  const profileIdc = r.u(8);
  // Een onbekende waarde betekent dat de lezer niet op profile_idc staat. Verder
  // lezen zou onzinwaarden als afmeting in de container zetten; zie
  // stripDoubledNalHeader voor het geval waarin dit voorkomt.
  if (!KNOWN_PROFILES.has(profileIdc)) {
    throw new H264Error(
      `SPS reports profile_idc ${profileIdc} and that is not a profile H.264 knows; ` +
      'the bytes are not positioned at profile_idc (a doubled NAL header byte causes this)',
    );
  }
  const constraintFlags = r.u(8);
  const levelIdc = r.u(8);
  r.ue();                                     // seq_parameter_set_id

  let chromaFormat = 1;                       // 4:2:0 als het veld ontbreekt
  let separateColourPlane = false;
  if (HIGH_PROFILES.has(profileIdc)) {
    chromaFormat = r.ue();
    if (chromaFormat === 3) separateColourPlane = r.flag();
    r.ue(); r.ue();                           // bit_depth_luma/chroma_minus8
    r.flag();                                 // qpprime_y_zero_transform_bypass_flag
    if (r.flag()) {                           // seq_scaling_matrix_present_flag
      const n = chromaFormat !== 3 ? 8 : 12;
      for (let i = 0; i < n; i++) {
        if (r.flag()) skipScalingList(r, i < 6 ? 16 : 64);
      }
    }
  }

  r.ue();                                     // log2_max_frame_num_minus4
  const pocType = r.ue();
  if (pocType === 0) r.ue();
  else if (pocType === 1) {
    r.flag(); r.se(); r.se();
    const n = r.ue();
    for (let i = 0; i < n; i++) r.se();
  }
  r.ue();                                     // max_num_ref_frames
  r.flag();                                   // gaps_in_frame_num_value_allowed_flag

  const mbWidth = r.ue() + 1;
  const mapUnits = r.ue() + 1;
  const frameMbsOnly = r.flag();
  if (!frameMbsOnly) r.flag();                // mb_adaptive_frame_field_flag
  r.flag();                                   // direct_8x8_inference_flag

  const crop = { left: 0, right: 0, top: 0, bottom: 0 };
  if (r.flag()) {                             // frame_cropping_flag
    crop.left = r.ue(); crop.right = r.ue(); crop.top = r.ue(); crop.bottom = r.ue();
  }

  // De kleurbeschrijving staat in de VUI en gaat mee naar de container: zonder
  // `colr` raadt de speler de matrix, en bij deze afmetingen raadt hij BT.601
  // terwijl een canvas BT.709 levert. Zie readVuiColour.
  const colour = r.flag() ? readVuiColour(r) : null;   // vui_parameters_present_flag

  // De uitsnede rekent in chroma-eenheden, niet in pixels. Bij 4:2:0 is dat een
  // factor 2 horizontaal en 2*(2-frame_mbs_only) verticaal; zonder die factor
  // wordt 322x242 een beeld van 336x256.
  const monochrome = chromaFormat === 0 || separateColourPlane;
  const unitX = monochrome ? 1 : SUB_WIDTH_C[chromaFormat];
  const unitY = (monochrome ? 1 : SUB_HEIGHT_C[chromaFormat]) * (frameMbsOnly ? 1 : 2);
  const mbHeight = (frameMbsOnly ? 1 : 2) * mapUnits;

  const width = mbWidth * 16 - (crop.left + crop.right) * unitX;
  const height = mbHeight * 16 - (crop.top + crop.bottom) * unitY;
  if (width <= 0 || height <= 0) {
    throw new H264Error(`SPS yields an image of ${width}x${height}: the cropping consumes the whole image`);
  }
  return {
    profileIdc, constraintFlags, levelIdc, chromaFormat, separateColourPlane,
    mbWidth, mbHeight, frameMbsOnly, crop, width, height, colour,
  };
}

/**
 * Leest uit de VUI alleen wat de container nodig heeft: het bereik en de drie
 * kleurkengetallen, en stopt daarna.
 *
 * `null` betekent dat de SPS niets over kleur zegt; de container zegt dan ook
 * niets.
 *
 * Een leesfout geeft ook `null` en geen exception: de afmetingen zijn
 * essentieel voor de container, de kleur is een aanvulling.
 */
function readVuiColour(r) {
  try {
    if (r.flag()) {                           // aspect_ratio_info_present_flag
      if (r.u(8) === 255) { r.u(16); r.u(16); }
    }
    if (r.flag()) r.flag();                   // overscan_info + overscan_appropriate
    if (!r.flag()) return null;               // video_signal_type_present_flag
    r.u(3);                                   // video_format
    const fullRange = r.flag();
    if (!r.flag()) return { fullRange, primaries: null, transfer: null, matrix: null };
    const primaries = r.u(8);
    const transfer = r.u(8);
    const matrix = r.u(8);
    return { fullRange, primaries, transfer, matrix };
  } catch {
    return null;
  }
}

/** `avc1.4d0028`-notatie: profiel, beperkingsvlaggen en niveau als zes hexcijfers. */
export function codecString(sps) {
  const hex = (v) => v.toString(16).padStart(2, '0');
  return `avc1.${hex(sps.profileIdc)}${hex(sps.constraintFlags)}${hex(sps.levelIdc)}`;
}

const PROFILE_NAMES = {
  66: 'Baseline', 77: 'Main', 88: 'Extended', 100: 'High', 110: 'High 10',
  122: 'High 4:2:2', 244: 'High 4:4:4',
};

export function profileName(idc) { return PROFILE_NAMES[idc] || `profile ${idc}`; }

/**
 * Haalt een verdubbelde NAL-kopbyte van een SPS weg.
 *
 * Waargenomen in Firefox: bij een verzoek om `avc1.42e028` kwam de avcC terug
 * als:
 *
 *   01 42 c0 0b 03 01 00 18 | 67 67 42 c0 0b 95 b1 09 … | 01 00 05 | 68 68 ca 8f 20
 *                             ^^ ^^                                  ^^ ^^
 *
 * De kopbyte staat er twee keer, bij de SPS en bij de PPS. Zonder correctie
 * leest `parseSps` de tweede 0x67 als `profile_idc` en komt uit op profiel 103
 * en niveau 192, terwijl de avcC-kop `42 c0 0b` meldt (Baseline, niveau 1.1).
 *
 * De correctie is eenduidig: de eerste twee bytes zijn gelijk, de eerste is een
 * NAL-kop van type 7, en pas na het weghalen staat er een `profile_idc` die
 * H.264 kent. Een geldige SPS kan niet met `67 67` beginnen, want profiel 103
 * bestaat niet.
 *
 * @returns {{nal: Uint8Array, repaired: boolean}}
 */
export function stripDoubledNalHeader(nal) {
  const dubbel = nal.length > 2 &&
    nal[0] === nal[1] &&
    (nal[0] & 0x1f) === NAL.SPS &&
    !KNOWN_PROFILES.has(nal[1]) &&
    KNOWN_PROFILES.has(nal[2]);
  return dubbel ? { nal: nal.subarray(1), repaired: true } : { nal, repaired: false };
}

/**
 * Leest een avcC (AVCDecoderConfigurationRecord).
 * @returns {{profileIdc, profileCompatibility, levelIdc, lengthSize, sps: Uint8Array[], pps: Uint8Array[]}}
 */
export function parseAvcC(bytes) {
  if (bytes.length < 7) throw new H264Error(`avcC of ${bytes.length} bytes is too short`);
  if (bytes[0] !== 1) throw new H264Error(`avcC version ${bytes[0]}, expected 1`);
  const lengthSize = (bytes[4] & 3) + 1;
  const out = {
    profileIdc: bytes[1], profileCompatibility: bytes[2], levelIdc: bytes[3],
    lengthSize, sps: [], pps: [],
  };
  let p = 5;
  const readSet = (count, list, what) => {
    for (let i = 0; i < count; i++) {
      if (p + 2 > bytes.length) throw new H264Error(`avcC is truncated in the length of ${what} ${i}`);
      const len = (bytes[p] << 8) | bytes[p + 1];
      p += 2;
      if (p + len > bytes.length) throw new H264Error(`avcC is truncated in ${what} ${i} (${len} bytes)`);
      list.push(bytes.subarray(p, p + len));
      p += len;
    }
  };
  readSet(bytes[p++] & 0x1f, out.sps, 'SPS');
  if (p >= bytes.length) throw new H264Error('avcC ends before the PPS count');
  readSet(bytes[p++], out.pps, 'PPS');

  // Verdubbelde NAL-kopbytes herstellen. De avcC-kop bevat zelf profiel,
  // beperkingen en niveau, dus na herstel is te controleren dat de SPS hetzelfde
  // zegt.
  out.repaired = false;
  out.sps = out.sps.map((nal) => {
    const { nal: fixed, repaired } = stripDoubledNalHeader(nal);
    if (repaired) out.repaired = true;
    return fixed;
  });
  if (out.repaired) {
    // Dezelfde encoder verdubbelt ook de PPS-kop. Bij een PPS is er niets na te
    // rekenen, dus dit gebeurt alleen als de SPS de verdubbeling aantoont.
    out.pps = out.pps.map((nal) => (
      nal.length > 1 && nal[0] === nal[1] && (nal[0] & 0x1f) === NAL.PPS ? nal.subarray(1) : nal
    ));
    const sps = parseSps(out.sps[0]);
    if (sps.profileIdc !== out.profileIdc || sps.levelIdc !== out.levelIdc) {
      throw new H264Error(
        `avcC reports profile ${out.profileIdc} level ${out.levelIdc}, the SPS after repair ` +
        `profile ${sps.profileIdc} level ${sps.levelIdc}; those two must agree`,
      );
    }
  }
  return out;
}

/** Bouwt een avcC uit parametersets. De eerste SPS bepaalt profiel en niveau. */
export function buildAvcC(spsList, ppsList) {
  if (!spsList.length) throw new H264Error('an avcC without SPS is not possible');
  if (!ppsList.length) throw new H264Error('an avcC without PPS is not possible');
  const sps = spsList[0];
  let size = 7;
  for (const s of spsList) size += 2 + s.length;
  for (const p of ppsList) size += 2 + p.length;
  const out = new Uint8Array(size);
  out[0] = 1;
  out[1] = sps[1]; out[2] = sps[2]; out[3] = sps[3];   // profiel, beperkingen, niveau
  out[4] = 0xff;                                       // 111111 + lengthSizeMinusOne = 3
  out[5] = 0xe0 | (spsList.length & 0x1f);
  let p = 6;
  const write = (list) => {
    for (const nal of list) {
      out[p] = nal.length >> 8; out[p + 1] = nal.length & 0xff;
      out.set(nal, p + 2);
      p += 2 + nal.length;
    }
  };
  write(spsList);
  out[p++] = ppsList.length;
  write(ppsList);
  return out;
}

/**
 * Splitst een Annex B-stream in NAL-eenheden (startcodes 00 00 01 of 00 00 00 01).
 * Trailing nulbytes horen bij de startcode van de volgende eenheid en worden
 * afgeknipt; anders krijgt elke NAL er een paar mee die er niet in horen.
 */
export function splitAnnexB(bytes) {
  const nals = [];
  let i = 0;
  const isStart = (p) => p + 2 < bytes.length && bytes[p] === 0 && bytes[p + 1] === 0 && bytes[p + 2] === 1;
  while (i + 2 < bytes.length && !isStart(i)) i++;
  if (i + 2 >= bytes.length) return nals;
  i += 3;
  let start = i;
  while (i + 2 < bytes.length) {
    if (isStart(i)) {
      let end = i;
      while (end > start && bytes[end - 1] === 0) end--;
      if (end > start) nals.push(bytes.subarray(start, end));
      i += 3;
      start = i;
    } else i++;
  }
  let end = bytes.length;
  while (end > start && bytes[end - 1] === 0) end--;
  if (end > start) nals.push(bytes.subarray(start, end));
  return nals;
}

/** Lengteprefix van 4 bytes voor een reeks NAL's, zoals avc1-samples ze dragen. */
export function lengthPrefix(nals) {
  let size = 0;
  for (const n of nals) size += 4 + n.length;
  const out = new Uint8Array(size);
  let p = 0;
  for (const n of nals) {
    out[p] = (n.length >>> 24) & 0xff; out[p + 1] = (n.length >>> 16) & 0xff;
    out[p + 2] = (n.length >>> 8) & 0xff; out[p + 3] = n.length & 0xff;
    out.set(n, p + 4);
    p += 4 + n.length;
  }
  return out;
}

/**
 * Annex B -> samples met lengteprefix, plus de avcC uit de parametersets.
 *
 * Een access unit (één beeld) begint bij een VCL-NAL waarvan
 * `first_mb_in_slice` nul is. Dat is een ue(v) direct na de kopbyte; alleen
 * naar NAL-types kijken zou een beeld uit meerdere slices in evenveel
 * "beelden" splitsen.
 *
 * SPS en PPS gaan naar de avcC en niet in de samples: dat is de avc1-conventie,
 * en WebCodecs doet met `avc: { format: 'avc' }` hetzelfde.
 *
 * @param {Uint8Array} bytes
 * @returns {{samples: {data: Uint8Array, keyFrame: boolean}[], avcC: Uint8Array, sps: object}}
 */
export function annexBToSamples(bytes) {
  const nals = splitAnnexB(bytes);
  if (!nals.length) throw new H264Error('no start code found: this is not an Annex B stream');

  const spsList = [];
  const ppsList = [];
  const samples = [];
  let current = [];
  let hasVcl = false;
  let isIdr = false;

  const flush = () => {
    if (!current.length) return;
    samples.push({ data: lengthPrefix(current), keyFrame: isIdr });
    current = [];
    hasVcl = false;
    isIdr = false;
  };

  for (const nal of nals) {
    const type = nal[0] & 0x1f;
    if (type === NAL.SPS) {
      if (!spsList.some((s) => sameBytes(s, nal))) spsList.push(nal);
      continue;
    }
    if (type === NAL.PPS) {
      if (!ppsList.some((s) => sameBytes(s, nal))) ppsList.push(nal);
      continue;
    }
    if (type === NAL.AUD || type === NAL.FILLER ||
        type === NAL.END_SEQ || type === NAL.END_STREAM) continue;

    const vcl = type >= NAL.SLICE && type <= NAL.IDR;
    if (vcl) {
      const first = new BitReader(unescapeRbsp(nal), 8).ue();   // first_mb_in_slice
      if (first === 0 && hasVcl) flush();
      hasVcl = true;
      if (type === NAL.IDR) isIdr = true;
    } else if (hasVcl) {
      // Een SEI ná de slices hoort bij het volgende beeld.
      flush();
    }
    current.push(nal);
  }
  flush();

  if (!samples.length) throw new H264Error('no access unit found in the Annex B stream');
  if (!samples[0].keyFrame) throw new H264Error('the stream does not start with an IDR: it cannot be opened that way');
  return { samples, avcC: buildAvcC(spsList, ppsList), sps: parseSps(spsList[0]) };
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
