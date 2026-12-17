// Eén gedeeld options-object voor alle backends.
//
// `normaliseOptions` vult defaults in, valideert en weigert onbekende sleutels.
// Een typfout in `quality` of `crop` zou anders ongemerkt de default gebruiken.

export const DEFAULTS = {
  format: 'svg',
  page: { widthPt: 612, heightPt: 792, background: 0xffffff },
  crop: 'ink',
  pad: 0,
  trimFuzz: 0,
  dpi: 150,
  compression: 'lossless',
  quality: 0.92,
  precision: 2,
  text: 'render',
  fontSubstitution: null,
  fastpath: true,
  optimise: { groupByColour: 'runs', seamFix: true, paletteWhenPossible: true },
  svg: { gzip: false },
  pdf: { compressStreams: true, rasterFallback: false, producerDate: null },
  // video.colour: 'auto' neemt over wat de bitstream in zijn VUI zegt, null laat de
  // colr-box weg, en een object {fullRange, primaries, transfer, matrix} legt het
  // zelf vast, voor als de encoder niets meldt.
  video: {
    fps: 2, bitrate: null, codec: null, keyFrameEvery: 30, padToEven: true,
    colour: 'auto', pixelSource: 'i420',
  },
  provenance: 'brief',
  date: null,
  deterministic: false,
  maxInputBytes: 64 * 1024 * 1024,
};

const FORMATS = ['svg', 'pdf', 'png', 'jpeg', 'mp4', 'json'];
const PROVENANCE = ['none', 'brief', 'full'];
const CROPS = ['ink', 'page', 'unclipped'];
const COMPRESSIONS = ['lossless', 'lossy'];
const TEXT_MODES = ['render', 'skip'];
const GROUPINGS = ['off', 'runs', 'global'];
const PIXEL_SOURCES = ['canvas', 'i420'];

export class OptionError extends Error {
  constructor(message) { super(message); this.name = 'OptionError'; }
}

function checkKeys(given, allowed, path) {
  for (const k of Object.keys(given)) {
    if (!(k in allowed)) {
      throw new OptionError(`unknown option '${path}${k}' (expected: ${Object.keys(allowed).join(', ')})`);
    }
  }
}

function mergeGroup(name, given, defaults) {
  if (given === undefined) return { ...defaults };
  if (given === null || typeof given !== 'object') {
    throw new OptionError(`option '${name}' must be an object`);
  }
  checkKeys(given, defaults, `${name}.`);
  return { ...defaults, ...given };
}

function oneOf(name, value, allowed) {
  if (!allowed.includes(value)) {
    throw new OptionError(`option '${name}' must be one of [${allowed.join(', ')}], got ${JSON.stringify(value)}`);
  }
  return value;
}

function positive(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new OptionError(`option '${name}' must be a positive number, got ${JSON.stringify(value)}`);
  }
  return value;
}

export function normaliseOptions(given = {}) {
  if (given === null || typeof given !== 'object') throw new OptionError('options must be an object');
  checkKeys(given, DEFAULTS, '');

  const o = {
    format: oneOf('format', given.format ?? DEFAULTS.format, FORMATS),
    page: mergeGroup('page', given.page, DEFAULTS.page),
    pad: given.pad ?? DEFAULTS.pad,
    trimFuzz: given.trimFuzz ?? DEFAULTS.trimFuzz,
    dpi: positive('dpi', given.dpi ?? DEFAULTS.dpi),
    compression: oneOf('compression', given.compression ?? DEFAULTS.compression, COMPRESSIONS),
    quality: given.quality ?? DEFAULTS.quality,
    precision: given.precision ?? DEFAULTS.precision,
    text: oneOf('text', given.text ?? DEFAULTS.text, TEXT_MODES),
    fontSubstitution: given.fontSubstitution ?? DEFAULTS.fontSubstitution,
    fastpath: given.fastpath ?? DEFAULTS.fastpath,
    optimise: mergeGroup('optimise', given.optimise, DEFAULTS.optimise),
    svg: mergeGroup('svg', given.svg, DEFAULTS.svg),
    pdf: mergeGroup('pdf', given.pdf, DEFAULTS.pdf),
    video: mergeGroup('video', given.video, DEFAULTS.video),
    provenance: oneOf('provenance', given.provenance ?? DEFAULTS.provenance, PROVENANCE),
    date: given.date ?? DEFAULTS.date,
    deterministic: given.deterministic ?? DEFAULTS.deterministic,
    maxInputBytes: positive('maxInputBytes', given.maxInputBytes ?? DEFAULTS.maxInputBytes),
  };

  const crop = given.crop ?? DEFAULTS.crop;
  if (typeof crop === 'string') o.crop = oneOf('crop', crop, CROPS);
  else if (crop && typeof crop === 'object') {
    for (const k of ['x', 'y', 'w', 'h']) {
      if (typeof crop[k] !== 'number' || !Number.isFinite(crop[k])) {
        throw new OptionError(`crop.${k} must be a number`);
      }
    }
    if (crop.w <= 0 || crop.h <= 0) throw new OptionError('crop.w and crop.h must be positive');
    o.crop = { x: crop.x, y: crop.y, w: crop.w, h: crop.h };
  } else throw new OptionError(`option 'crop' must be 'ink' | 'page' | 'unclipped' | {x,y,w,h}`);

  positive('page.widthPt', o.page.widthPt);
  positive('page.heightPt', o.page.heightPt);
  // null = geen achtergrond. PNG krijgt dan een transparant kanaal; bij SVG en PDF
  // vervalt de achtergrondrechthoek. Het raakt ook de meting: zonder
  // achtergrondkleur telt elke verf als inkt, ook wit.
  if (o.page.background !== null &&
      (!Number.isInteger(o.page.background) || o.page.background < 0 || o.page.background > 0xffffff)) {
    throw new OptionError('page.background must be 0x000000..0xFFFFFF or null');
  }
  // JPEG heeft geen alfakanaal, en een PDF-beeld alleen via een aparte /SMask.
  // Een canvas zet doorzichtige pixels op zwart zodra het doelformaat geen alfa
  // kent; deze controle geeft in plaats daarvan een foutmelding.
  const rasterPdf = o.format === 'pdf' && (o.compression === 'lossy' || o.pdf.rasterFallback);
  if (o.page.background === null && (o.format === 'jpeg' || o.format === 'mp4' || rasterPdf)) {
    const wat = o.format === 'pdf' ? 'a rasterised PDF' : `format '${o.format}'`;
    throw new OptionError(
      `page.background must not be null for ${wat}: ` +
      'that format has no alpha channel, so transparent would become black',
    );
  }
  if (o.quality < 0 || o.quality > 1) throw new OptionError('quality must be within [0, 1]');
  if (!Number.isInteger(o.precision) || o.precision < 0 || o.precision > 6) {
    throw new OptionError('precision must be an integer 0..6');
  }
  oneOf('optimise.groupByColour', o.optimise.groupByColour, GROUPINGS);
  positive('video.fps', o.video.fps);
  if (!Number.isInteger(o.video.keyFrameEvery) || o.video.keyFrameEvery < 1) {
    throw new OptionError('video.keyFrameEvery must be an integer >= 1');
  }
  if (o.video.bitrate !== null) positive('video.bitrate', o.video.bitrate);
  if (o.video.codec !== null && typeof o.video.codec !== 'string') {
    throw new OptionError('video.codec must be a codec string (e.g. avc1.4d0028) or null');
  }
  // Een MP4-track die geen avc1 is, heeft een andere configuratiebox nodig
  // (hvcC, av1C) en een andere sample-opmaak. Daarom wordt hij hier geweigerd.
  if (o.video.codec !== null && !/^avc1\./.test(o.video.codec)) {
    throw new OptionError(
      `video.codec '${o.video.codec}' is not supported: this muxer writes an ` +
      'avc1 track (H.264), so the codec string must start with avc1.',
    );
  }

  oneOf('video.pixelSource', o.video.pixelSource, PIXEL_SOURCES);

  // video.colour: 'auto' | null | {fullRange, primaries, transfer, matrix}. De drie
  // kengetallen zijn 8-bits codes uit H.273; 2 betekent daar 'onbepaald'. Bij een
  // verkeerde waarde neemt een speler een kleurruimte aan die niet klopt.
  if (o.video.colour !== 'auto' && o.video.colour !== null) {
    const c = o.video.colour;
    if (typeof c !== 'object') {
      throw new OptionError("video.colour must be 'auto', null or an object");
    }
    checkKeys(c, { fullRange: 0, primaries: 0, transfer: 0, matrix: 0 }, 'video.colour.');
    if (typeof c.fullRange !== 'boolean') {
      throw new OptionError('video.colour.fullRange must be true or false');
    }
    for (const k of ['primaries', 'transfer', 'matrix']) {
      if (!Number.isInteger(c[k]) || c[k] < 0 || c[k] > 255) {
        throw new OptionError(`video.colour.${k} must be an integer 0..255 (H.273 code)`);
      }
    }
  }

  // Een datum is het enige niet-reproduceerbare in de keten, dus hij moet van
  // buiten komen en een geldige Date zijn. Een string zou 'Invalid Date' opleveren.
  if (o.date !== null && !(o.date instanceof Date && Number.isFinite(o.date.getTime()))) {
    throw new OptionError("option 'date' must be a valid Date or null");
  }
  if (o.pdf.producerDate !== null &&
      !(o.pdf.producerDate instanceof Date && Number.isFinite(o.pdf.producerDate.getTime()))) {
    throw new OptionError("option 'pdf.producerDate' must be a valid Date or null");
  }

  // Lossy SVG mag ruwer afronden; alleen als de aanroeper zelf niets zei.
  if (o.compression === 'lossy' && given.precision === undefined && o.format === 'svg') o.precision = 1;

  return o;
}
