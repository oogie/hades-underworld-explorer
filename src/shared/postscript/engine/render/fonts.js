// P's 35 fontnamen -> base-14 substitutie en CSS-families.
//
// P kan 35 fontnamen uitschrijven (font.c). Veertien daarvan zijn de PostScript
// standaardset die elke PDF-lezer zonder embedding kent; de overige 21 krijgen
// een substitutie. Omdat P elke glyph zelf plaatst (symbol.c) zijn
// AFM-metrieken niet nodig voor de positionering, alleen voor de
// bbox-schatting.

export const BASE14 = new Set([
  'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic',
  'Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
  'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique',
  'Symbol', 'ZapfDingbats',
]);

/** Niet-base-14 namen die P kent, met hun vervanger. Overschrijfbaar via options.fontSubstitution. */
export const SUBSTITUTIONS = {
  'AvantGarde-Book': 'Helvetica',
  'AvantGarde-BookOblique': 'Helvetica-Oblique',
  'AvantGarde-Demi': 'Helvetica-Bold',
  'AvantGarde-DemiOblique': 'Helvetica-BoldOblique',
  'Bookman-Demi': 'Times-Bold',
  'Bookman-DemiItalic': 'Times-BoldItalic',
  'Bookman-Light': 'Times-Roman',
  'Bookman-LightItalic': 'Times-Italic',
  'Helvetica-Narrow': 'Helvetica',
  'Helvetica-Narrow-Bold': 'Helvetica-Bold',
  'Helvetica-Narrow-Oblique': 'Helvetica-Oblique',
  'Helvetica-Narrow-BoldOblique': 'Helvetica-BoldOblique',
  'NewCenturySchlbk-Roman': 'Times-Roman',
  'NewCenturySchlbk-Bold': 'Times-Bold',
  'NewCenturySchlbk-Italic': 'Times-Italic',
  'NewCenturySchlbk-BoldItalic': 'Times-BoldItalic',
  'Palatino-Roman': 'Times-Roman',
  'Palatino-Bold': 'Times-Bold',
  'Palatino-Italic': 'Times-Italic',
  'Palatino-BoldItalic': 'Times-BoldItalic',
  'ZapfChancery-MediumItalic': 'Times-Italic',
};

/** base-14 naam -> CSS font-family, font-weight, font-style. */
const CSS = {
  'Times-Roman': ["Times,'Times New Roman',serif", 'normal', 'normal'],
  'Times-Bold': ["Times,'Times New Roman',serif", 'bold', 'normal'],
  'Times-Italic': ["Times,'Times New Roman',serif", 'normal', 'italic'],
  'Times-BoldItalic': ["Times,'Times New Roman',serif", 'bold', 'italic'],
  Helvetica: ["Helvetica,Arial,sans-serif", 'normal', 'normal'],
  'Helvetica-Bold': ["Helvetica,Arial,sans-serif", 'bold', 'normal'],
  'Helvetica-Oblique': ["Helvetica,Arial,sans-serif", 'normal', 'oblique'],
  'Helvetica-BoldOblique': ["Helvetica,Arial,sans-serif", 'bold', 'oblique'],
  Courier: ["'Courier New',Courier,monospace", 'normal', 'normal'],
  'Courier-Bold': ["'Courier New',Courier,monospace", 'bold', 'normal'],
  'Courier-Oblique': ["'Courier New',Courier,monospace", 'normal', 'oblique'],
  'Courier-BoldOblique': ["'Courier New',Courier,monospace", 'bold', 'oblique'],
  Symbol: ["Symbol,serif", 'normal', 'normal'],
  ZapfDingbats: ["'Zapf Dingbats',serif", 'normal', 'normal'],
};

/** @returns {string} een base-14 naam */
export function toBase14(family, overrides) {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, family)) {
    return overrides[family];
  }
  if (BASE14.has(family)) return family;
  const sub = SUBSTITUTIONS[family];
  if (sub) return sub;
  // Onbekende naam: op vorm raden in plaats van hard falen.
  const lower = family.toLowerCase();
  const bold = lower.includes('bold') || lower.includes('demi') || lower.includes('black');
  const ital = lower.includes('italic') || lower.includes('oblique');
  if (lower.includes('courier') || lower.includes('mono')) {
    return bold ? (ital ? 'Courier-BoldOblique' : 'Courier-Bold') : (ital ? 'Courier-Oblique' : 'Courier');
  }
  if (lower.includes('helvetica') || lower.includes('arial') || lower.includes('sans') || lower.includes('avant')) {
    return bold ? (ital ? 'Helvetica-BoldOblique' : 'Helvetica-Bold') : (ital ? 'Helvetica-Oblique' : 'Helvetica');
  }
  return bold ? (ital ? 'Times-BoldItalic' : 'Times-Bold') : (ital ? 'Times-Italic' : 'Times-Roman');
}

export function cssFont(family, overrides) {
  const b14 = toBase14(family, overrides);
  const [css, weight, style] = CSS[b14] || CSS['Times-Roman'];
  return { base14: b14, family: css, weight, style };
}
