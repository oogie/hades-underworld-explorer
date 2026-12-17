// Herkenning van P's vaste procedurelichamen.
//
// Zodra `def` een naam aan een procedure bindt, wordt het lichaam één keer
// geanalyseerd tot een reeks (getal | operator). Matcht die reeks een van P's
// bekende vormen, dan wordt de procedure voortaan met een native handler
// uitgevoerd in plaats van getokeniseerd.
//
// Twee eigenschappen maken dit veilig:
//  - de handler roept dezelfde padprimitieven aan als de VM, dus de display
//    list is identiek;
//  - verandert de prolog van P, dan matcht er niets meer en loopt alles via de
//    VM: trager, maar correct.

import { Scanner, T } from './scanner.js';
import { O } from './operators.js';
import { packRgb } from './colours.js';

export const FP = {
  NONE: 0,
  COLOUR: 1,     // { r g b setrgbcolor }         -- 474.792 aanroepen in het grootste bestand
  TRIANGLE: 2,   // { newpath moveto rlineto rlineto C F }
  QUAD: 3,       // { newpath moveto rlineto rlineto rlineto C F }
  RFILL: 4,      // { dup neg 0 exch r exch 0 r 0 exch r closepath fill }
  DISC: 5,       // { 3 1 roll dup 3 -1 roll dup 4 1 roll exch moveto 3 -1 roll 0 360 arc fill }
};

const n = (v) => ({ t: 'n', v });
const o = (v) => ({ t: 'o', v });

const TEMPLATES = [
  {
    kind: FP.TRIANGLE,
    prog: [o(O.newpath), o(O.moveto), o(O.rlineto), o(O.rlineto), o(O.closepath), o(O.fill)],
  },
  {
    kind: FP.QUAD,
    prog: [o(O.newpath), o(O.moveto), o(O.rlineto), o(O.rlineto), o(O.rlineto), o(O.closepath), o(O.fill)],
  },
  {
    kind: FP.RFILL,
    prog: [
      o(O.dup), o(O.neg), n(0), o(O.exch), o(O.rlineto),
      o(O.exch), n(0), o(O.rlineto),
      n(0), o(O.exch), o(O.rlineto),
      o(O.closepath), o(O.fill),
    ],
  },
  {
    kind: FP.DISC,
    prog: [
      n(3), n(1), o(O.roll), o(O.dup), n(3), n(-1), o(O.roll), o(O.dup),
      n(4), n(1), o(O.roll), o(O.exch), o(O.moveto),
      n(3), n(-1), o(O.roll), n(0), n(360), o(O.arc), o(O.fill),
    ],
  },
];

/**
 * Analyseer een procedurelichaam tot een reeks (getal | operator).
 * Geeft null zodra er iets in staat wat niet als constante te lezen is
 * (strings, geneste procedures, literals, of namen die geen operator zijn).
 *
 * @param {import('./interpreter.js').Interpreter} interp
 */
export function analyseProc(interp, a, b) {
  const sc = new Scanner(interp.sc.src);
  sc.i = a;
  const prog = [];
  while (sc.i < b) {
    const k = sc.next();
    if (k === T.EOF) break;
    if (k === T.NUM) { prog.push({ t: 'n', v: sc.num }); continue; }
    if (k !== T.NAME) return null;
    const id = interp.names.intern(sc.src, sc.start, sc.end);
    if (id >= interp.dTag.length) return null;
    if (interp.dTag[id] !== 4 /* V.OPER */) return null;
    prog.push({ t: 'o', v: interp.dNum[id] });
    if (prog.length > 64) return null;
  }
  return prog;
}

/** @returns {{kind: number, payload: number}|null} */
export function matchFastpath(prog) {
  if (prog === null) return null;

  // Kleurprocedure: drie constanten en setrgbcolor. Meest voorkomende vorm.
  if (prog.length === 4 &&
      prog[0].t === 'n' && prog[1].t === 'n' && prog[2].t === 'n' &&
      prog[3].t === 'o' && prog[3].v === O.setrgbcolor) {
    return { kind: FP.COLOUR, payload: packRgb(prog[0].v, prog[1].v, prog[2].v) };
  }

  for (const tpl of TEMPLATES) {
    if (tpl.prog.length !== prog.length) continue;
    let ok = true;
    for (let i = 0; i < prog.length; i++) {
      if (prog[i].t !== tpl.prog[i].t || prog[i].v !== tpl.prog[i].v) { ok = false; break; }
    }
    if (ok) return { kind: tpl.kind, payload: 0 };
  }
  return null;
}
