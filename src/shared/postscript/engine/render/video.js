// WebCodecs-aansturing: canvas -> gecodeerde H.264-samples.
//
// Net als bij JPEG komt de codec uit de browser. Dit bestand regelt wat
// WebCodecs aan de aanroeper overlaat:
//
//  1. `VideoEncoder` levert de avcC één keer, in de metadata van de eerste
//     chunk. Zonder die avcC heeft de stream geen parametersets en opent het
//     bestand nergens. Zonder `avc: { format: 'avc' }` mag de browser bovendien
//     Annex B teruggeven, en dan kloppen de lengteprefixen in de samples niet.
//  2. Beeldvolgorde. B-frames komen in een andere volgorde uit de encoder dan
//     ze erin gingen, en dan heeft een MP4 een `ctts`-tabel nodig. De standaard
//     is daarom Constrained Baseline: dat profiel kent geen B-slices.
//     `latencyMode` sluit B-frames niet uit en wordt niet gezet, want Safari
//     weigert er elke codering op. Als controle achteraf moeten de tijdstempels
//     oplopend terugkomen; anders wordt de uitvoer geweigerd.
//  3. Backpressure. Zonder wachten zet een lus van 300 beelden evenveel
//     ongecodeerde frames (volle bitmaps) in de wachtrij.
//
// De module gebruikt alleen de platformadapter, geen globals, en is daardoor te
// testen tegen een mock van het WebCodecs-contract.

import { UnsupportedError } from '../platform.js';
import { MEDIA_TIMESCALE } from './mp4.js';
import { rgbaToI420, I420_COLOUR_SPACE } from './yuv.js';

export class VideoError extends Error {
  constructor(message) { super(message); this.name = 'VideoError'; }
}

// Constrained Baseline (profiel 0x42, vlaggen 0xe0), zonder B-slices (zie punt 2
// boven). Main levert op dit materiaal weinig op: egale vlakken met harde
// randen zitten al ver onder de bitsnelheid. Met `video.codec` is Main of High
// te kiezen; dan geldt de tijdstempelcontrole als vangnet.
//
// Het niveau groeit mee met het beeld. Per niveau geeft H.264 (bijlage A) een
// maximum aan macroblokken per beeld (MaxFS), per seconde (MaxMBPS) en per
// zijde (sqrt(8 * MaxFS)); het laagste niveau vanaf 4.0 dat alle drie haalt
// wordt gekozen. Past zelfs 6.2 niet, dan wordt 6.2 gevraagd en wijst
// `isConfigSupported` het af; de aanroeper valt dan terug op losse beelden.
// Dezelfde controle bepaalt of de browser het hogere niveau kan coderen
// (hardware stopt vaak bij 4K).
const PROFILE_PREFIX = 'avc1.42e0';
const LEVELS = [
  { idc: 0x28, maxFs: 8192, maxMbps: 245760 },      // 4.0
  { idc: 0x2a, maxFs: 8704, maxMbps: 522240 },      // 4.2
  { idc: 0x32, maxFs: 22080, maxMbps: 589824 },     // 5.0
  { idc: 0x33, maxFs: 36864, maxMbps: 983040 },     // 5.1
  { idc: 0x34, maxFs: 36864, maxMbps: 2073600 },    // 5.2
  { idc: 0x3c, maxFs: 139264, maxMbps: 4177920 },   // 6.0
  { idc: 0x3d, maxFs: 139264, maxMbps: 8355840 },   // 6.1
  { idc: 0x3e, maxFs: 139264, maxMbps: 16711680 },  // 6.2
];
const MAX_QUEUE = 4;

/** De codecstring voor een beeld van width x height bij fps: Constrained Baseline op het laagste niveau dat past. */
export function defaultCodec(width, height, fps) {
  const mbW = Math.ceil(width / 16);
  const mbH = Math.ceil(height / 16);
  const frameMbs = mbW * mbH;
  const fits = (level) => frameMbs <= level.maxFs
    && frameMbs * fps <= level.maxMbps
    && Math.max(mbW, mbH) <= Math.floor(Math.sqrt(8 * level.maxFs));
  const level = LEVELS.find(fits) || LEVELS[LEVELS.length - 1];
  return PROFILE_PREFIX + level.idc.toString(16).padStart(2, '0');
}

/**
 * Bitsnelheid uit de kwaliteitsinstelling, als de aanroeper er zelf geen noemt.
 *
 * De formule is grof: plotmateriaal bestaat uit egale vlakken met harde randen
 * en zit ver onder wat film nodig heeft. `video.bitrate` zet een eigen waarde.
 */
export function deriveBitrate(width, height, options) {
  if (options.video.bitrate !== null) return Math.round(options.video.bitrate);
  const bitsPerPixel = 0.05 + 0.25 * options.quality;
  const raw = width * height * options.video.fps * bitsPerPixel;
  return Math.max(100000, Math.round(raw / 1000) * 1000);
}

/** De VideoEncoderConfig. Apart, zodat een test hem kan lezen. */
export function videoEncoderConfig(width, height, options) {
  return {
    codec: options.video.codec || defaultCodec(width, height, options.video.fps),
    width,
    height,
    bitrate: deriveBitrate(width, height, options),
    framerate: options.video.fps,
    // 'avc' = lengteprefixen in plaats van startcodes, en de parametersets in de
    // metadata: wat een avc1-track nodig heeft.
    avc: { format: 'avc' },
    // Geen latencyMode: zie punt 2 in de kop.
  };
}

function microToUnits(us, timescale) {
  return Math.round((us * timescale) / 1e6);
}

/**
 * Het beeld dat de encoder krijgt.
 *
 * `'canvas'` geeft het canvas rechtstreeks en laat de browser RGB naar YUV
 * omzetten. `'i420'` (de standaard) doet die conversie zelf en geeft de
 * kleurruimte expliciet mee; zie yuv.js voor de reden.
 */
function maakFrame(platform, canvas, ctx, width, height, init, bron) {
  if (bron === 'canvas') return platform.createVideoFrame(canvas, init);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  return platform.createVideoFrame(rgbaToI420(rgba, width, height), {
    ...init,
    format: 'I420',
    codedWidth: width,
    codedHeight: height,
    colorSpace: I420_COLOUR_SPACE,
  });
}

/**
 * Codeert `frameCount` beelden en levert de samples voor de muxer.
 *
 * @param {object} spec
 * @param {object} spec.platform platformadapter
 * @param {object} spec.canvas   het canvas dat per beeld opnieuw beschreven wordt
 * @param {object} [spec.ctx]    de 2D-context van dat canvas; alleen nodig bij
 *   pixelSource 'i420'
 * @param {number} spec.width
 * @param {number} spec.height
 * @param {number} spec.frameCount
 * @param {(index: number) => void | Promise<void>} spec.drawFrame tekent beeld i
 * @param {object} spec.options genormaliseerde opties
 * @param {(done: number, total: number) => void} [spec.onProgress]
 * @param {number} [spec.timescale]
 * @returns {Promise<{samples: object[], avcC: Uint8Array, config: object, stats: object}>}
 */
export async function encodeVideo(spec) {
  const {
    platform, canvas, width, height, frameCount, drawFrame, options,
    onProgress = null, timescale = MEDIA_TIMESCALE,
  } = spec;

  if (typeof platform.createVideoEncoder !== 'function' || typeof platform.createVideoFrame !== 'function') {
    throw new UnsupportedError(
      'this platform adapter has no WebCodecs; making an MP4 requires a browser with VideoEncoder',
    );
  }
  if (!Number.isInteger(frameCount) || frameCount < 1) {
    throw new VideoError(`a video of ${frameCount} frames does not exist`);
  }

  const config = videoEncoderConfig(width, height, options);
  if (typeof platform.videoEncoderSupport === 'function') {
    const support = await platform.videoEncoderSupport(config);
    if (support && support.supported === false) {
      throw new UnsupportedError(
        `this browser does not encode ${config.codec} at ${width}x${height}; ` +
        'choose a lower dpi or another video.codec',
      );
    }
  }

  const chunks = [];
  let description = null;
  let failure = null;

  const encoder = platform.createVideoEncoder({
    output(chunk, metadata) {
      // De avcC komt één keer langs, bij de eerste chunk. Sommige browsers
      // sturen hem bij elk keyframe opnieuw; de eerste is leidend.
      const desc = metadata && metadata.decoderConfig && metadata.decoderConfig.description;
      if (desc && !description) {
        description = desc instanceof Uint8Array
          ? desc.slice()
          : new Uint8Array(ArrayBuffer.isView(desc) ? desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength) : desc.slice(0));
      }
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ data, timestamp: chunk.timestamp, keyFrame: chunk.type === 'key' });
    },
    error(err) { if (!failure) failure = err; },
  });

  const keyEvery = Math.max(1, Math.round(options.video.keyFrameEvery));
  const fps = options.video.fps;
  let requestedKeys = 0;
  let bron = options.video.pixelSource;
  let terugval = null;
  // De context komt van de aanroeper: createRasterTarget vraagt hem aan met
  // `willReadFrequently`, en een tweede aanvraag hier zou die attributen verbergen.
  const ctx = bron === 'i420' ? (spec.ctx || canvas.getContext('2d')) : null;

  try {
    encoder.configure(config);
    for (let i = 0; i < frameCount; i++) {
      if (failure) break;
      await drawFrame(i);
      const timestamp = Math.round((i * 1e6) / fps);
      const duration = Math.round(1e6 / fps);
      let frame;
      try {
        frame = maakFrame(platform, canvas, ctx, width, height, { timestamp, duration }, bron);
      } catch (err) {
        // Eén keer terugvallen op het canvas, en dat melden: een platform dat geen
        // buffer-frame aanneemt kan zo toch een film maken, en in de uitvoer is
        // te zien dat de kleurconversie van de browser kwam.
        if (bron === 'canvas') throw err;
        terugval = `${err.name}: ${err.message}`;
        bron = 'canvas';
        frame = maakFrame(platform, canvas, ctx, width, height, { timestamp, duration }, bron);
      }
      const keyFrame = i % keyEvery === 0;
      if (keyFrame) requestedKeys++;
      try {
        encoder.encode(frame, { keyFrame });
      } finally {
        // Een VideoFrame houdt een bitmap vast tot hij expliciet gesloten wordt.
        frame.close();
      }
      if (onProgress) onProgress(i + 1, frameCount);
      await waitForQueue(encoder, MAX_QUEUE);
    }
    if (!failure) await encoder.flush();
  } finally {
    try { encoder.close(); } catch { /* een encoder die al stuk is, hoeft niet netjes dicht */ }
  }

  if (failure) {
    throw new VideoError(`the browser's encoder reported an error: ${failure.message || failure}`);
  }
  if (chunks.length !== frameCount) {
    throw new VideoError(
      `${frameCount} frames in, ${chunks.length} out; the encoder dropped frames`,
    );
  }
  if (!description) {
    throw new VideoError(
      'the encoder returned no decoderConfig.description: without avcC (SPS and PPS) ' +
      'no file can be made that opens. This happens when the configuration did not ask for ' +
      "avc: { format: 'avc' }.",
    );
  }

  for (let i = 1; i < chunks.length; i++) {
    if (chunks[i].timestamp <= chunks[i - 1].timestamp) {
      throw new VideoError(
        `chunk ${i} comes back with timestamp ${chunks[i].timestamp} µs, not later than ` +
        `${chunks[i - 1].timestamp} µs of chunk ${i - 1}. That means B-frames, and those ` +
        'require a ctts table that this muxer deliberately does not write.',
      );
    }
  }
  if (!chunks[0].keyFrame) {
    throw new VideoError('the first frame did not come back as a keyframe; the file could not be opened');
  }

  const nominal = Math.max(1, Math.round(timescale / fps));
  const samples = chunks.map((c, i) => {
    const start = microToUnits(c.timestamp, timescale);
    const next = i + 1 < chunks.length ? microToUnits(chunks[i + 1].timestamp, timescale) : start + nominal;
    return { data: c.data, duration: Math.max(1, next - start), keyFrame: c.keyFrame };
  });

  return {
    samples,
    avcC: description,
    config,
    stats: {
      frames: frameCount,
      keyFrames: samples.reduce((n, s) => n + (s.keyFrame ? 1 : 0), 0),
      requestedKeyFrames: requestedKeys,
      bitrate: config.bitrate,
      codec: config.codec,
      pixelSource: bron,
      pixelSourceFallback: terugval,
      encodedBytes: samples.reduce((n, s) => n + s.data.length, 0),
    },
  };
}

/**
 * Wacht tot de wachtrij van de encoder is geslonken.
 *
 * `dequeue` is het signaal dat WebCodecs hiervoor heeft. Kent de encoder het
 * niet, dan wordt er niet gewacht.
 */
export function waitForQueue(encoder, max) {
  if (typeof encoder.encodeQueueSize !== 'number' || encoder.encodeQueueSize <= max) return Promise.resolve();
  if (typeof encoder.addEventListener !== 'function') return Promise.resolve();
  return new Promise((resolve) => {
    const onDequeue = () => {
      if (encoder.encodeQueueSize > max) return;
      encoder.removeEventListener('dequeue', onDequeue);
      resolve();
    };
    encoder.addEventListener('dequeue', onDequeue);
  });
}
