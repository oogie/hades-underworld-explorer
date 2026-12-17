// Opcodes van de display list en het aantal Float32-slots dat elk record inneemt.
//
// Alle coördinaten staan in PostScript-punten met de CTM al toegepast; y loopt
// omhoog, oorsprong linksonder.

export const OP = {
  SET_RGB: 1,        // [rgb]                                 rgb = 0xRRGGBB, exact in Float32
  SET_LINEWIDTH: 2,  // [wPt]
  SET_FONT: 3,       // [familyStrIdx, sizePt, expansion]
  FILL_TRI: 4,       // [x1,y1,x2,y2,x3,y3]
  FILL_QUAD: 5,      // [x1,y1,x2,y2,x3,y3,x4,y4]
  FILL_DISC: 6,      // [cx,cy,rPt]
  FILL_RECT: 7,      // [x,y,w,h]                             w,h > 0 genormaliseerd
  FILL_PATH: 8,      // [xyStart, nPts, brkStart, nSub]
  STROKE_PATH: 9,    // [xyStart, nPts, brkStart, nSub]
  TEXT: 10,          // [x, y, angleDeg, sizePt, strIdx, mode] mode 0=fill 1=stroke
};

export const OP_SLOTS = (() => {
  const s = new Uint8Array(16);
  s[OP.SET_RGB] = 1;
  s[OP.SET_LINEWIDTH] = 1;
  s[OP.SET_FONT] = 3;
  s[OP.FILL_TRI] = 6;
  s[OP.FILL_QUAD] = 8;
  s[OP.FILL_DISC] = 3;
  s[OP.FILL_RECT] = 4;
  s[OP.FILL_PATH] = 4;
  s[OP.STROKE_PATH] = 4;
  s[OP.TEXT] = 6;
  return s;
})();

export const OP_NAME = (() => {
  const m = [];
  for (const [k, v] of Object.entries(OP)) m[v] = k;
  return m;
})();

export const TEXT_FILL = 0;
export const TEXT_STROKE = 1;
