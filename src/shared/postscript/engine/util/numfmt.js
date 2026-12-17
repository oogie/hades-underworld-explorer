// Snelle float -> ASCII met vaste precisie.
//
// `toFixed` is hier ongeschikt: het alloceert een string per aanroep (~1,7
// miljoen per SVG) en laat trailing nullen staan. Deze variant schrijft
// rechtstreeks in een ByteWriter, strippt trailing nullen en is
// deterministisch.

import { ByteWriter } from './bytes.js';

const POW = [1, 10, 100, 1000, 10000, 100000, 1000000];

// Waarden die in absolute zin hieronder liggen tellen als exact 0. Vangt de
// rotatieparen (`12 rotate` ... `-12 rotate`) af, die tot ~1e-16 sluiten.
export const EPS = 1e-12;

export function snap(v) {
  return Math.abs(v) < EPS ? 0 : v;
}

function writeUint(w, n) {
  if (n < 10) { w.byte(48 + n); return; }
  // Maximaal 21 cijfers; lokale buffer, geen allocatie op het hete pad.
  const tmp = writeUint.tmp;
  let k = 0;
  while (n > 0) {
    const q = Math.floor(n / 10);
    tmp[k++] = 48 + (n - q * 10);
    n = q;
  }
  w.ensure(k);
  const buf = w.buf;
  let p = w.n;
  while (k > 0) buf[p++] = tmp[--k];
  w.n = p;
}
writeUint.tmp = new Uint8Array(24);

/** Schrijf `v` met maximaal `prec` decimalen (0..6), trailing nullen gestript. */
export function writeNum(w, v, prec) {
  if (!Number.isFinite(v)) { w.byte(48); return; }
  let neg = false;
  if (v < 0) { neg = true; v = -v; }
  const p = POW[prec];
  const scaled = Math.round(v * p);
  if (scaled === 0) { w.byte(48); return; }        // ook -0 wordt "0"
  if (neg) w.byte(45);
  const ip = Math.floor(scaled / p);
  let fp = scaled - ip * p;
  writeUint(w, ip);
  if (fp === 0) return;
  let digits = prec;
  while (fp % 10 === 0) { fp /= 10; digits--; }
  w.byte(46);
  // Voorloopnullen binnen het fractiedeel.
  let lead = digits;
  for (let t = fp; t >= 10; t = Math.floor(t / 10)) lead--;
  while (lead-- > 1) w.byte(48);
  writeUint(w, fp);
}

/** Stringvariant, alleen voor koude paden (headers, foutmeldingen, tests). */
export function fmtNum(v, prec) {
  const w = new ByteWriter(32);
  writeNum(w, v, prec);
  let out = '';
  for (let i = 0; i < w.n; i++) out += String.fromCharCode(w.buf[i]);
  return out;
}
