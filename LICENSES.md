# Licenties

HADES is GPL-3.0-or-later (zie LICENSE). Dit bestand beschrijft de software en diensten van
derden die de app gebruikt.

## Attributie: THIRD-PARTY-LICENSES.txt

`license-webpack-plugin` schrijft bij elke productiebuild `dist/THIRD-PARTY-LICENSES.txt` met de
licentietekst van elk pakket dat daadwerkelijk in de bundel zit; bouwgereedschap (webpack, babel,
postcss) staat er niet in. Configuratie staat in `webpack/cfgpart.licence.js`. De voettekst linkt
naar dit bestand.

In de bundel:

- `leaflet` 1.9.4 — BSD-2-Clause
- `mithril` 2.3.x — MIT
- `@sentry/browser` 10.x (met `@sentry/core` en `@sentry-internal/*`) — MIT; foutrapportage naar Bugsink, zie hieronder
- `css-loader` en `style-loader` — MIT; devDependencies met een klein stukje runtime in de bundel
- de compute engine in `backend/`: de plotsoftware P en Tomo_plot als WebAssembly, met de JavaScript-runtime
  eromheen — eigen code, zelfde project; de Fortran-bron staat niet in deze repo
- de kleurenpaletten vik en roma uit de Scientific colour maps van Fabio Crameri — MIT (Copyright (c) 2020
  Fabio Crameri); als 256 kleuren per palet in `src/shared/postscript/palette.js`, overgenomen uit
  `cmcrameri` (callumrollo), bron https://www.fabiocrameri.ch/colourmaps/ (doi 10.5281/zenodo.1243862).
  Geen pakket, dus niet in THIRD-PARTY-LICENSES.txt; de notice staat in het bestand zelf.

## Licence-gate

De build faalt op een dependency met een copyleft-licentie (GPL, LGPL, ...). Dat botst niet met
de GPL-licentie van HADES zelf; het zorgt ervoor dat een nieuwe licentie in de bundel een bewuste
keuze is en in dit bestand terechtkomt.

## Font Awesome

De iconen zijn een subset die `npm run fontawesome:subset` genereert (`scripts/build-fontawesome-subset.js`).
De live site gebruikt Font Awesome Pro (licentie van 9de online). Die bundels zijn niet
herdistribueerbaar en staan daarom niet in git: wie ze heeft zet `fontawesome.min.js`, `solid.min.js`
en `light.min.js` in `src/shared/libs/fontawesome/pro/`. Zonder die map bouwt de app met Font Awesome
Free (`@fortawesome/fontawesome-free`; iconen CC BY 4.0, code MIT): de light-iconen worden dan
regular of solid, en een icoon dat alleen in Pro bestaat krijgt de vervanger uit
`src/shared/libs/fontawesome/free.fallbacks.js`. De attributielijst noemt de bron die in de build
zit, zie `cfgpart.licence.js`.

## Tiles van de achtergrondkaart

De achtergrondkaart komt van OpenStreetMap (`tile.openstreetmap.org`). De attributie staat in de
kaart zelf (Leaflet).

## Foutrapportage en statistiek

Fouten gaan via `@sentry/browser` naar Bugsink (Sentry-compatibel; de DSN komt bij de build uit `site.env`), alleen
in de productiebuild en zonder persoonsgegevens (`sendDefaultPii: false`); zie
`src/shared/monitoring/errors.js`. Bezoekersstatistiek via Plausible (`plausible.io`, geen cookies,
script alleen in de productiebuild; zie `webpack/cfgpart.common.js`). Beide hosts staan in de CSP.
Gebruikstelling: per geslaagde creatie gaat één melding (soort, aantal plaatjes, model, modus) naar
een telserver op dezelfde origin (niet in deze repo); die bewaart geen IP of tijdstip. Alle
drie staan uit als de gebruiker op About het delen uitzet (`src/shared/monitoring/optout.js`).

## Plaatgrenzen

De plaatgrenzen op de kaart komen uit het MORVEL56-model (Argus, Gordon & DeMets, 2011), hetzelfde bestand dat P in de plots tekent (`P_MORVEL56_plate_boundaries`, niet in deze repo). Het grenstype (subductie met de onderduikende kant, rug, transform, convergent) komt uit het stappenbestand van Bird (2003, PB2002, `scripts/data/PB2002_steps.dat`, opgehaald van peterbird.name/oldFTP/PB2002/ via mirror.pyrocko.org op 29 okt 2026; vrij verspreid, bronvermelding: Bird, P., 2003, Geochem. Geophys. Geosyst. 4(3), 1027). Omzetting met `npm run plates:geojson -- <morvel-bestand>`.
