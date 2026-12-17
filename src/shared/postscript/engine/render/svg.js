// SVG-backend. Streaming Sink -> bytes.
//
// Coördinaten worden bij het schrijven omgeklapt (Y = crop.y1 - y), zodat de SVG
// in de gebruikelijke ruimte met de oorsprong linksboven staat. Een omhullende
// `scale(1,-1)` zou alle tekst spiegelen en per <text> een tegenflip vergen.
//
// Wat het bestand kleiner maakt, in volgorde van opbrengst:
//  1. relatieve pad-data met gequantiseerde coördinaten (halveert het bestand);
//  2. groeperen op kleur. 'runs' voegt opeenvolgende gelijkgekleurde primitieven
//     samen en houdt de tekenvolgorde exact; 'global' levert meer op maar
//     herordent, en klopt alleen als primitieven elkaar niet overlappen (opt-in);
//  3. gzip -> .svgz via de platformadapter.

import { ByteWriter } from '../util/bytes.js';
import { writeNum } from '../util/numfmt.js';
import { hexRgb } from '../parser/colours.js';
import { cssFont } from './fonts.js';
import { provenanceFor, provenanceJson } from '../provenance.js';

const KIND_FILL = 1;
const KIND_STROKE = 2;

export class SvgSink {
  /**
   * @param {{x0:number,y0:number,x1:number,y1:number}} box  croprechthoek in punten
   * @param {object} options genormaliseerde opties
   * @param {ByteWriter} [writer] eigen writer; zo schrijft de streaming-modus
   *   rechtstreeks naar buiten in plaats van naar een buffer
   */
  constructor(box, options, writer = null) {
    this.box = box;
    this.opt = options;
    this.prec = options.precision;
    this.grid = Math.pow(10, this.prec);
    this.group = options.optimise.groupByColour;
    this.w = writer || new ByteWriter(1 << 18);

    this.rgb = 0x000000;
    this.lineWidth = 1;
    this.font = { family: 'Times-Roman', size: 10, expansion: 1 };

    this.openColour = -1;          // kleur van de open <g>
    this.pendKind = 0;             // KIND_FILL | KIND_STROKE | 0
    this.pendWidth = -1;
    this.pd = new ByteWriter(1 << 16);   // pad-data van het lopende element
    this.curX = 0;                 // huidig punt in rastereenheden
    this.curY = 0;
    this.subX = 0;                 // begin van het lopende subpad (waar 'z' heen terugkeert)
    this.subY = 0;
    this.lastCmd = 0;
    this.buckets = null;           // alleen bij groupByColour === 'global'
    this.bucketKey = null;
    this.counts = { elements: 0, groups: 0, text: 0 };
  }

  // --- coordinaten ----------------------------------------------------------

  qx(x) { return Math.round((x - this.box.x0) * this.grid); }
  qy(y) { return Math.round((this.box.y1 - y) * this.grid); }

  num(w, gridUnits) { writeNum(w, gridUnits / this.grid, this.prec); }

  // Scheidingsteken alleen als het echt nodig is: een '-' scheidt zichzelf, en
  // na een commandoletter mag het getal er direct tegenaan. writeNum schrijft
  // altijd een voorloopcijfer ("0.5"), dus '.' begint nooit een getal.
  sep(w, gridUnits) {
    if (gridUnits < 0) return;
    const last = w.n > 0 ? w.buf[w.n - 1] : 0;
    if ((last >= 48 && last <= 57) || last === 46) w.byte(32);
  }

  pair(w, a, b) {
    this.sep(w, a); this.num(w, a);
    this.sep(w, b); this.num(w, b);
  }

  moveTo(w, gx, gy) {
    if (this.lastCmd === 0) {
      w.byte(77);                                     // 'M', absoluut
      this.pair(w, gx, gy);
    } else {
      w.byte(109);                                    // 'm', relatief
      this.pair(w, gx - this.curX, gy - this.curY);
    }
    this.curX = gx; this.curY = gy;
    this.subX = gx; this.subY = gy;
    this.lastCmd = 109;
  }

  lineTo(w, gx, gy) {
    const dx = gx - this.curX, dy = gy - this.curY;
    if (dx === 0 && dy === 0) return;                 // collineair samengevoegd
    if (this.lastCmd !== 108) { w.byte(108); this.lastCmd = 108; }   // 'l', impliciet herhaald
    this.pair(w, dx, dy);
    this.curX = gx; this.curY = gy;
  }

  // 'z'. In SVG keert het huidige punt na een closepath terug naar het begin
  // van het subpad; de volgende relatieve delta's rekenen vanaf daar.
  close(w) {
    w.byte(122);
    this.curX = this.subX; this.curY = this.subY;
    this.lastCmd = 122;
  }

  // --- elementbeheer --------------------------------------------------------

  begin(kind, width) {
    const key = this.group === 'global'
      ? `${this.rgb}|${kind}|${kind === KIND_STROKE ? width : 0}`
      : null;
    if (key !== null) {
      if (key === this.bucketKey) return;
      this.bucketKey = key;
      this.pendKind = kind;
      this.pendWidth = width;
      let b = this.buckets.get(key);
      if (!b) { b = { rgb: this.rgb, kind, width, w: new ByteWriter(4096) }; this.buckets.set(key, b); }
      this.pd = b.w;
      // Elke bucket heeft zijn eigen huidig punt; herstart met een absolute M.
      this.lastCmd = 0;
      return;
    }
    if (this.group === 'off' || this.pendKind !== kind ||
        (kind === KIND_STROKE && width !== this.pendWidth)) {
      this.flushPath();
      this.pendKind = kind;
      this.pendWidth = width;
      this.lastCmd = 0;
    }
  }

  flushPath() {
    if (this.group === 'global') { this.bucketKey = null; this.pendKind = 0; return; }
    if (this.pendKind === 0) return;
    if (this.pd.n === 0) { this.pendKind = 0; return; }
    this.openGroup();
    const w = this.w;
    w.ascii('<path d="');
    w.bytes(this.pd.view());
    w.ascii('"');
    if (this.group === 'off') {
      const hex = hexRgb(this.rgb);
      if (this.pendKind === KIND_STROKE) {
        w.ascii(` fill="none" stroke="${hex}" stroke-width="`);
        writeNum(w, this.pendWidth, 3);
        w.ascii('"');
      } else {
        w.ascii(` fill="${hex}" stroke="none"`);
      }
    } else if (this.pendKind === KIND_STROKE) {
      w.ascii(' fill="none" stroke-width="');
      writeNum(w, this.pendWidth, 3);
      w.ascii('"');
    }
    w.ascii('/>');
    this.pd.n = 0;
    this.pendKind = 0;
    this.counts.elements++;
  }

  // De <g> gaat pas open als er iets in komt: een kleurwissel zonder tekenwerk
  // (P wisselt honderdduizenden keren van kleur) geeft geen leeg element.
  openGroup() {
    if (this.group !== 'runs') return;
    if (this.rgb === this.openColour) return;
    if (this.openColour !== -1) this.w.ascii('</g>');
    const hex = hexRgb(this.rgb);
    // `stroke-width="0"`: de groep zet `stroke` zodat een streek in dezelfde
    // kleur de kleur niet hoeft te herhalen. Een vulling erft dat ook, en zonder
    // breedte geldt de standaard `stroke-width: 1` (hier één punt): elk gevuld
    // vlak zou dan een omlijning krijgen en dikker zijn dan PostScript
    // voorschrijft.
    //
    // Nul is veilig: een streek schrijft in deze modus altijd zijn eigen
    // `stroke-width` (zie flushPath), en <text> zet fill en stroke zelf.
    this.w.ascii(`<g fill="${hex}" stroke="${hex}" stroke-width="0">`);
    this.openColour = this.rgb;
    this.counts.groups++;
  }

  // --- Sink -----------------------------------------------------------------

  onBegin() {
    const bw = this.box.x1 - this.box.x0;
    const bh = this.box.y1 - this.box.y0;
    const w = this.w;
    w.ascii('<?xml version="1.0" encoding="UTF-8"?>\n');
    w.ascii('<svg xmlns="http://www.w3.org/2000/svg" version="1.1"');
    w.ascii(' width="'); writeNum(w, bw, 3); w.ascii('pt"');
    w.ascii(' height="'); writeNum(w, bh, 3); w.ascii('pt"');
    w.ascii(' viewBox="0 0 '); writeNum(w, bw, 3); w.byte(32); writeNum(w, bh, 3); w.ascii('"');
    // crispEdges onderdrukt de antialias-naden tussen aangrenzende driehoeken.
    if (this.opt.optimise.seamFix) w.ascii(' shape-rendering="crispEdges"');
    w.ascii(' stroke-linecap="round" stroke-linejoin="round">\n');
    // <metadata> is het element dat SVG hiervoor heeft; anders dan een
    // commentaarregel overleeft het een minifier. Eigen namespace, zodat het
    // niet met SVG-namen botst.
    const prov = provenanceFor(this.opt);
    if (prov.level !== 'none') {
      w.ascii('<metadata><pstest xmlns="urn:pstest:1" generator="');
      w.ascii(escapeXmlAttr(prov.generator));
      if (prov.record) {
        w.ascii('">');
        w.ascii(escapeXmlText(provenanceJson(prov.record)));
        w.ascii('</pstest>');
      } else {
        w.ascii('"/>');
      }
      w.ascii('</metadata>\n');
    }
    if (this.opt.page.background !== null) {
      w.ascii(`<rect x="0" y="0" width="100%" height="100%" fill="${hexRgb(this.opt.page.background)}"/>\n`);
    }
    if (this.group === 'global') this.buckets = new Map();
  }

  onColour(rgb) {
    // Eerst het lopende element afmaken: dat hoort nog bij de oude kleur.
    this.flushPath();
    this.rgb = rgb;
  }

  onLineWidth(wPt) { this.lineWidth = wPt; }

  onFont(family, size, expansion) { this.font = { family, size, expansion }; }

  // Oriëntatie wordt genormaliseerd voordat er iets geschreven wordt: 'runs' en
  // 'global' zetten meerdere primitieven in één <path>, en de vulregel daar is
  // non-zero winding. Twee tegengesteld georiënteerde vlakken heffen elkaar in
  // hun overlap op. In de uitvoer van P komen beide draairichtingen ongeveer
  // even vaak voor.
  onFillTriangle(x1, y1, x2, y2, x3, y3) {
    this.begin(KIND_FILL, 0);
    const w = this.pd;
    const ax = this.qx(x1), ay = this.qy(y1);
    const bx = this.qx(x2), by = this.qy(y2);
    const cx = this.qx(x3), cy = this.qy(y3);
    this.moveTo(w, ax, ay);
    if ((bx - ax) * (cy - ay) - (cx - ax) * (by - ay) < 0) {
      this.lineTo(w, cx, cy); this.lineTo(w, bx, by);
    } else {
      this.lineTo(w, bx, by); this.lineTo(w, cx, cy);
    }
    this.close(w);
  }

  onFillQuad(x1, y1, x2, y2, x3, y3, x4, y4) {
    this.begin(KIND_FILL, 0);
    const w = this.pd;
    const ax = this.qx(x1), ay = this.qy(y1);
    const bx = this.qx(x2), by = this.qy(y2);
    const cx = this.qx(x3), cy = this.qy(y3);
    const dx = this.qx(x4), dy = this.qy(y4);
    const area = (ax * by - bx * ay) + (bx * cy - cx * by) +
                 (cx * dy - dx * cy) + (dx * ay - ax * dy);
    this.moveTo(w, ax, ay);
    if (area < 0) { this.lineTo(w, dx, dy); this.lineTo(w, cx, cy); this.lineTo(w, bx, by); }
    else { this.lineTo(w, bx, by); this.lineTo(w, cx, cy); this.lineTo(w, dx, dy); }
    this.close(w);
  }

  onFillRect(x, y, wPt, hPt) {
    this.begin(KIND_FILL, 0);
    const w = this.pd;
    const gx0 = this.qx(x), gx1 = this.qx(x + wPt);
    const gy0 = this.qy(y + hPt), gy1 = this.qy(y);      // y omgeklapt
    this.moveTo(w, gx0, gy0);
    this.lineTo(w, gx1, gy0);
    this.lineTo(w, gx1, gy1);
    this.lineTo(w, gx0, gy1);
    this.close(w);
  }

  onFillDisc(cx, cy, r) {
    this.begin(KIND_FILL, 0);
    // Twee halve bogen in pad-data in plaats van <circle>, zodat de schijf in
    // dezelfde <path> blijft en de kleurgroepering niet breekt.
    const w = this.pd;
    const gcx = this.qx(cx), gcy = this.qy(cy);
    const gr = Math.max(1, Math.round(r * this.grid));
    this.moveTo(w, gcx - gr, gcy);
    // sweep-flag 1, niet 0: de schijf krijgt dezelfde omloopzin als de
    // rechthoeken en driehoeken waarmee hij in één <path> kan staan. Met sweep 0
    // wordt een stip in een gelijkgekleurd vlak een wit gat.
    w.ascii('a'); this.num(w, gr); w.byte(32); this.num(w, gr);
    w.ascii(' 0 1 1 '); this.num(w, 2 * gr); w.ascii(' 0');
    w.ascii('a'); this.num(w, gr); w.byte(32); this.num(w, gr);
    w.ascii(' 0 1 1 '); this.num(w, -2 * gr); w.ascii(' 0');
    this.close(w);
    this.curX = gcx - gr; this.curY = gcy;
    this.lastCmd = 122;
  }

  onFillPath(xy, brk, nPts, nSub, closed) { this.path(xy, brk, nPts, nSub, closed, KIND_FILL, 0); }

  onStrokePath(xy, brk, nPts, nSub, closed) { this.path(xy, brk, nPts, nSub, closed, KIND_STROKE, this.lineWidth); }

  path(xy, brk, nPts, nSub, closed, kind, width) {
    this.begin(kind, width);
    const w = this.pd;
    for (let s = 0; s < nSub; s++) {
      const a = brk[s];
      const b = s + 1 < nSub ? brk[s + 1] : nPts;
      if (b - a === 0) continue;
      this.moveTo(w, this.qx(xy[a * 2]), this.qy(xy[a * 2 + 1]));
      for (let i = a + 1; i < b; i++) this.lineTo(w, this.qx(xy[i * 2]), this.qy(xy[i * 2 + 1]));
      if (closed && closed[s]) this.close(w);
    }
  }

  onText(x, y, angleDeg, sizePt, str, mode) {
    if (this.opt.text === 'skip') return;
    this.flushPath();
    this.openGroup();
    const w = this.w;
    const f = cssFont(this.font.family, this.opt.fontSubstitution);
    const gx = this.qx(x), gy = this.qy(y);
    w.ascii('<text x="'); this.num(w, gx);
    w.ascii('" y="'); this.num(w, gy);
    w.ascii('" font-family="'); w.ascii(f.family);
    w.ascii('" font-size="'); writeNum(w, sizePt, 3);
    w.ascii('"');
    if (f.weight !== 'normal') w.ascii(` font-weight="${f.weight}"`);
    if (f.style !== 'normal') w.ascii(` font-style="${f.style}"`);
    // SVG-y loopt omlaag, dus de PostScript-hoek keert om.
    const rot = -angleDeg;
    const exp = this.font.expansion;
    if (Math.abs(rot) > 1e-9 || Math.abs(exp - 1) > 1e-9) {
      w.ascii(' transform="');
      if (Math.abs(rot) > 1e-9) {
        w.ascii('rotate('); writeNum(w, rot, 4); w.byte(32); this.num(w, gx); w.byte(32); this.num(w, gy); w.ascii(')');
      }
      if (Math.abs(exp - 1) > 1e-9) {
        if (Math.abs(rot) > 1e-9) w.byte(32);
        w.ascii('translate('); this.num(w, gx); w.byte(32); this.num(w, gy); w.ascii(')');
        w.ascii(' scale('); writeNum(w, exp, 4); w.ascii(' 1)');
        w.ascii(' translate('); this.num(w, -gx); w.byte(32); this.num(w, -gy); w.ascii(')');
      }
      w.ascii('"');
    }
    // Kleur staat expliciet op elk <text>: in 'off' en 'global' is er geen <g>
    // die hem levert, en in 'runs' is het hooguit een handvol bytes extra.
    const hex = hexRgb(this.rgb);
    if (mode === 1) {
      w.ascii(` fill="none" stroke="${hex}" stroke-width="`); writeNum(w, this.lineWidth, 3); w.ascii('"');
    } else {
      w.ascii(` fill="${hex}" stroke="none"`);
    }
    w.ascii('>');
    w.utf8(escapeXmlText(str));
    w.ascii('</text>');
    this.counts.text++;
  }

  onEnd() {
    this.flushPath();
    if (this.group === 'global') {
      for (const b of this.buckets.values()) {
        if (b.w.n === 0) continue;
        const hex = hexRgb(b.rgb);
        this.w.ascii(`<path d="`);
        this.w.bytes(b.w.view());
        this.w.ascii('" ');
        if (b.kind === KIND_STROKE) {
          this.w.ascii(`fill="none" stroke="${hex}" stroke-width="`);
          writeNum(this.w, b.width, 3);
          this.w.ascii('"');
        } else {
          this.w.ascii(`fill="${hex}" stroke="none"`);
        }
        this.w.ascii('/>');
        this.counts.elements++;
      }
    } else if (this.openColour !== -1) {
      this.w.ascii('</g>');
    }
    this.w.ascii('\n</svg>\n');
  }

  /** @returns {Uint8Array|null} null als er naar een stream geschreven is */
  result() {
    if (this.w.onChunk !== null) { this.w.drain(); return null; }
    return this.w.take();
  }
}

export function escapeXmlAttr(s) {
  return escapeXmlText(s).replace(/"/g, '&quot;');
}

export function escapeXmlText(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '&') out += '&amp;';
    else if (c === '<') out += '&lt;';
    else if (c === '>') out += '&gt;';
    else if (c.charCodeAt(0) < 32 && c !== '\n' && c !== '\t') out += ' ';
    else out += c;
  }
  return out;
}
