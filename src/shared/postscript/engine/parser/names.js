// Naam-internering zonder stringallocatie op het hete pad.
//
// Namen worden vergeleken op bytes, niet op strings. `c2` en `l` komen samen
// honderdduizenden keren voor; een `String.fromCharCode`-lus per token zou het
// duurste onderdeel van de parser zijn.
//
// - lengte 1  -> directe tabel op de byte (dekt m l r s F C t q d)
// - overig    -> open-geadresseerde hashtabel over Int32Array

const EMPTY = 0; // id + 1 wordt opgeslagen, dus 0 betekent leeg

export class NameTable {
  constructor(capacity = 1024) {
    let cap = 64;
    while (cap < capacity * 2) cap *= 2;
    this.slots = new Int32Array(cap);
    this.mask = cap - 1;
    this.count = 0;
    this.single = new Int32Array(256).fill(-1);
    /** @type {Uint8Array[]} */
    this.bytesOf = [];
    /** @type {(string|null)[]} */
    this.textCache = [];
  }

  grow() {
    const cap = this.slots.length * 2;
    const slots = new Int32Array(cap);
    const mask = cap - 1;
    for (const s of this.slots) {
      if (s === EMPTY) continue;
      const b = this.bytesOf[s - 1];
      let idx = hashBytes(b, 0, b.length) & mask;
      while (slots[idx] !== EMPTY) idx = (idx + 1) & mask;
      slots[idx] = s;
    }
    this.slots = slots;
    this.mask = mask;
  }

  /** Interneer src[start,end) en geef het id terug. */
  intern(src, start, end) {
    const len = end - start;
    if (len === 1) {
      const b = src[start];
      let id = this.single[b];
      if (id >= 0) return id;
      id = this.add(src, start, end);
      this.single[b] = id;
      return id;
    }
    const h = hashBytes(src, start, end);
    let idx = h & this.mask;
    const slots = this.slots;
    for (;;) {
      const s = slots[idx];
      if (s === EMPTY) break;
      const cand = this.bytesOf[s - 1];
      if (cand.length === len) {
        let k = 0;
        while (k < len && cand[k] === src[start + k]) k++;
        if (k === len) return s - 1;
      }
      idx = (idx + 1) & this.mask;
    }
    const id = this.add(src, start, end);
    this.slots[idx] = id + 1;
    if (++this.count * 2 > this.slots.length) this.grow();
    return id;
  }

  add(src, start, end) {
    const copy = new Uint8Array(end - start);
    copy.set(src.subarray(start, end));
    this.bytesOf.push(copy);
    this.textCache.push(null);
    return this.bytesOf.length - 1;
  }

  /** Interneer een JS-string (koud pad: builtins registreren, tests). */
  internString(name) {
    const b = new Uint8Array(name.length);
    for (let i = 0; i < name.length; i++) b[i] = name.charCodeAt(i) & 0xff;
    return this.intern(b, 0, b.length);
  }

  text(id) {
    let t = this.textCache[id];
    if (t === null) {
      const b = this.bytesOf[id];
      t = '';
      for (let i = 0; i < b.length; i++) t += String.fromCharCode(b[i]);
      this.textCache[id] = t;
    }
    return t;
  }

  get size() { return this.bytesOf.length; }
}

// FNV-1a, 32-bit.
export function hashBytes(src, start, end) {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) {
    h ^= src[i];
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
