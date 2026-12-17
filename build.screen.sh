#!/bin/bash
# Productiebuild. Bouwt naar dist_next en wisselt die daarna in één stap met dist/, zodat de
# webserver nooit een halve build serveert. De webserver leest dist/ via de symlinks in ../Screen.
set -euo pipefail

# Werk vanuit de map van dit script, waar het ook wordt aangeroepen.
cd "$(dirname "$(readlink -f "$0")")"

# Instellingen van deze installatie: site.env (niet in git) met de HADES_*-variabelen uit
# webpack/cfgpart.common.js.
if [ -f site.env ]; then
    set -a
    . ./site.env
    set +a
fi

# Een testkopie naast de live site herken je aan het bestand .dev-instance (niet in git). Zo'n
# kopie bouwt altijd onder /dev en zonder foutrapportage en bezoekersstatistiek.
if [ -e .dev-instance ]; then
    export HADES_BASE_PATH="/dev"
    export HADES_MONITORING="off"
    echo "dev-kopie: HADES_BASE_PATH=/dev, monitoring uit"
fi

LIVE_DIR="dist"
NEXT_DIR="dist_next"
BACKUP_DIR="dist_prev"
SCREEN_DIR="../Screen"

rm -rf "$NEXT_DIR"

npm ci

# Specificatie-PDF en conversiescript voor de modelimport (naar src/shared/assets/docs/).
docs/model_import/build.sh

export BUILD_OUTPUT_DIR="$NEXT_DIR"
npm run build

test -f "$NEXT_DIR/index.html"

# Bundles van eerdere builds die jonger zijn dan een dag gaan mee naar de nieuwe dist. Een tab
# die vóór de deploy open stond vraagt sommige chunks pas later op (bijvoorbeeld de
# conversieworker) en krijgt anders een 404. cp -p behoudt de tijdstempel, zodat zo'n bundle
# na een dag vanzelf afvalt.
if [ -d "$LIVE_DIR" ]; then
    find "$LIVE_DIR"/chunks "$LIVE_DIR"/index "$LIVE_DIR"/runtime -name '*.js' -mtime -1 -print0 2>/dev/null |
    while IFS= read -r -d '' file; do
        dest="$NEXT_DIR/${file#"$LIVE_DIR"/}"
        [ -e "$dest" ] && continue
        mkdir -p "$(dirname "$dest")"
        cp -p "$file" "$dest"
    done
fi

rm -rf "$BACKUP_DIR"
if [ -d "$LIVE_DIR" ]; then
    mv "$LIVE_DIR" "$BACKUP_DIR"
fi
mv "$NEXT_DIR" "$LIVE_DIR"

# Leesrechten voor de webserver (gebruiker www-data).
setfacl -R -m u:www-data:rX "$LIVE_DIR" || echo "let op: setfacl mislukt"

# ../Screen is de map die de webserver serveert: één symlink per ingang van dist/. Elke route
# heeft een eigen index.html, zodat een directe link werkt.
for entry in "$LIVE_DIR"/*; do
    ln -sfn "../Screen.src/$entry" "$SCREEN_DIR/$(basename "$entry")"
done
# De dataset (data/, gemaakt door `npm run models`) staat buiten dist/ en krijgt een eigen symlink.
setfacl -R -m u:www-data:rX data || echo "let op: setfacl op data/ mislukt"
ln -sfn "../Screen.src/data" "$SCREEN_DIR/data"
for link in "$SCREEN_DIR"/*; do
    [ -L "$link" ] && [ ! -e "$link" ] && rm "$link" && echo "dode symlink weg: $link" || true
done

echo "live: $(grep -o '"version": *"[^"]*"' package.json)"
