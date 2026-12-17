// 2x3 affiene matrices, PostScript-conventie.
//
//   [a b c d e f]  =>  x' = a*x + c*y + e
//                      y' = b*x + d*y + f
//
// PostScript' `scale`/`rotate`/`translate` vermenigvuldigen de nieuwe matrix
// vóór de CTM (M := N x CTM), zodat de transformatie in user space gebeurt.

export function identityMatrix() {
  return new Float64Array([1, 0, 0, 1, 0, 0]);
}

export function copyMatrix(m) {
  return Float64Array.from(m);
}

/** m := [a b c d e f] x m  (prepend, PostScript-semantiek). */
export function prepend(m, a, b, c, d, e, f) {
  const m0 = m[0], m1 = m[1], m2 = m[2], m3 = m[3], m4 = m[4], m5 = m[5];
  m[0] = a * m0 + b * m2;
  m[1] = a * m1 + b * m3;
  m[2] = c * m0 + d * m2;
  m[3] = c * m1 + d * m3;
  m[4] = e * m0 + f * m2 + m4;
  m[5] = e * m1 + f * m3 + m5;
}

export function mScale(m, sx, sy) { prepend(m, sx, 0, 0, sy, 0, 0); }
export function mTranslate(m, tx, ty) { prepend(m, 1, 0, 0, 1, tx, ty); }

export function mRotate(m, deg) {
  const r = (deg * Math.PI) / 180;
  let c = Math.cos(r), s = Math.sin(r);
  // Rechte hoeken exact maken; anders lekt 6e-17 door in elke coordinaat.
  if (Math.abs(c) < 1e-15) c = 0;
  if (Math.abs(s) < 1e-15) s = 0;
  if (Math.abs(c - 1) < 1e-15) c = 1;
  if (Math.abs(s - 1) < 1e-15) s = 1;
  if (Math.abs(c + 1) < 1e-15) c = -1;
  if (Math.abs(s + 1) < 1e-15) s = -1;
  prepend(m, c, s, -s, c, 0, 0);
}

export function applyX(m, x, y) { return m[0] * x + m[2] * y + m[4]; }
export function applyY(m, x, y) { return m[1] * x + m[3] * y + m[5]; }

/** Alleen de lineaire component, voor delta's (rlineto) en lijndiktes. */
export function deltaX(m, dx, dy) { return m[0] * dx + m[2] * dy; }
export function deltaY(m, dx, dy) { return m[1] * dx + m[3] * dy; }

/** Uniforme schaalfactor: sqrt(|det|). Voor lijndikte en fontgrootte. */
export function scaleOf(m) {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Is de matrix conform (uniforme schaal + rotatie, geen shear)? */
export function isConformal(m) {
  const sx = Math.hypot(m[0], m[1]);
  const sy = Math.hypot(m[2], m[3]);
  if (sx === 0 || sy === 0) return false;
  if (Math.abs(sx - sy) > 1e-9 * sx) return false;
  // Kolommen moeten loodrecht staan.
  return Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-9 * sx * sy;
}

/** Rotatiehoek in graden, voor tekstrecords. */
export function angleOf(m) {
  return (Math.atan2(m[1], m[0]) * 180) / Math.PI;
}
