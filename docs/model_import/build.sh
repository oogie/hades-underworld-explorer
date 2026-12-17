#!/bin/bash
# Builds src/shared/assets/docs/model_import_spec.pdf from model_import_spec.ms and copies
# netcdf_to_d3int.py next to it. Needs groff, tbl, ps2pdf (ghostscript) and node.
# The pdf is set in the site's fonts: fonts/*.ttf (Poppins and Orelega One, OFL) become groff font
# descriptions via ttf2groff.js, and ghostscript embeds the TTFs from the same directory.
set -euo pipefail

HERE="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
OUT="$ROOT/src/shared/assets/docs"
SPEC="$HERE/model_import_spec.ms"
SCRIPT="$HERE/netcdf_to_d3int.py"
PDF="$OUT/model_import_spec.pdf"

mkdir -p "$OUT"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# groff font descriptions: family P (R, I, B, BI, L) and the title font ORE
mkdir -p "$TMP/font/devps"
while read -r ttf name; do
    node "$HERE/ttf2groff.js" "$HERE/fonts/$ttf.ttf" "$name" > "$TMP/font/devps/$name" 2>/dev/null
done <<'FONTS'
Poppins-Regular PR
Poppins-Italic PI
Poppins-Bold PB
Poppins-Bold PBI
Poppins-Light PL
OrelegaOne-Regular ORE
FONTS

# Only groff-base may be installed (no ms macros): then use the stand-in in tmac/.
MACROS=()
if ! printf '.LP\n' | groff -ms -Tps >/dev/null 2>&1; then
    MACROS=(-M "$HERE/tmac")
fi
groff "${MACROS[@]}" -F "$TMP/font" -ms -t -Tps -dpaper=a4 -P-pa4 -ww "$SPEC" > "$TMP/spec.ps"
# The PDF's dates are those of the last commit of the spec (mtime without git), not the build time:
# otherwise every build changes the file. pdfmark DOCINFO overrides what ghostscript would fill in.
if stamp="$(git -C "$HERE" log -1 --format=%cd --date=format:'%Y%m%d%H%M%S%z' -- "$SPEC" 2>/dev/null)" && [ -n "$stamp" ]; then :; else
    stamp="$(date -r "$SPEC" +%Y%m%d%H%M%S%z)"
fi
pdfdate="D:${stamp:0:14}${stamp:14:3}'${stamp:17:2}'"
gs -q -dNOPAUSE -dBATCH -dSAFER -sDEVICE=pdfwrite -sDocumentUUID=00000000-0000-0000-0000-000000000000 -sInstanceUUID=00000000-0000-0000-0000-000000000000 -sPAPERSIZE=a4 -sFONTPATH="$HERE/fonts" -sOutputFile="$TMP/spec.pdf" \
    -c "[ /CreationDate ($pdfdate) /ModDate ($pdfdate) /DOCINFO pdfmark" -f "$TMP/spec.ps"

# Ghostscript 9.55 derives the trailer /ID from the clock (-dOmitID is 10.x) and writes it as hex or as
# a literal string, whichever is shorter: replace it by the MD5 of the rest of the file, so equal input
# gives an equal file. The trailer comes after the xref, so its length is free to change.
node -e '
const fs = require("fs"), crypto = require("crypto");
const file = process.argv[1], buf = fs.readFileSync(file), text = buf.toString("latin1");
const re = /\/ID \[(?:<[0-9A-Fa-f]*>|\((?:\\.|[^\\)])*\)){2}\]/g;
let match, id = null;
while ((match = re.exec(text))) id = match;
if (!id) throw new Error("build.sh: no /ID in " + file);
const head = buf.subarray(0, id.index), tail = buf.subarray(id.index + id[0].length);
const hex = crypto.createHash("md5").update(head).update(tail).digest("hex").toUpperCase();
fs.writeFileSync(file, Buffer.concat([head, Buffer.from("/ID [<" + hex + "><" + hex + ">]"), tail]));
' "$TMP/spec.pdf"

pages="$(gs -q -dNODISPLAY -dNOSAFER -c "($TMP/spec.pdf) (r) file runpdfbegin pdfpagecount = quit")"
[ "$pages" -ge 1 ] || { echo "build.sh: PDF has no pages" >&2; exit 1; }

cp "$TMP/spec.pdf" "$PDF"
cp "$SCRIPT" "$OUT/netcdf_to_d3int.py"
echo "docs: $PDF ($pages pages), $OUT/netcdf_to_d3int.py"
