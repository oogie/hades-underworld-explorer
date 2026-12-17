// Byte-tokenizer over de ruwe Uint8Array.
//
// Geen TextDecoder, geen split, geen string per token: een grote plot levert
// 2,8 miljoen tokens. Soort en waarde komen terug via velden op het
// scanner-object.
//
// Snelheid: ~49 MB/s op een bestand van 7,9 MB.

export const T = {
  EOF: 0,
  NUM: 1,
  NAME: 2,        // executable name; bytes in [start, end)
  LITNAME: 3,     // /naam        ; bytes in [start, end) zonder de slash
  STRING: 4,      // (…)          ; gedecodeerd in `str`
  PROC_OPEN: 5,   // {
  PROC_CLOSE: 6,  // }
  ARR_OPEN: 7,    // [
  ARR_CLOSE: 8,   // ]
};

// PostScript-witruimte: nul, tab, newline, formfeed, return, spatie.
const WS = new Uint8Array(256);
WS[0] = WS[9] = WS[10] = WS[12] = WS[13] = WS[32] = 1;

// PostScript-delimiters.
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

const isRegular = (b) => !WS[b] && !DELIM[b];

export class SyntaxError_ extends Error {
  constructor(message, offset) {
    super(`${message} (byte ${offset})`);
    this.name = 'PostscriptSyntaxError';
    this.offset = offset;
  }
}

export class Scanner {
  /** @param {Uint8Array} src */
  constructor(src) {
    this.src = src;
    this.i = 0;
    this.kind = T.EOF;
    this.num = 0;
    this.start = 0;   // begin van de tokenbytes (voor NAME/LITNAME)
    this.end = 0;
    this.str = '';    // gedecodeerde stringinhoud (alleen bij T.STRING)
    this.tokenStart = 0;
  }

  skipSpace() {
    const src = this.src, n = src.length;
    let i = this.i;
    for (;;) {
      while (i < n && WS[src[i]]) i++;
      if (i < n && src[i] === 37) {              // '%', comment tot regeleinde
        while (i < n && src[i] !== 10 && src[i] !== 13) i++;
        continue;
      }
      break;
    }
    this.i = i;
    return i;
  }

  next() {
    const src = this.src, n = src.length;
    let i = this.skipSpace();
    if (i >= n) { this.kind = T.EOF; this.tokenStart = i; return T.EOF; }
    this.tokenStart = i;
    const b = src[i];

    switch (b) {
      case 123: this.i = i + 1; return (this.kind = T.PROC_OPEN);   // {
      case 125: this.i = i + 1; return (this.kind = T.PROC_CLOSE);  // }
      case 91:  this.i = i + 1; return (this.kind = T.ARR_OPEN);    // [
      case 93:  this.i = i + 1; return (this.kind = T.ARR_CLOSE);   // ]
      case 47: {                                                    // /naam
        i++;
        const s = i;
        while (i < n && isRegular(src[i])) i++;
        this.start = s; this.end = i; this.i = i;
        return (this.kind = T.LITNAME);
      }
      case 40:                                                      // (
        return this.readString(i);
      case 41:
        throw new SyntaxError_('unexpected )', i);
    }

    // Getal? '+' '-' '.' of cijfer, en het token moet numeriek uitlopen.
    if ((b >= 48 && b <= 57) || b === 45 || b === 43 || b === 46) {
      const tok = this.readNumber(i);
      if (tok !== null) return tok;
    }

    const s = i;
    while (i < n && isRegular(src[i])) i++;
    if (i === s) throw new SyntaxError_(`unknown character 0x${b.toString(16)}`, i);
    this.start = s; this.end = i; this.i = i;
    return (this.kind = T.NAME);
  }

  // Geeft T.NUM terug of null als het token toch een naam blijkt (bv. `-`).
  readNumber(i) {
    const src = this.src, n = src.length;
    const s = i;
    let neg = false;
    if (src[i] === 45) { neg = true; i++; }
    else if (src[i] === 43) i++;

    let intPart = 0, sawDigit = false;
    while (i < n) {
      const c = src[i];
      if (c < 48 || c > 57) break;
      intPart = intPart * 10 + (c - 48);
      sawDigit = true;
      i++;
    }

    let value = intPart;
    if (i < n && src[i] === 46) {
      i++;
      let frac = 0, scale = 1;
      while (i < n) {
        const c = src[i];
        if (c < 48 || c > 57) break;
        frac = frac * 10 + (c - 48);
        scale *= 10;
        sawDigit = true;
        i++;
      }
      value = intPart + frac / scale;
    }

    if (!sawDigit) return null;

    if (i < n && (src[i] === 101 || src[i] === 69)) {               // e/E exponent
      let j = i + 1;
      let eneg = false;
      if (j < n && (src[j] === 45 || src[j] === 43)) { eneg = src[j] === 45; j++; }
      let ev = 0, eDigit = false;
      while (j < n && src[j] >= 48 && src[j] <= 57) { ev = ev * 10 + (src[j] - 48); eDigit = true; j++; }
      if (eDigit) { value *= Math.pow(10, eneg ? -ev : ev); i = j; }
    }

    // Loopt het token door in reguliere tekens, dan was het geen getal.
    if (i < n && isRegular(src[i])) return null;

    this.num = neg ? -value : value;
    this.start = s; this.end = i; this.i = i;
    return (this.kind = T.NUM);
  }

  // (…) met nesting en escapes. Strings zijn zeldzaam (enkele duizenden per
  // bestand), dus hier mag wel een string gealloceerd worden.
  readString(i) {
    const src = this.src, n = src.length;
    i++;                                                            // over '('
    let depth = 1;
    let out = '';
    while (i < n) {
      const c = src[i];
      if (c === 92) {                                               // backslash
        i++;
        if (i >= n) break;
        const e = src[i];
        switch (e) {
          case 110: out += '\n'; i++; break;
          case 114: out += '\r'; i++; break;
          case 116: out += '\t'; i++; break;
          case 98:  out += '\b'; i++; break;
          case 102: out += '\f'; i++; break;
          case 10:  i++; break;                                     // regelvervolg
          case 13:  i++; if (i < n && src[i] === 10) i++; break;
          default:
            if (e >= 48 && e <= 55) {                               // \ddd octaal
              let v = 0, k = 0;
              while (k < 3 && i < n && src[i] >= 48 && src[i] <= 55) { v = v * 8 + (src[i] - 48); i++; k++; }
              out += String.fromCharCode(v & 0xff);
            } else {
              // Dekt \( \) \\ en het niet-standaard \| dat P uitschrijft.
              out += String.fromCharCode(e);
              i++;
            }
        }
        continue;
      }
      if (c === 40) { depth++; out += '('; i++; continue; }
      if (c === 41) {
        depth--;
        if (depth === 0) { i++; break; }
        out += ')'; i++; continue;
      }
      out += String.fromCharCode(c);
      i++;
    }
    if (depth !== 0) throw new SyntaxError_('unterminated string', this.tokenStart);
    this.str = out;
    this.i = i;
    return (this.kind = T.STRING);
  }

  /**
   * Sla het lichaam van een net geopende procedure over en geef de byte-span.
   * De scanner staat na `{`; na afloop staat hij na de bijbehorende `}`.
   * @returns {{a: number, b: number}} body-span, `b` wijst op de sluitende `}`
   */
  skipProc() {
    const a = this.i;
    let depth = 1;
    for (;;) {
      const bodyEnd = this.i;
      const k = this.next();
      if (k === T.EOF) throw new SyntaxError_('unterminated procedure', a);
      if (k === T.PROC_OPEN) depth++;
      else if (k === T.PROC_CLOSE) {
        depth--;
        if (depth === 0) return { a, b: bodyEnd };
      }
    }
  }

  /** Tekstweergave van het huidige NAME/LITNAME-token (koud pad). */
  tokenText() {
    let s = '';
    for (let i = this.start; i < this.end; i++) s += String.fromCharCode(this.src[i]);
    return s;
  }
}
