// Een miniatuur PostScript-VM: operandstack, dictionary en procedure-spans.
//
// De regels van P worden uitgevoerd in plaats van met patronen herkend. `t`,
// `q`, `d` en `rfill` hebben daardoor geen speciale behandeling nodig: hun
// semantiek komt uit de prolog die P zelf meestuurt.
//
// `fastpath` maakt dit snel door bekende procedurelichamen te herkennen en de
// tokens over te slaan. De padprimitieven die daarna worden aangeroepen zijn
// dezelfde, dus de display list is gelijk.

import { Scanner, T } from './scanner.js';
import { NameTable } from './names.js';
import { PathBuffer, CAP_ROUND } from './path.js';
import { O, BUILTIN_OPS, UNSUPPORTED_OPS } from './operators.js';
import { UnsupportedOperatorError, UndefinedNameError, StackError, PostscriptError } from './errors.js';
import { analyseProc, FP, matchFastpath } from './fastpath.js';
import {
  identityMatrix, mScale, mRotate, mTranslate, prepend,
  applyX, applyY, deltaX, deltaY, scaleOf, isConformal, angleOf,
} from './matrix.js';
import { packRgb } from './colours.js';
import { StyleGate } from '../ir/sink.js';

// Waarde-tags op de operandstack en in de dictionary.
export const V = {
  NUM: 0, LIT: 1, PROC: 2, STR: 3, OPER: 4,
  FONT: 5, BOOL: 6, ARR: 7, MARK: 8, DICT: 9, NULL: 10,
};

const STACK_CAP = 1024;
const MAX_DEPTH = 64;

// Minimale device-lijndikte bij `0 setlinewidth` (PostScript: dunst mogelijke lijn).
const HAIRLINE_PT = 72 / 600;

export class Interpreter {
  /**
   * @param {Uint8Array} src
   * @param {object} sink
   * @param {object} [opts]
   */
  constructor(src, sink, opts = {}) {
    this.sc = new Scanner(src);
    this.sink = sink;
    // Alle verf loopt door de stijlpoort; die geeft kleur/lijndikte/font pas
    // door als er werkelijk iets getekend wordt.
    this.gate = new StyleGate(sink);
    this.useFastpath = opts.fastpath !== false;
    this.strict = opts.strict !== false;

    this.names = new NameTable(512);

    // Operandstack: numerieke waarde en referentie apart, zodat getallen
    // (verreweg de meerderheid) geen object aanraken.
    this.sTag = new Uint8Array(STACK_CAP);
    this.sNum = new Float64Array(STACK_CAP);
    this.sRef = new Array(STACK_CAP).fill(null);
    this.sp = 0;

    // Dictionary, geïndexeerd op naam-id. Eén platte tabel: pdict, userdict en
    // systemdict lopen in P nooit door elkaar heen.
    const cap = 1024;
    this.dTag = new Uint8Array(cap);
    this.dNum = new Float64Array(cap);
    this.dRef = new Array(cap).fill(null);
    this.dFp = new Uint8Array(cap);
    this.dFpNum = new Float64Array(cap);

    this.registerBuiltins();

    // Grafische toestand, geen stack, want gsave/grestore zijn afwezig.
    this.ctm = identityMatrix();
    this.rgb = 0x000000;
    this.lineWidth = 1;
    this.lineCap = 0;
    this.lineJoin = 0;
    this.fontFamily = 'Times-Roman';
    this.fontSize = 0;
    this.fontExpansion = 1;
    this.path = new PathBuffer();

    this.depth = 0;
    this.pages = 0;
    this.stats = { tokens: 0, fastpathHits: 0, procCalls: 0 };
  }

  // --- dictionary -----------------------------------------------------------

  growDict(id) {
    if (id < this.dTag.length) return;
    let cap = this.dTag.length;
    while (cap <= id) cap *= 2;
    const t = new Uint8Array(cap); t.set(this.dTag); this.dTag = t;
    const n = new Float64Array(cap); n.set(this.dNum); this.dNum = n;
    const f = new Uint8Array(cap); f.set(this.dFp); this.dFp = f;
    const fn = new Float64Array(cap); fn.set(this.dFpNum); this.dFpNum = fn;
    this.dRef.length = cap;
  }

  registerBuiltins() {
    for (const [name, op] of Object.entries(BUILTIN_OPS)) {
      const id = this.names.internString(name);
      this.growDict(id);
      this.dTag[id] = V.OPER;
      this.dNum[id] = op;
    }
    for (const name of UNSUPPORTED_OPS) {
      const id = this.names.internString(name);
      this.growDict(id);
      this.dTag[id] = V.OPER;
      this.dNum[id] = O.UNSUPPORTED;
    }
  }

  // --- operandstack ---------------------------------------------------------

  push(tag, num, ref) {
    if (this.sp >= STACK_CAP) throw new StackError('operand stack full', this.sc.tokenStart);
    this.sTag[this.sp] = tag;
    this.sNum[this.sp] = num;
    this.sRef[this.sp] = ref === undefined ? null : ref;
    this.sp++;
  }

  pushNum(v) {
    if (this.sp >= STACK_CAP) throw new StackError('operand stack full', this.sc.tokenStart);
    this.sTag[this.sp] = V.NUM;
    this.sNum[this.sp] = v;
    this.sp++;
  }

  popNum() {
    if (this.sp === 0) throw new StackError('operand stack empty', this.sc.tokenStart);
    this.sp--;
    if (this.sTag[this.sp] !== V.NUM && this.sTag[this.sp] !== V.BOOL) {
      throw new StackError('number expected', this.sc.tokenStart);
    }
    return this.sNum[this.sp];
  }

  pop() {
    if (this.sp === 0) throw new StackError('operand stack empty', this.sc.tokenStart);
    return --this.sp;
  }

  // --- uitvoering -----------------------------------------------------------

  run() {
    this.gate.onBegin({ format: 'postscript' });
    const sc = this.sc;
    for (;;) {
      const k = sc.next();
      if (k === T.EOF) break;
      this.stats.tokens++;
      this.step(k);
    }
    this.gate.onEnd();
    return this;
  }

  step(k) {
    switch (k) {
      case T.NUM:
        this.pushNum(this.sc.num);
        return;
      case T.NAME:
        this.execName(this.names.intern(this.sc.src, this.sc.start, this.sc.end));
        return;
      case T.LITNAME:
        this.push(V.LIT, this.names.intern(this.sc.src, this.sc.start, this.sc.end), null);
        return;
      case T.STRING:
        this.push(V.STR, 0, this.sc.str);
        return;
      case T.PROC_OPEN: {
        const span = this.sc.skipProc();
        this.push(V.PROC, 0, span);
        return;
      }
      case T.ARR_OPEN:
        this.push(V.MARK, 0, null);
        return;
      case T.ARR_CLOSE: {
        let i = this.sp;
        while (i > 0 && this.sTag[i - 1] !== V.MARK) i--;
        if (i === 0) throw new StackError('] without [', this.sc.tokenStart);
        const arr = new Float64Array(this.sp - i);
        for (let k2 = 0; k2 < arr.length; k2++) arr[k2] = this.sNum[i + k2];
        this.sp = i - 1;
        this.push(V.ARR, 0, arr);
        return;
      }
      case T.PROC_CLOSE:
        throw new PostscriptError('} without {', this.sc.tokenStart);
      default:
        return;
    }
  }

  execName(id) {
    if (id >= this.dTag.length) throw new UndefinedNameError(this.names.text(id), this.sc.tokenStart);
    const tag = this.dTag[id];
    switch (tag) {
      case V.OPER:
        this.applyOperator(this.dNum[id], id);
        return;
      case V.PROC: {
        const fp = this.dFp[id];
        if (fp !== FP.NONE && this.useFastpath) {
          this.stats.fastpathHits++;
          this.runFastpath(fp, this.dFpNum[id]);
          return;
        }
        this.stats.procCalls++;
        const span = this.dRef[id];
        this.execSpan(span.a, span.b);
        return;
      }
      case 0:
        throw new UndefinedNameError(this.names.text(id), this.sc.tokenStart);
      default:
        this.push(tag, this.dNum[id], this.dRef[id]);
    }
  }

  execSpan(a, b) {
    if (++this.depth > MAX_DEPTH) {
      this.depth--;
      throw new PostscriptError('procedures nested too deeply', a);
    }
    const sc = this.sc;
    const save = sc.i;
    sc.i = a;
    while (sc.i < b) {
      const k = sc.next();
      if (k === T.EOF) break;
      this.stats.tokens++;
      this.step(k);
    }
    sc.i = save;
    this.depth--;
  }

  // --- het snelle pad -------------------------------------------------------
  //
  // Roept exact dezelfde padprimitieven aan als de VM; alleen tokenisatie,
  // naam-lookup en stackverkeer worden overgeslagen.

  runFastpath(kind, payload) {
    switch (kind) {
      case FP.COLOUR:
        this.rgb = payload;
        return;
      case FP.TRIANGLE: {
        const y1 = this.popNum(), x1 = this.popNum();
        const dy2 = this.popNum(), dx2 = this.popNum();
        const dy3 = this.popNum(), dx3 = this.popNum();
        this.path.reset();
        this.opMoveto(x1, y1);
        this.opRlineto(dx2, dy2);
        this.opRlineto(dx3, dy3);
        this.path.closePath();
        this.doFill();
        return;
      }
      case FP.QUAD: {
        const y1 = this.popNum(), x1 = this.popNum();
        const dy2 = this.popNum(), dx2 = this.popNum();
        const dy3 = this.popNum(), dx3 = this.popNum();
        const dy4 = this.popNum(), dx4 = this.popNum();
        this.path.reset();
        this.opMoveto(x1, y1);
        this.opRlineto(dx2, dy2);
        this.opRlineto(dx3, dy3);
        this.opRlineto(dx4, dy4);
        this.path.closePath();
        this.doFill();
        return;
      }
      case FP.RFILL: {
        const h = this.popNum(), w = this.popNum();
        this.opRlineto(0, -h);
        this.opRlineto(w, 0);
        this.opRlineto(0, h);
        this.path.closePath();
        this.doFill();
        return;
      }
      case FP.DISC: {
        const r = this.popNum(), y = this.popNum(), x = this.popNum();
        this.opMoveto(x, y);
        this.opArc(x, y, r, 0, 360);
        this.doFill();
        return;
      }
      default:
        throw new PostscriptError(`unknown fastpath type ${kind}`);
    }
  }

  // --- padprimitieven (device-ruimte) ---------------------------------------

  opMoveto(x, y) {
    this.path.moveTo(applyX(this.ctm, x, y), applyY(this.ctm, x, y));
  }

  opLineto(x, y) {
    this.path.lineTo(applyX(this.ctm, x, y), applyY(this.ctm, x, y));
  }

  opRmoveto(dx, dy) {
    const p = this.path;
    p.moveTo(p.cx + deltaX(this.ctm, dx, dy), p.cy + deltaY(this.ctm, dx, dy));
  }

  opRlineto(dx, dy) {
    const p = this.path;
    p.lineTo(p.cx + deltaX(this.ctm, dx, dy), p.cy + deltaY(this.ctm, dx, dy));
  }

  opArc(cx, cy, r, a0, a1) {
    const m = this.ctm;
    const dcx = applyX(m, cx, cy), dcy = applyY(m, cx, cy);
    const span = Math.abs(a1 - a0);
    if (span >= 360 - 1e-9 && isConformal(m)) {
      this.path.circle(dcx, dcy, r * scaleOf(m));
      return;
    }
    // Niet-conform of deelboog: uitvlakken in user space, dan transformeren.
    const steps = Math.max(4, Math.ceil(span / 5));
    const dir = a1 >= a0 ? 1 : -1;
    const startX = cx + r * Math.cos((a0 * Math.PI) / 180);
    const startY = cy + r * Math.sin((a0 * Math.PI) / 180);
    if (this.path.hasCurrent) this.opLineto(startX, startY);
    else this.opMoveto(startX, startY);
    for (let i = 1; i <= steps; i++) {
      const th = ((a0 + (dir * span * i) / steps) * Math.PI) / 180;
      this.opLineto(cx + r * Math.cos(th), cy + r * Math.sin(th));
    }
  }

  // --- verf -----------------------------------------------------------------

  deviceLineWidth() {
    const w = this.lineWidth * scaleOf(this.ctm);
    return w > 0 ? w : HAIRLINE_PT;
  }

  doFill() {
    if (this.path.isEmpty) { this.path.reset(); return; }
    this.gate.setColour(this.rgb);
    this.path.emitFill(this.gate);
    this.path.reset();
  }

  doStroke() {
    if (this.path.isEmpty) { this.path.reset(); return; }
    const lw = this.deviceLineWidth();
    this.gate.setColour(this.rgb);
    this.gate.setLineWidth(lw);
    this.path.emitStroke(this.gate, lw, this.lineCap);
    this.path.reset();
  }

  doShow(str, mode) {
    if (str.length === 0) return;
    const p = this.path;
    if (!p.hasCurrent) return;
    const sizePt = this.fontSize * scaleOf(this.ctm);
    this.gate.setColour(this.rgb);
    this.gate.setLineWidth(this.deviceLineWidth());
    this.gate.setFont(this.fontFamily, sizePt, this.fontExpansion);
    this.gate.onText(p.cx, p.cy, angleOf(this.ctm), sizePt, str, mode);
    // `show` verzet in PostScript het huidige punt met de advance-breedte.
    // P plaatst elke glyph zelf met een eigen `moveto` (symbol.c: "DO NOT set
    // current plot position"), dus dat is voor de geometrie niet nodig.
  }

  // --- operatordispatch -----------------------------------------------------

  applyOperator(op, id) {
    const sc = this.sc;
    switch (op) {
      case O.moveto:  { const y = this.popNum(), x = this.popNum(); this.opMoveto(x, y); return; }
      case O.lineto:  { const y = this.popNum(), x = this.popNum(); this.opLineto(x, y); return; }
      case O.rmoveto: { const y = this.popNum(), x = this.popNum(); this.opRmoveto(x, y); return; }
      case O.rlineto: { const y = this.popNum(), x = this.popNum(); this.opRlineto(x, y); return; }
      case O.closepath: this.path.closePath(); return;
      case O.newpath: this.path.reset(); return;
      case O.arc: {
        const a1 = this.popNum(), a0 = this.popNum(), r = this.popNum();
        const y = this.popNum(), x = this.popNum();
        this.opArc(x, y, r, a0, a1);
        return;
      }
      case O.currentpoint: {
        // Terug in user space; P gebruikt het niet, maar het is goedkoop.
        const m = this.ctm;
        const det = m[0] * m[3] - m[1] * m[2];
        const dx = this.path.cx - m[4], dy = this.path.cy - m[5];
        this.pushNum((dx * m[3] - dy * m[2]) / det);
        this.pushNum((dy * m[0] - dx * m[1]) / det);
        return;
      }

      case O.fill: this.doFill(); return;
      case O.stroke: this.doStroke(); return;

      case O.setrgbcolor: {
        const b = this.popNum(), g = this.popNum(), r = this.popNum();
        this.rgb = packRgb(r, g, b);
        return;
      }
      case O.setgray: { const g = this.popNum(); this.rgb = packRgb(g, g, g); return; }
      case O.setlinewidth: this.lineWidth = this.popNum(); return;
      case O.setlinecap: this.lineCap = this.popNum() | 0; return;
      case O.setlinejoin: this.lineJoin = this.popNum() | 0; return;
      case O.setmiterlimit: this.popNum(); return;

      case O.scale: { const sy = this.popNum(), sx = this.popNum(); mScale(this.ctm, sx, sy); return; }
      case O.rotate: mRotate(this.ctm, this.popNum()); return;
      case O.translate: { const ty = this.popNum(), tx = this.popNum(); mTranslate(this.ctm, tx, ty); return; }
      case O.concat: {
        const i = this.pop();
        if (this.sTag[i] !== V.ARR) throw new StackError('concat expects a matrix', sc.tokenStart);
        const a = this.sRef[i];
        prepend(this.ctm, a[0], a[1], a[2], a[3], a[4], a[5]);
        return;
      }

      case O.findfont: {
        const i = this.pop();
        if (this.sTag[i] !== V.LIT) throw new StackError('findfont expects a name', sc.tokenStart);
        // Een basisfont heeft em-hoogte 1 in gebruikersruimte; `scalefont` en
        // `makefont` vermenigvuldigen die matrix, ze vervangen hem niet.
        this.push(V.FONT, 0, { family: this.names.text(this.sNum[i]), size: 1, expansion: 1 });
        return;
      }
      case O.scalefont: {
        const size = this.popNum();
        const i = this.pop();
        if (this.sTag[i] !== V.FONT) throw new StackError('scalefont expects a font', sc.tokenStart);
        const f = this.sRef[i];
        this.push(V.FONT, 0, { family: f.family, size: f.size * size, expansion: f.expansion });
        return;
      }
      case O.makefont: {
        const ia = this.pop();
        if (this.sTag[ia] !== V.ARR) throw new StackError('makefont expects a matrix', sc.tokenStart);
        const m = this.sRef[ia];
        const i = this.pop();
        if (this.sTag[i] !== V.FONT) throw new StackError('makefont expects a font', sc.tokenStart);
        const f = this.sRef[i];
        // P schrijft `master [ f 0 0 1 0 0 ] makefont setfont` (cfcharexp.c) met
        // `master` ongeschaald. Dat levert een font van één eenheid hoog, net als
        // in Ghostscript.
        const sy = m[3];
        const sx = m[0];
        this.push(V.FONT, 0, {
          family: f.family,
          size: f.size * sy,
          expansion: sy === 0 ? f.expansion : f.expansion * (sx / sy),
        });
        return;
      }
      case O.setfont: {
        const i = this.pop();
        if (this.sTag[i] !== V.FONT) throw new StackError('setfont expects a font', sc.tokenStart);
        const f = this.sRef[i];
        this.fontFamily = f.family;
        this.fontSize = f.size;
        this.fontExpansion = f.expansion;
        return;
      }
      case O.show: {
        const i = this.pop();
        if (this.sTag[i] !== V.STR) throw new StackError('show expects a string', sc.tokenStart);
        this.doShow(this.sRef[i], 0);
        return;
      }
      case O.charpath: {
        this.pop();                                   // de bool
        const i = this.pop();
        if (this.sTag[i] !== V.STR) throw new StackError('charpath expects a string', sc.tokenStart);
        // `charpath` voegt de glyph-outline aan het pad toe; P stroket hem daarna.
        // Hier wordt hij een tekstrecord met stroke-modus; het pad blijft
        // ongemoeid, zodat de volgende `stroke` niets extra's produceert.
        this.doShow(this.sRef[i], 1);
        return;
      }

      case O.showpage: this.pages++; this.path.reset(); return;
      case O.copypage: return;

      case O.div: { const b = this.popNum(), a = this.popNum(); this.pushNum(a / b); return; }
      case O.idiv: { const b = this.popNum(), a = this.popNum(); this.pushNum(Math.trunc(a / b)); return; }
      case O.mod: { const b = this.popNum(), a = this.popNum(); this.pushNum(a % b); return; }
      case O.add: { const b = this.popNum(), a = this.popNum(); this.pushNum(a + b); return; }
      case O.sub: { const b = this.popNum(), a = this.popNum(); this.pushNum(a - b); return; }
      case O.mul: { const b = this.popNum(), a = this.popNum(); this.pushNum(a * b); return; }
      case O.neg: this.pushNum(-this.popNum()); return;
      case O.abs: this.pushNum(Math.abs(this.popNum())); return;
      case O.sqrt: this.pushNum(Math.sqrt(this.popNum())); return;
      case O.truncate: this.pushNum(Math.trunc(this.popNum())); return;
      case O.round: this.pushNum(Math.round(this.popNum())); return;
      case O.cvi: this.pushNum(Math.trunc(this.popNum())); return;
      case O.cvr: return;
      case O.pop: this.pop(); return;
      case O.dup: {
        if (this.sp === 0) throw new StackError('dup on an empty stack', sc.tokenStart);
        const i = this.sp - 1;
        this.push(this.sTag[i], this.sNum[i], this.sRef[i]);
        return;
      }
      case O.exch: {
        if (this.sp < 2) throw new StackError('exch needs two operands', sc.tokenStart);
        const a = this.sp - 1, b = this.sp - 2;
        const t = this.sTag[a], n = this.sNum[a], r = this.sRef[a];
        this.sTag[a] = this.sTag[b]; this.sNum[a] = this.sNum[b]; this.sRef[a] = this.sRef[b];
        this.sTag[b] = t; this.sNum[b] = n; this.sRef[b] = r;
        return;
      }
      case O.index: {
        const k = this.popNum() | 0;
        const i = this.sp - 1 - k;
        if (i < 0) throw new StackError('index out of range', sc.tokenStart);
        this.push(this.sTag[i], this.sNum[i], this.sRef[i]);
        return;
      }
      case O.copy: {
        const k = this.popNum() | 0;
        if (k < 0 || k > this.sp) throw new StackError('copy out of range', sc.tokenStart);
        const base = this.sp - k;
        for (let j = 0; j < k; j++) this.push(this.sTag[base + j], this.sNum[base + j], this.sRef[base + j]);
        return;
      }
      case O.roll: {
        let j = this.popNum() | 0;
        const n = this.popNum() | 0;
        if (n < 0 || n > this.sp) throw new StackError('roll out of range', sc.tokenStart);
        if (n === 0) return;
        j = ((j % n) + n) % n;
        if (j === 0) return;
        const base = this.sp - n;
        const tag = this.sTag.slice(base, this.sp);
        const num = this.sNum.slice(base, this.sp);
        const ref = this.sRef.slice(base, this.sp);
        for (let k = 0; k < n; k++) {
          const dst = base + ((k + j) % n);
          this.sTag[dst] = tag[k];
          this.sNum[dst] = num[k];
          this.sRef[dst] = ref[k];
        }
        return;
      }

      case O.def: {
        const vi = this.pop();
        const ki = this.pop();
        if (this.sTag[ki] !== V.LIT) throw new StackError('def expects /name', sc.tokenStart);
        const nameId = this.sNum[ki] | 0;
        this.growDict(nameId);
        this.dTag[nameId] = this.sTag[vi];
        this.dNum[nameId] = this.sNum[vi];
        this.dRef[nameId] = this.sRef[vi];
        this.dFp[nameId] = FP.NONE;
        if (this.sTag[vi] === V.PROC) {
          const span = this.sRef[vi];
          const prog = analyseProc(this, span.a, span.b);
          const fp = prog === null ? null : matchFastpath(prog);
          if (fp !== null) { this.dFp[nameId] = fp.kind; this.dFpNum[nameId] = fp.payload; }
        }
        return;
      }
      case O.load: {
        const i = this.pop();
        if (this.sTag[i] !== V.LIT) throw new StackError('load expects /name', sc.tokenStart);
        const nid = this.sNum[i] | 0;
        if (nid >= this.dTag.length || this.dTag[nid] === 0) {
          throw new UndefinedNameError(this.names.text(nid), sc.tokenStart);
        }
        this.push(this.dTag[nid], this.dNum[nid], this.dRef[nid]);
        return;
      }
      case O.bind: return;                            // procedures zijn al gebonden
      case O.dict: { this.popNum(); this.push(V.DICT, 0, null); return; }
      case O.begin: { this.pop(); return; }
      case O.end: return;

      case O.true_: this.push(V.BOOL, 1, null); return;
      case O.false_: this.push(V.BOOL, 0, null); return;
      case O.null_: this.push(V.NULL, 0, null); return;

      case O.UNSUPPORTED:
        throw new UnsupportedOperatorError(this.names.text(id), sc.tokenStart);

      default:
        throw new PostscriptError(`operator ${op} not implemented`, sc.tokenStart);
    }
  }
}

export { CAP_ROUND };
