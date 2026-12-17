// Publieke API van de engine: het enige bestand dat aanroepers importeren (in de
// praktijk convert.worker.js).
//
// Dit bestand en alles eronder noemt geen browser-global; alle contact met de
// browser loopt via de adapter uit platform.js. Daardoor blijven parsen, meten
// en schrijven zuiver rekenwerk.

import { Interpreter } from './parser/interpreter.js';
import { DisplayList } from './ir/display_list.js';
import { replay } from './ir/replay.js';
import {
  resolveCrop, measure, boxToPixels, boxWidth, boxHeight,
  MeasureSink, measureOptions, cropWithoutMeasure, cropFromBoxes,
} from './ir/measure.js';
import { normaliseOptions, OptionError } from './options.js';
import { ByteWriter } from './util/bytes.js';
import { SvgSink } from './render/svg.js';
import {
  PdfContentSink, assemblePdf, assembleRasterPdf, rasterPdfImage, openStreamingPdf,
} from './render/pdf.js';
import { createRasterTarget, readPixels, evenRasterBox } from './render/canvas.js';
import { encodePng } from './render/png.js';
import { encodeJpeg } from './render/jpeg.js';
import { encodeVideo } from './render/video.js';
import { I420_COLR } from './render/yuv.js';
import { muxMp4, MEDIA_TIMESCALE } from './render/mp4.js';
import { CountingSink, NullSink, RecordingSink } from './ir/sink.js';
import { resolvePlatform } from './platform.js';
import { buildProvenance, provenanceJson, sourceInfo } from './provenance.js';

export { normaliseOptions, DEFAULTS, OptionError } from './options.js';
export { DisplayList } from './ir/display_list.js';
export { replay } from './ir/replay.js';
export {
  measure, resolveCrop, boxToPixels, MeasureSink, measureOptions,
  cropWithoutMeasure, cropFromBoxes,
} from './ir/measure.js';
export { ByteWriter } from './util/bytes.js';
export { OP, OP_NAME, OP_SLOTS } from './ir/opcodes.js';
export { NullSink, CountingSink, RecordingSink } from './ir/sink.js';
export { SvgSink } from './render/svg.js';
export {
  PdfContentSink, assemblePdf, assembleRasterPdf, rasterPdfImage, openStreamingPdf,
} from './render/pdf.js';
export { PdfDocument, pdfDate } from './render/pdf_objects.js';
export { CanvasSink, createRasterTarget, readPixels, rasterSize } from './render/canvas.js';
export { encodePng, analysePixels, filterScanlines, crc32, PNG } from './render/png.js';
export {
  muxMp4, checkNalChain, MEDIA_TIMESCALE, Mp4Error,
} from './render/mp4.js';
export {
  parseSps, parseAvcC, buildAvcC, splitAnnexB, lengthPrefix, annexBToSamples,
  codecString, profileName, unescapeRbsp, BitReader, NAL, H264Error,
} from './render/h264.js';
export {
  encodeVideo, videoEncoderConfig, deriveBitrate, waitForQueue, VideoError,
} from './render/video.js';
export {
  encodeJpeg, parseJpeg, setJpegDensity, pdfColourSpaceFor, sofName, JpegError,
} from './render/jpeg.js';
export { Scanner, T } from './parser/scanner.js';
export { Interpreter } from './parser/interpreter.js';
export {
  PostscriptError, UnsupportedOperatorError, UndefinedNameError, StackError,
} from './parser/errors.js';
export { UnsupportedError, resolvePlatform } from './platform.js';
export { hexRgb, packRgb } from './parser/colours.js';
export {
  buildProvenance, provenanceFor, provenanceJson, optionDiff, sourceInfo,
  generator, isoDate, VERSION, TOOL,
} from './provenance.js';

/**
 * Hangt het herkomstrecord aan de opties.
 *
 * De digest kost een extra pass over alle bytes, dus die wordt alleen gemaakt
 * bij `provenance: 'full'`, en dan pas is er ook een platformadapter nodig.
 */
async function attachProvenance(o, source, box, platformOverride) {
  if (o.provenance !== 'full') {
    o.__provenance = buildProvenance(o, { box });
    return o.__provenance;
  }
  const platform = await resolvePlatform(platformOverride);
  const extra = { box, source: await sourceInfo(platform, source) };
  if (Array.isArray(source)) extra.frames = source.length;
  o.__provenance = buildProvenance(o, extra);
  return o.__provenance;
}

/**
 * Streaming parse: constante geheugenlast, geen tussenopslag.
 * @param {Uint8Array} bytes
 * @param {object} sink
 * @param {object} [options]
 */
export function parsePostscript(bytes, sink, options = {}) {
  const o = options.__normalised ? options : normaliseOptions(options);
  if (bytes.length > o.maxInputBytes) {
    throw new RangeError(`input is ${bytes.length} bytes, more than maxInputBytes (${o.maxInputBytes})`);
  }
  const interp = new Interpreter(bytes, sink, { fastpath: o.fastpath });
  interp.run();
  return interp.stats;
}

/**
 * Eén recorder-pass naar een display list.
 * @param {Uint8Array} bytes
 * @param {object} [options]
 * @returns {{displayList: DisplayList, stats: object}}
 */
export function buildDisplayList(bytes, options = {}) {
  const o = options.__normalised ? options : normaliseOptions(options);
  const dl = new DisplayList();
  const stats = parsePostscript(bytes, dl, { ...o, __normalised: true });
  return { displayList: dl, stats };
}

/**
 * Volledige conversie. Geeft bytes plus metadata over wat er gerenderd is.
 *
 * @param {Uint8Array} bytes  ruwe PostScript
 * @param {object} [userOptions]
 * @param {object} [platformOverride] platformadapter; standaard die uit
 *   platform.js. Hiermee kan een aanroeper een mock meegeven.
 * @returns {Promise<{output: Uint8Array, mediaType: string, info: object}>}
 */
export async function renderPostscript(bytes, userOptions = {}, platformOverride = undefined) {
  const o = normaliseOptions(userOptions);
  const { displayList, stats } = buildDisplayList(bytes, { ...o, __normalised: true });
  const crop = resolveCrop(displayList, o);
  await attachProvenance(o, bytes, crop.box, platformOverride);
  const info = {
    format: o.format,
    stats,
    ops: displayList.length,
    box: crop.box,
    pageBox: crop.pageBox,
    blank: crop.empty,
    widthPt: boxWidth(crop.box),
    heightPt: boxHeight(crop.box),
    pixels: boxToPixels(crop.box, crop.pageBox, o.dpi),
  };

  switch (o.format) {
    case 'json':
      return {
        output: new TextEncoder().encode(JSON.stringify(describe(displayList, crop, o, stats), null, 2)),
        mediaType: 'application/json',
        info,
      };
    case 'svg': {
      const sink = new SvgSink(crop.box, o);
      replay(displayList, sink);
      let output = sink.result();
      let mediaType = 'image/svg+xml';
      if (o.svg.gzip) {
        const platform = await resolvePlatform(platformOverride);
        output = await platform.compress(output, 'gzip');
        mediaType = 'image/svg+xml';
        info.gzipped = true;
      }
      info.svg = sink.counts;
      return { output, mediaType, info };
    }
    case 'pdf': {
      // Een gerasterde pagina in plaats van vectoren: dat is wat 'lossy' voor
      // PDF betekent, en wat rasterFallback verliesvrij doet. Rasteren kan alleen
      // in de browser.
      if (o.compression === 'lossy' || o.pdf.rasterFallback) {
        const platform = await resolvePlatform(platformOverride);
        const target = createRasterTarget(platform, crop.box, o);
        replay(displayList, target.sink);
        const image = await rasterPdfImage(target, o, platform);
        const { bytes: output, objects } = assembleRasterPdf(image, crop.box, o);
        info.pdf = {
          ...target.sink.counts, objects, raster: true,
          width: image.width, height: image.height,
          filter: image.filter, colourSpace: image.colourSpace,
        };
        return { output, mediaType: 'application/pdf', info };
      }
      const sink = new PdfContentSink(crop.box, o);
      replay(displayList, sink);
      const platform = await resolvePlatform(platformOverride);
      const { bytes: output, objects, compressed } = await assemblePdf(sink, crop.box, o, platform);
      info.pdf = { ...sink.counts, objects, compressed, raster: false };
      return { output, mediaType: 'application/pdf', info };
    }
    case 'png': {
      const platform = await resolvePlatform(platformOverride);
      const target = createRasterTarget(platform, crop.box, o);
      replay(displayList, target.sink);
      const px = readPixels(target.ctx, target.width, target.height);
      const png = await encodePng(px, target.width, target.height, o, platform);
      info.png = {
        ...target.sink.counts,
        width: target.width,
        height: target.height,
        colourType: png.colourType,
        colours: png.colours,
        filtered: png.filtered,
      };
      return { output: png.bytes, mediaType: 'image/png', info };
    }
    case 'jpeg': {
      // Anders dan bij PNG worden de pixels niet teruggelezen: de encoder van de
      // browser leest het canvas zelf. Er is dus geen tussenbuffer van
      // breedte*hoogte*4 bytes.
      const platform = await resolvePlatform(platformOverride);
      const target = createRasterTarget(platform, crop.box, o);
      replay(displayList, target.sink);
      const { bytes: output, info: jpeg } = await encodeJpeg(target.canvas, o, platform);
      info.jpeg = {
        ...target.sink.counts,
        width: jpeg.width,
        height: jpeg.height,
        components: jpeg.components,
        quality: o.quality,
        baseline: jpeg.baseline,
        progressive: jpeg.progressive,
      };
      return { output, mediaType: 'image/jpeg', info };
    }
    case 'mp4':
      // Eén PostScript-bestand is één beeld. Een film uit een reeks bestanden is
      // een aparte aanroep, omdat de croprechthoek over alle beelden gelijk moet zijn.
      throw new OptionError(
        "format 'mp4' makes a video from several PostScript files; use " +
        'renderPostscriptVideo(frames, options). A single frame is fine too: pass a list of one.',
      );
    default:
      // Onbereikbaar zolang FORMATS in options.js en de takken hierboven
      // overeenkomen; vangnet voor een nieuw formaat zonder tak.
      throw new Error(`format '${o.format}' is listed in options.js but has no branch here`);
  }
}

// De formaten die niet kunnen streamen, met de reden. Rasteren vult eerst een
// volledige pixelbuffer, dus daar valt niets te streamen.
const NOT_STREAMABLE = {
  png: 'a PNG is filtered and deflated from a complete pixel buffer; that buffer exists in full either way',
  jpeg: "the browser's encoder returns the whole file in one go",
  mp4: 'a video first needs a measuring pass over all frames and then an encoder that buffers on its own',
  json: 'json is a summary of a few hundred bytes; there is nothing to stream',
};

/**
 * Conversie zonder display list, met de uitvoer in chunks.
 *
 * Anders dan renderPostscript parset deze functie het bestand twee keer, in
 * plaats van één parse plus een display list. Bij grote invoer scheelt dat
 * geheugen: voor een plot van 7,9 MB is de display list 18,4 MB aan typed
 * arrays. Streaming houdt alleen de invoer en één chunk vast.
 *
 * Bij `crop: 'page'` of een expliciete rechthoek vervalt de meetpass en wordt
 * het bestand één keer gelezen.
 *
 * Wat niet streamt staat in NOT_STREAMABLE hierboven, en verder:
 *  - `optimise.groupByColour: 'global'` verzamelt per kleur over het hele
 *    bestand voordat er iets geschreven kan worden. 'runs' groepeert alleen
 *    opeenvolgende primitieven en kan wel.
 *  - `svg.gzip` en een gecomprimeerde PDF-contentstream: een deflate-stream is
 *    één geheel en de compressor is asynchroon, terwijl het parsen synchroon is.
 *    gzip wordt daarom geweigerd; bij PDF wordt de contentstream eerst
 *    opgebouwd (zie hieronder), omdat een ongecomprimeerde PDF zeven keer zo
 *    groot is.
 *
 * @param {Uint8Array} bytes
 * @param {object} [userOptions]
 * @param {{onChunk: (chunk: Uint8Array) => void, platform?: object, chunkBytes?: number}} hooks
 * @returns {Promise<{mediaType: string, info: object}>}
 */
export async function renderPostscriptStream(bytes, userOptions = {}, hooks = {}) {
  if (typeof hooks.onChunk !== 'function') {
    throw new OptionError('renderPostscriptStream requires hooks.onChunk(chunk); the output is not returned');
  }
  const o = normaliseOptions(userOptions);
  if (NOT_STREAMABLE[o.format]) {
    throw new OptionError(
      `format '${o.format}' cannot stream: ${NOT_STREAMABLE[o.format]}. Use renderPostscript().`,
    );
  }
  if (o.format === 'pdf' && (o.compression === 'lossy' || o.pdf.rasterFallback)) {
    throw new OptionError(
      'a rasterised PDF cannot stream: a complete image is rasterised first. ' +
      'Use renderPostscript(), or leave out compression/rasterFallback for the vector PDF.',
    );
  }
  if (o.optimise.groupByColour === 'global') {
    throw new OptionError(
      "optimise.groupByColour: 'global' cannot stream: that mode collects per colour across the " +
      "whole file and only writes at the end. Use 'runs' (the default) or 'off'.",
    );
  }
  if (o.format === 'svg' && o.svg.gzip) {
    throw new OptionError(
      'svg.gzip cannot stream: a gzip stream is one whole and the compressor is asynchronous, ' +
      'while parsing is synchronous. Use renderPostscript() for .svgz.',
    );
  }

  const chunkBytes = hooks.chunkBytes ?? (1 << 20);
  if (!Number.isInteger(chunkBytes) || chunkBytes < 4096) {
    throw new OptionError('chunkBytes must be an integer >= 4096');
  }

  // --- pass 1: de croprechthoek, zonder records te bewaren ---
  let crop = cropWithoutMeasure(o);
  let measured = false;
  if (crop === null) {
    const ms = new MeasureSink(measureOptions(o));
    parsePostscript(bytes, ms, { ...o, __normalised: true });
    crop = cropFromBoxes(ms.boxes(), o);
    measured = true;
  }

  await attachProvenance(o, bytes, crop.box, hooks.platform);

  let outputBytes = 0;
  let chunks = 0;
  const onChunk = (chunk) => { outputBytes += chunk.length; chunks++; hooks.onChunk(chunk); };

  const info = {
    format: o.format,
    streamed: true,
    measurePass: measured,
    ops: null,                       // er is geen display list om te tellen
    box: crop.box,
    pageBox: crop.pageBox,
    blank: crop.empty,
    widthPt: boxWidth(crop.box),
    heightPt: boxHeight(crop.box),
    pixels: boxToPixels(crop.box, crop.pageBox, o.dpi),
  };

  // --- pass 2: schrijven ---
  if (o.format === 'svg') {
    const w = ByteWriter.chunked(onChunk, chunkBytes);
    const sink = new SvgSink(crop.box, o, w);
    info.stats = parsePostscript(bytes, sink, { ...o, __normalised: true });
    sink.result();
    info.svg = sink.counts;
    info.outputBytes = outputBytes;
    info.chunks = chunks;
    return { mediaType: 'image/svg+xml', info };
  }

  // PDF zonder streamcompressie gaat rechtstreeks het bestand in, met een
  // indirecte /Length die ná de stream staat.
  if (!o.pdf.compressStreams) {
    const w = ByteWriter.chunked(onChunk, chunkBytes);
    const pdf = openStreamingPdf(crop.box, o, w);
    info.stats = parsePostscript(bytes, pdf.sink, { ...o, __normalised: true });
    const { objects, contentBytes } = pdf.finish();
    info.pdf = { ...pdf.sink.counts, objects, compressed: false, raster: false, contentBytes };
    info.outputBytes = outputBytes;
    info.chunks = chunks;
    return { mediaType: 'application/pdf', info };
  }

  // Met compressie wordt de contentstream eerst in zijn geheel opgebouwd:
  // deflate werkt over het hele stuk en `CompressionStream` is asynchroon, dus
  // hij kan niet meelopen met een synchrone parse. Een display list is er niet.
  // `streamed: 'partial'` meldt dat aan de aanroeper.
  info.streamed = 'partial';
  const sink = new PdfContentSink(crop.box, o);
  info.stats = parsePostscript(bytes, sink, { ...o, __normalised: true });
  const platform = await resolvePlatform(hooks.platform);
  const contentBytes = sink.w.n;
  const { bytes: out, objects, compressed } = await assemblePdf(sink, crop.box, o, platform);
  for (let p = 0; p < out.length; p += chunkBytes) onChunk(out.slice(p, Math.min(p + chunkBytes, out.length)));
  info.pdf = { ...sink.counts, objects, compressed, raster: false, contentBytes };
  info.outputBytes = outputBytes;
  info.chunks = chunks;
  return { mediaType: 'application/pdf', info };
}

/**
 * Een reeks PostScript-bestanden -> één MP4.
 *
 * Twee verschillen met renderPostscript:
 *
 *  1. De crop is gedeeld. Met een eigen inkt-box per beeld zou de uitsnede van
 *     beeld tot beeld verspringen. Bij `crop: 'ink'` gaat er daarom eerst een
 *     meetronde over alle bestanden en geldt de vereniging van de boxen. Bij
 *     `crop: 'page'` of een expliciete rechthoek vervalt die ronde.
 *  2. Elk bestand wordt twee keer geparset in plaats van de display lists te
 *     bewaren. Honderd beelden van 8 MB zouden anders samen gigabytes aan
 *     display list vasthouden, terwijl parsen goedkoop is (~370 ms voor 7,9 MB).
 *
 * @param {Uint8Array[]} frames  bestanden in vertoningsvolgorde
 * @param {object} [userOptions]
 * @param {{platform?: object, onProgress?: (stage: string, done: number, total: number) => void}} [hooks]
 * @returns {Promise<{output: Uint8Array, mediaType: string, info: object}>}
 */
export async function renderPostscriptVideo(frames, userOptions = {}, hooks = {}) {
  if (userOptions.format !== undefined && userOptions.format !== 'mp4') {
    throw new OptionError(`renderPostscriptVideo always produces mp4, not '${userOptions.format}'`);
  }
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new OptionError('renderPostscriptVideo expects a non-empty list of Uint8Array frames');
  }
  frames.forEach((f, i) => {
    if (!(f instanceof Uint8Array)) throw new OptionError(`frame ${i} is not a Uint8Array`);
  });

  const o = normaliseOptions({ ...userOptions, format: 'mp4' });
  const platform = await resolvePlatform(hooks.platform);
  const progress = hooks.onProgress || (() => {});

  // --- ronde 1: de gedeelde uitsnede ---
  let crop;
  let blank = false;
  if (typeof o.crop === 'string' && (o.crop === 'ink' || o.crop === 'unclipped')) {
    let union = null;
    let pageBox = null;
    let anyInk = false;
    for (let i = 0; i < frames.length; i++) {
      const { displayList } = buildDisplayList(frames[i], { ...o, __normalised: true });
      const c = resolveCrop(displayList, o);
      pageBox = c.pageBox;
      if (!c.empty) anyInk = true;
      union = union === null ? { ...c.box } : {
        x0: Math.min(union.x0, c.box.x0), y0: Math.min(union.y0, c.box.y0),
        x1: Math.max(union.x1, c.box.x1), y1: Math.max(union.y1, c.box.y1),
      };
      progress('measure', i + 1, frames.length);
    }
    blank = !anyInk;
    crop = { box: union, pageBox, empty: blank };
  } else {
    crop = resolveCrop(null, o);
  }

  // --- het raster: één canvas voor alle beelden ---
  const even = o.video.padToEven ? evenRasterBox(crop.box, o.dpi) : { box: crop.box };
  // Bij pixelSource 'i420' leest encodeVideo dit canvas per beeld terug; bij 'canvas'
  // maakt hij er een VideoFrame van. Ook dan moet de inhoud van de GPU af; zie
  // createRasterTarget.
  const target = createRasterTarget(platform, even.box, o);
  if (target.width % 2 || target.height % 2) {
    throw new OptionError(
      `the raster is ${target.width}x${target.height} and H.264 requires even dimensions; ` +
      'enable video.padToEven or choose another dpi',
    );
  }

  // --- ronde 2: tekenen en coderen ---
  const counts = { fills: 0, strokes: 0, text: 0, batches: 0 };
  let ops = 0;
  const { samples, avcC, config, stats } = await encodeVideo({
    platform,
    canvas: target.canvas,
    ctx: target.ctx,
    width: target.width,
    height: target.height,
    frameCount: frames.length,
    options: o,
    onProgress: (done, total) => progress('encode', done, total),
    drawFrame(i) {
      const { displayList } = buildDisplayList(frames[i], { ...o, __normalised: true });
      replay(displayList, target.sink);
      ops += displayList.length;
      for (const k of Object.keys(counts)) counts[k] += target.sink.counts[k];
      target.sink.counts = { fills: 0, strokes: 0, text: 0, batches: 0 };
    },
  });

  const prov = await attachProvenance(o, frames, even.box, hooks.platform);
  const { bytes: output, info: mp4 } = muxMp4({
    width: target.width,
    height: target.height,
    samples,
    avcC,
    timescale: MEDIA_TIMESCALE,
    // Bij 'i420' heeft rgbaToI420 de pixels zelf omgezet; de kleurruimte is dan
    // bekend en de container meldt hem, ook als de bitstream niets zegt. Bij
    // 'canvas' deed de browser de conversie en blijft het 'auto' (de VUI
    // overnemen, of niets melden).
    colour: o.video.colour === 'auto' && stats.pixelSource === 'i420'
      ? I420_COLR
      : o.video.colour,
    // De kleurruimte is dan gemeten, niet aangenomen. Spreekt de bitstream hem
    // tegen, dan krijgt het bestand een aantekening. Zie muxMp4.
    colourMeasured: o.video.colour === 'auto' && stats.pixelSource === 'i420',
    provenance: {
      level: prov.level,
      generator: prov.generator,
      json: prov.record ? provenanceJson(prov.record) : null,
    },
  });

  return {
    output,
    mediaType: 'video/mp4',
    info: {
      format: 'mp4',
      frames: frames.length,
      ops,
      box: even.box,
      pageBox: crop.pageBox,
      blank,
      widthPt: boxWidth(even.box),
      heightPt: boxHeight(even.box),
      pixels: { w: target.width, h: target.height },
      video: { ...counts, ...stats, ...mp4, fps: o.video.fps, config },
    },
  };
}

/** Structurele beschrijving, wat `format: 'json'` teruggeeft. */
export function describe(displayList, crop, options, stats) {
  const counting = new CountingSink();
  replay(displayList, counting);
  // `text` moet mee: anders meldt `format: 'json'` een inkt-box om tekst die met
  // `text: 'skip'` niet getekend wordt. Zie MeasureSink.onText.
  const m = measure(displayList, {
    background: options.page.background,
    text: options.text,
  });
  const prov = options.__provenance || buildProvenance(options, { box: crop.box });
  return {
    generator: prov.level === 'none' ? undefined : prov.generator,
    provenance: prov.record || undefined,
    tokens: stats ? stats.tokens : null,
    fastpathHits: stats ? stats.fastpathHits : null,
    procCalls: stats ? stats.procCalls : null,
    records: displayList.length,
    counts: counting.counts,
    distinctColours: counting.colours.size,
    strings: displayList.strings.length,
    pageBox: crop.pageBox,
    geomBox: roundBox(m.geomBox),
    inkBox: roundBox(m.inkBox),
    cropBox: roundBox(crop.box),
    blank: crop.empty,
    dpi: options.dpi,
    inkBoxPx: boxToPixels(crop.box, crop.pageBox, options.dpi),
  };
}

function roundBox(b) {
  if (!Number.isFinite(b.x0)) return null;
  const r = (v) => Math.round(v * 1000) / 1000;
  return { x0: r(b.x0), y0: r(b.y0), x1: r(b.x1), y1: r(b.y1) };
}
