// RGBA -> I420 (4:2:0), BT.709 met beperkt bereik.
//
// De conversie gebeurt hier en niet in de encoder van de browser. Krijgt de
// encoder een canvas, dan kiest hij zelf kleurruimte en bereik, en dat verschilt
// per browser, OS, GPU en zelfs per resolutie (waargenomen: wit dat als 235 in
// plaats van 255 terugkomt). Wie I420 met een expliciete kleurruimte aanlevert,
// laat de encoder niets te kiezen. Deze rekenkunde is bovendien zonder browser
// te testen.
//
// De formules zijn BT.709 met studio-bereik (Rec. ITU-R BT.709-6, §3):
//
//   Y  = Kr*R + Kg*G + Kb*B                        (genormaliseerd 0..1)
//   Cb = (B - Y) / (2*(1 - Kb))                    (-0,5 .. 0,5)
//   Cr = (R - Y) / (2*(1 - Kr))
//   Y' = 16 + 219*Y      Cb' = 128 + 224*Cb        (8 bits, beperkt bereik)
//
// Controlepunten: wit -> Y' 235, zwart -> Y' 16, beide met chroma op 128. Een
// decoder die het beeld als beperkt bereik leest, rekt 235 terug naar 255.

export class YuvError extends Error {
  constructor(message) { super(message); this.name = 'YuvError'; }
}

const KR = 0.2126;
const KG = 0.7152;
const KB = 0.0722;
const CB_NOEMER = 2 * (1 - KB);      // 1,8556
const CR_NOEMER = 2 * (1 - KR);      // 1,5748

/** De kleurruimte die bij deze conversie hoort, in de vorm die WebCodecs verwacht. */
export const I420_COLOUR_SPACE = {
  primaries: 'bt709',
  transfer: 'bt709',
  matrix: 'bt709',
  fullRange: false,
};

/** Dezelfde kleurruimte in H.273-codes, voor de `colr`-box van de container. */
export const I420_COLR = { fullRange: false, primaries: 1, transfer: 1, matrix: 1 };

function klem(v, laag, hoog) {
  return v < laag ? laag : (v > hoog ? hoog : v);
}

/**
 * Zet RGBA-pixels om naar een I420-buffer: eerst het Y-vlak (w*h), dan U en V
 * (elk w/2 * h/2).
 *
 * Alfa wordt genegeerd en niet over een achtergrond gelegd: de rasterweg vult
 * de achtergrond al vóór het tekenen, dus hier komt geen doorzichtige pixel
 * langs.
 *
 * @param {Uint8Array|Uint8ClampedArray} rgba  4 bytes per pixel, rijen aaneen
 * @param {number} width   even
 * @param {number} height  even
 * @returns {Uint8Array}
 */
export function rgbaToI420(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new YuvError(`size ${width}x${height} is not a valid image`);
  }
  // 4:2:0 deelt chroma per 2x2 blok. Een oneven maat geeft een onvolledig blok;
  // de videoweg zet daarom `padToEven` aan, en hier wordt een oneven maat geweigerd.
  if (width % 2 || height % 2) {
    throw new YuvError(
      `I420 requires even dimensions (4:2:0 chroma), got ${width}x${height}; ` +
      'enable video.padToEven or choose another dpi',
    );
  }
  if (rgba.length < width * height * 4) {
    throw new YuvError(
      `${rgba.length} bytes is too few for ${width}x${height} RGBA ` +
      `(expected ${width * height * 4})`,
    );
  }

  const cw = width / 2;
  const ch = height / 2;
  const out = new Uint8Array(width * height + 2 * cw * ch);
  const uBase = width * height;
  const vBase = uBase + cw * ch;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = rgba[i] / 255;
      const g = rgba[i + 1] / 255;
      const b = rgba[i + 2] / 255;
      const luma = KR * r + KG * g + KB * b;
      out[y * width + x] = klem(Math.round(16 + 219 * luma), 16, 235);
    }
  }

  // Chroma per 2x2 blok, gemiddeld over de vier pixels: één pixel nemen laat een
  // schuine rand zichtbaar verspringen.
  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const i = ((cy * 2 + dy) * width + (cx * 2 + dx)) * 4;
          sr += rgba[i];
          sg += rgba[i + 1];
          sb += rgba[i + 2];
        }
      }
      const r = sr / (4 * 255);
      const g = sg / (4 * 255);
      const b = sb / (4 * 255);
      const luma = KR * r + KG * g + KB * b;
      out[uBase + cy * cw + cx] = klem(Math.round(128 + 224 * ((b - luma) / CB_NOEMER)), 16, 240);
      out[vBase + cy * cw + cx] = klem(Math.round(128 + 224 * ((r - luma) / CR_NOEMER)), 16, 240);
    }
  }

  return out;
}
