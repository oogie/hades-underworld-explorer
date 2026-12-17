// Alles wat niet in gewoon JavaScript uit te drukken is, zit in dit bestand:
// comprimeren, hashen, een canvas maken, WebCodecs. De rest van engine/ noemt
// geen browser-global en is daarmee zuiver rekenwerk.
//
// Er is één platform: de browser. `resolvePlatform` is het enige punt waar de
// rest van de engine de adapter opvraagt.

export class UnsupportedError extends Error {
  constructor(message) { super(message); this.name = 'UnsupportedError'; }
}

async function drainStream(stream) {
  const reader = stream.getReader();
  const parts = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) { out.set(part, p); p += part.length; }
  return out;
}

export const adapter = {
  name: 'browser',

  get hasCanvas() { return typeof OffscreenCanvas !== 'undefined'; },
  get hasVideoEncoder() { return typeof VideoEncoder !== 'undefined'; },

  async compress(data, format = 'deflate') {
    if (typeof CompressionStream === 'undefined') {
      throw new UnsupportedError('This browser has no CompressionStream');
    }
    const cs = new CompressionStream(format);
    const writer = cs.writable.getWriter();
    writer.write(data);
    writer.close();
    return drainStream(cs.readable);
  },

  // `crypto.subtle` bestaat alleen in een beveiligde context; op http:// zonder
  // localhost is het `undefined`. Vandaar een eigen melding in plaats van een
  // TypeError.
  async sha256(data) {
    if (typeof crypto === 'undefined' || !crypto.subtle) {
      throw new UnsupportedError(
        'crypto.subtle is missing: SHA-256 requires a secure context (https or localhost). ' +
        "Use provenance: 'brief' if no digest is needed.",
      );
    }
    const buf = await crypto.subtle.digest('SHA-256', data);
    const u8 = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += u8[i].toString(16).padStart(2, '0');
    return s;
  },

  createCanvas(w, h) {
    if (typeof OffscreenCanvas === 'undefined') {
      throw new UnsupportedError('This browser has no OffscreenCanvas');
    }
    return new OffscreenCanvas(w, h);
  },

  // Canvas -> gecodeerde bytes, via de encoder van de browser.
  //
  // Kent de browser het gevraagde type niet, dan levert convertToBlob zonder
  // melding een PNG. Daarom wordt blob.type vergeleken met het gevraagde type.
  async encodeImage(canvas, type, quality) {
    const blob = typeof canvas.convertToBlob === 'function'
      ? await canvas.convertToBlob({ type, quality })
      : await new Promise((resolve, reject) => {
        canvas.toBlob((b) => (b ? resolve(b) : reject(new UnsupportedError('toBlob returned nothing'))),
          type, quality);
      });
    if (blob.type && blob.type !== type) {
      throw new UnsupportedError(
        `This browser does not encode ${type} and returned ${blob.type} instead`,
      );
    }
    return new Uint8Array(await blob.arrayBuffer());
  },

  // WebCodecs. De adapter bevat alleen de constructors; de logica zit in
  // render/video.js en is daar te testen tegen een mock.
  createVideoEncoder(init) {
    if (typeof VideoEncoder === 'undefined') {
      throw new UnsupportedError(
        'This browser has no VideoEncoder (WebCodecs), so no MP4 can be made here. ' +
        'WebCodecs also requires a secure context (https or localhost).',
      );
    }
    return new VideoEncoder(init);
  },

  createVideoFrame(source, init) {
    if (typeof VideoFrame === 'undefined') {
      throw new UnsupportedError('This browser has no VideoFrame (WebCodecs)');
    }
    return new VideoFrame(source, init);
  },

  async videoEncoderSupport(config) {
    if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
      return null;
    }
    return VideoEncoder.isConfigSupported(config);
  },
};

/**
 * De platformadapter. Via `override` kan een aanroeper een eigen adapter of een
 * mock meegeven.
 *
 * @returns {Promise<typeof adapter>}
 */
export async function resolvePlatform(override) {
  return override || adapter;
}
