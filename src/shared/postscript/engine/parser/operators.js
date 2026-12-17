// De operatoren die P kan uitschrijven, plus de operatoren die P niet gebruikt
// en die daarom een fout geven.
//
// De nummers staan niet in de display list, wel in de fastpath-signaturen.

export const O = {
  // pad
  moveto: 1, lineto: 2, rmoveto: 3, rlineto: 4, closepath: 5, newpath: 6,
  arc: 7, currentpoint: 8,
  // verf
  fill: 10, stroke: 11,
  // grafische toestand
  setrgbcolor: 20, setlinewidth: 21, setlinecap: 22, setlinejoin: 23,
  setmiterlimit: 24, setgray: 25,
  // CTM
  scale: 30, rotate: 31, translate: 32, concat: 33,
  // tekst
  findfont: 40, scalefont: 41, setfont: 42, makefont: 43, show: 44, charpath: 45,
  // pagina
  showpage: 50, copypage: 51,
  // rekenkunde en stack
  div: 60, neg: 61, exch: 62, dup: 63, pop: 64, roll: 65, copy: 66, index: 67,
  add: 68, sub: 69, mul: 70, idiv: 71, mod: 72, abs: 73, sqrt: 74, truncate: 75,
  round: 76, cvi: 77, cvr: 78,
  // dictionary
  def: 80, load: 81, bind: 82, dict: 83, begin: 84, end: 85,
  // constanten
  true_: 90, false_: 91, null_: 92,
  // niet gebruikt door P -> UnsupportedOperatorError
  UNSUPPORTED: 99,
};

/** naam -> opcode, voor alles wat wordt uitgevoerd. */
export const BUILTIN_OPS = {
  moveto: O.moveto, lineto: O.lineto, rmoveto: O.rmoveto, rlineto: O.rlineto,
  closepath: O.closepath, newpath: O.newpath, arc: O.arc, currentpoint: O.currentpoint,
  fill: O.fill, stroke: O.stroke,
  setrgbcolor: O.setrgbcolor, setlinewidth: O.setlinewidth,
  setlinecap: O.setlinecap, setlinejoin: O.setlinejoin,
  setmiterlimit: O.setmiterlimit, setgray: O.setgray,
  scale: O.scale, rotate: O.rotate, translate: O.translate, concat: O.concat,
  findfont: O.findfont, scalefont: O.scalefont, setfont: O.setfont,
  makefont: O.makefont, show: O.show, charpath: O.charpath,
  showpage: O.showpage, copypage: O.copypage,
  div: O.div, neg: O.neg, exch: O.exch, dup: O.dup, pop: O.pop, roll: O.roll,
  copy: O.copy, index: O.index, add: O.add, sub: O.sub, mul: O.mul,
  idiv: O.idiv, mod: O.mod, abs: O.abs, sqrt: O.sqrt, truncate: O.truncate,
  round: O.round, cvi: O.cvi, cvr: O.cvr,
  def: O.def, load: O.load, bind: O.bind, dict: O.dict, begin: O.begin, end: O.end,
  true: O.true_, false: O.false_, null: O.null_,
};

/**
 * Operatoren die in de uitvoer van P niet voorkomen en die niet worden
 * geëmuleerd. Ze staan hier zodat een wijziging in P een getypeerde fout geeft.
 */
export const UNSUPPORTED_OPS = [
  'gsave', 'grestore', 'save', 'restore',
  'clip', 'eoclip', 'eofill', 'initclip',
  'curveto', 'rcurveto', 'arct', 'arcto', 'arcn',
  'image', 'colorimage', 'imagemask',
  'setdash', 'sethsbcolor', 'setcmykcolor', 'setpattern', 'setcolorspace',
  'setpagedevice', 'ashow', 'widthshow', 'awidthshow', 'kshow', 'xshow',
];
