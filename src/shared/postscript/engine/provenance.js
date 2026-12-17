// Herkomst: elk uitvoerbestand vermeldt waarmee het is gemaakt. Zo is later na te
// gaan welke versie van de engine het heeft geschreven, en uit welke PostScript.
//
// - Deze module leest geen klok. Een datum komt alleen binnen via `options.date`;
//   zonder datum is de uitvoer byte voor byte reproduceerbaar.
// - Er zijn twee niveaus. `brief` (de standaard) is één korte, deterministische
//   string. `full` voegt de digest van de bron, de afwijkende opties en eventueel
//   de datum toe; de digest kost een extra pass over de invoer.

import { DEFAULTS } from './options.js';

// Naam en versie van de engine. Deze string staat in elke PDF, PNG, JPEG en MP4.
// Het versienummer moet worden opgehoogd zodra de engine wijzigt.
export const VERSION = '0.6.1';
export const TOOL = 'pstest';

/** De korte vorm, bijvoorbeeld `pstest 0.6.1`. */
export function generator() { return `${TOOL} ${VERSION}`; }

/**
 * De opties die van de standaard afwijken, plat en compact. Een volledige dump
 * zou het record tien keer zo groot maken.
 */
export function optionDiff(options) {
  const out = {};
  for (const key of Object.keys(DEFAULTS)) {
    // Deze drie staan al elders in het record of zeggen alleen iets over het
    // record zelf.
    if (key === 'format' || key === 'date' || key === 'provenance') continue;
    const def = DEFAULTS[key];
    const val = options[key];
    if (def !== null && typeof def === 'object' && !Array.isArray(def)) {
      for (const sub of Object.keys(def)) {
        if (!same(def[sub], val[sub])) out[`${key}.${sub}`] = val[sub];
      }
    } else if (!same(def, val)) {
      out[key] = val;
    }
  }
  return out;
}

function same(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => same(a[k], b[k]));
  }
  return false;
}

/** `2026-08-11T14:22:03Z`: ISO 8601 in UTC, seconden nauwkeurig. */
export function isoDate(date) {
  const p = (n, len = 2) => String(n).padStart(len, '0');
  return `${p(date.getUTCFullYear(), 4)}-${p(date.getUTCMonth() + 1)}-${p(date.getUTCDate())}` +
    `T${p(date.getUTCHours())}:${p(date.getUTCMinutes())}:${p(date.getUTCSeconds())}Z`;
}

/** De datum die voor dit options-object geldt, of null. */
export function effectiveDate(options) {
  if (options.deterministic) return null;
  return options.date || null;
}

/**
 * Bouwt het herkomstrecord.
 *
 * @param {object} options genormaliseerde opties
 * @param {object} extra   { source: {bytes, sha256} | null, box, frames }
 * @returns {{level: string, generator: string, record: object|null}}
 */
export function buildProvenance(options, extra = {}) {
  const level = options.provenance;
  const gen = generator();
  if (level === 'none') return { level, generator: gen, record: null };
  if (level === 'brief') return { level, generator: gen, record: null };

  const date = effectiveDate(options);
  const record = {
    tool: TOOL,
    version: VERSION,
    format: options.format,
  };
  if (extra.source) record.source = extra.source;
  if (extra.frames !== undefined) record.frames = extra.frames;
  if (date) record.created = isoDate(date);
  if (extra.box) {
    const r = (v) => Math.round(v * 1000) / 1000;
    record.box = [r(extra.box.x0), r(extra.box.y0), r(extra.box.x1), r(extra.box.y1)];
  }
  record.options = optionDiff(options);
  return { level, generator: gen, record };
}

/**
 * Het record als JSON, gegarandeerd ASCII.
 *
 * Een PNG-`tEXt` is Latin-1 en een JPEG-`COM` heeft geen vastgelegde codering.
 * Alles boven 0x7F wordt daarom \uXXXX.
 */
export function provenanceJson(record) {
  const json = JSON.stringify(record);
  let out = '';
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    out += c < 0x80 ? json[i] : `\\u${c.toString(16).padStart(4, '0')}`;
  }
  return out;
}

/**
 * Het herkomstrecord dat bij deze opties hoort.
 *
 * De hoge API's zetten onder `__provenance` een record klaar met bron-digest en
 * gemeten box (dezelfde afspraak als `__normalised`). Wie een backend
 * rechtstreeks aanroept krijgt de korte vorm, zonder gegevens over de bron.
 */
export function provenanceFor(options) {
  return options.__provenance || buildProvenance(options, {});
}

/**
 * Digest van de invoer. Alleen bij `provenance: 'full'`, want dit is een extra
 * pass over alle bytes (ongeveer 20 ms op 7,9 MB).
 */
export async function sourceInfo(platform, frames) {
  const list = Array.isArray(frames) ? frames : [frames];
  const digests = [];
  let total = 0;
  for (const f of list) {
    total += f.length;
    digests.push(await platform.sha256(f));
  }
  return Array.isArray(frames)
    ? { bytes: total, sha256: digests }
    : { bytes: total, sha256: digests[0] };
}
