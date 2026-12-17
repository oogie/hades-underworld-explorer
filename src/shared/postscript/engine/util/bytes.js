// Groeiende buffers en een ASCII-writer.
//
// Alle backends schrijven bytes, geen strings: stringconcatenatie van ~1,7
// miljoen coördinaten zou de duurste operatie in de keten zijn. De buffer van
// deze writer verdubbelt als hij vol is; `take()` levert een exacte kopie.

const ASCII_MAX = 0x7f;

export class ByteWriter {
  constructor(capacity = 1 << 16) {
    this.buf = new Uint8Array(capacity);
    this.n = 0;
    // Alleen gezet door ByteWriter.chunked(). Een null-test in ensure() is
    // goedkoper dan een subklasse, die de aanroep in byte()/ascii() polymorf
    // zou maken.
    this.onChunk = null;
    this.highWater = 0;
    this.flushed = 0;         // bytes die al zijn afgegeven
    this.chunks = 0;
  }

  /**
   * Een writer die zichzelf leegt zodra hij vol dreigt te lopen.
   *
   * `onChunk` krijgt een eigen kopie, geen view: een geleende subarray wordt
   * ongeldig zodra de volgende byte geschreven wordt.
   *
   * @param {(chunk: Uint8Array) => void} onChunk
   * @param {number} [highWater] bytes waarboven er geleegd wordt
   */
  static chunked(onChunk, highWater = 1 << 20) {
    const w = new ByteWriter(highWater);
    w.onChunk = onChunk;
    w.highWater = highWater;
    return w;
  }

  /** Absolute positie in de uitvoer, ook nadat er al chunks weg zijn. */
  get pos() { return this.flushed + this.n; }

  /** Geef af wat er staat. Geen effect op een gewone writer. */
  drain() {
    if (this.onChunk === null || this.n === 0) return;
    const chunk = this.buf.slice(0, this.n);
    this.flushed += this.n;
    this.n = 0;
    this.chunks++;
    this.onChunk(chunk);
  }

  ensure(extra) {
    if (this.onChunk !== null && this.n > 0 && this.n + extra > this.highWater) this.drain();
    const need = this.n + extra;
    if (need <= this.buf.length) return;
    let cap = this.buf.length;
    while (cap < need) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.n));
    this.buf = next;
  }

  byte(b) {
    this.ensure(1);
    this.buf[this.n++] = b;
  }

  // Alleen voor ASCII-invoer. Niet-ASCII wordt als UTF-8 geschreven via utf8().
  ascii(str) {
    const len = str.length;
    this.ensure(len);
    const buf = this.buf;
    let n = this.n;
    for (let i = 0; i < len; i++) buf[n++] = str.charCodeAt(i) & 0xff;
    this.n = n;
  }

  utf8(str) {
    let allAscii = true;
    for (let i = 0; i < str.length; i++) {
      if (str.charCodeAt(i) > ASCII_MAX) { allAscii = false; break; }
    }
    if (allAscii) { this.ascii(str); return; }
    this.bytes(new TextEncoder().encode(str));
  }

  bytes(u8) {
    this.ensure(u8.length);
    this.buf.set(u8, this.n);
    this.n += u8.length;
  }

  // Onafhankelijke kopie van precies het geschreven deel.
  take() {
    if (this.onChunk !== null) {
      throw new Error('take() on a streaming writer would only give the tail; use drain()');
    }
    return this.buf.slice(0, this.n);
  }

  // Geleende view; ongeldig zodra er weer geschreven wordt.
  view() {
    return this.buf.subarray(0, this.n);
  }
}

export function growFloat32(arr, needed) {
  if (needed <= arr.length) return arr;
  let cap = arr.length || 1024;
  while (cap < needed) cap *= 2;
  const next = new Float32Array(cap);
  next.set(arr);
  return next;
}

export function growFloat64(arr, needed) {
  if (needed <= arr.length) return arr;
  let cap = arr.length || 1024;
  while (cap < needed) cap *= 2;
  const next = new Float64Array(cap);
  next.set(arr);
  return next;
}

export function growUint32(arr, needed) {
  if (needed <= arr.length) return arr;
  let cap = arr.length || 1024;
  while (cap < needed) cap *= 2;
  const next = new Uint32Array(cap);
  next.set(arr);
  return next;
}

export function growUint8(arr, needed) {
  if (needed <= arr.length) return arr;
  let cap = arr.length || 1024;
  while (cap < needed) cap *= 2;
  const next = new Uint8Array(cap);
  next.set(arr);
  return next;
}
