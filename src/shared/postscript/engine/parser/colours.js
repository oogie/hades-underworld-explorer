// Kleuren als gepakte 24-bit RGB.
//
// P schrijft het hele `c1..c256`-blok meerdere keren opnieuw uit, met andere
// waarden. Kleuren zijn dus laat gebonden: `cN` leest de definitie die op dat
// moment geldt, en kleuren vooraf indexeren geeft verkeerde plaatjes. In de
// interpreter gaat dat vanzelf goed: de dictionary-entry wordt bij elke `def`
// overschreven.

export function packRgb(r, g, b) {
  const R = clamp255(r), G = clamp255(g), B = clamp255(b);
  return (R << 16) | (G << 8) | B;
}

function clamp255(v) {
  const n = Math.round(v * 255);
  return n < 0 ? 0 : n > 255 ? 255 : n;
}

export function unpackR(rgb) { return (rgb >> 16) & 0xff; }
export function unpackG(rgb) { return (rgb >> 8) & 0xff; }
export function unpackB(rgb) { return rgb & 0xff; }

const HEX = '0123456789abcdef';

/** #rrggbb, altijd zes cijfers. */
export function hexRgb(rgb) {
  let s = '#';
  for (let shift = 20; shift >= 0; shift -= 4) s += HEX[(rgb >> shift) & 0xf];
  return s;
}
