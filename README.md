# HADES – underworld explorer

HADES maakt in de browser kaarten, doorsneden en filmpjes van tomografische modellen
van de aardmantel. De site staat op https://hades-underworld-explorer.org.

De app is statisch: er is geen server-API. Al het rekenwerk gebeurt in de browser van
de bezoeker, met plotsoftware die naar WebAssembly is gecompileerd.

Gemaakt door 9de Online voor de Universiteit Utrecht.
Licentie: GPL-3.0-or-later, © Utrecht University.

## Mappen

    src/app_hades/          pagina's, routes, header en footer
    src/shared/             gedeelde code: geo, jobs, params, postscript, store, workbench, components
    test/                   tests (node --test)
    webpack/                build-configuratie
    backend/                de compute engine: de plotsoftware als WebAssembly, met worker en manifesten
    models.config.json      de modellen die de site aanbiedt
    models/                 de modelbestanden (niet in git), de topografie en de f.<id>-bestanden
    data/                   de dataset die de webserver serveert, gemaakt door `npm run models`
    dist/                   de gebouwde site

## Installeren en builden

    npm i
    npm test
    npm start                # dev-server op https://localhost:6927/hades/
    ./build.screen.sh        # productiebuild naar dist/

`npm start` en de build draaien eerst `npm run models`. Die stap stopt met een melding
zolang er geen modelbestand in `models/` staat.

De build gebruikt Font Awesome Free. Staan er Pro-bundels in
`src/shared/libs/fontawesome/pro/`, dan gebruikt de build die (zie `LICENSES.md`).

Instellingen van een installatie staan in `site.env` naast `build.screen.sh` (niet in git):
`HADES_BUGSINK_DSN`, `HADES_PLAUSIBLE_DOMAIN`, `HADES_PLAUSIBLE_SCRIPT`. Zonder dat bestand
bouwt de app zonder foutrapportage en bezoekersstatistiek.

## Modellen

De repo bevat geen tomografische modellen. Een installatie biedt de modellen uit
`models.config.json` aan waarvan het bestand in `models/` staat; een model zonder
bestand wordt overgeslagen. De config in de repo is die van de site zelf, met per
model de publicatie waar het vandaan komt.

Een model is een D3INT-bestand, ascii of binair. Het formaat staat in
`docs/model_import/model_import_spec.ms`; `docs/model_import/netcdf_to_d3int.py` zet
een NetCDF-bestand om.

Een model in `models.config.json`:

    {
        "id": "MyModel",
        "file": "MyModel.d3int",
        "type": "P",
        "status": "relevant",
        "year": 2020,
        "citation": "Someone et al. (2020)",
        "urls": ["https://doi.org/..."]
    }

| Veld | Betekenis |
|---|---|
| `id` | naam van het model in de app en in opgeslagen instellingen |
| `file` | pad van het bestand onder `models/` |
| `type` | `P`, `S` of `votemap` |
| `status` | groep op de Models-pagina: `recommended`, `relevant`, `work-in-progress`, `relevant-historical` of `historical`; zonder dit veld `relevant` |
| `year`, `citation`, `urls` | de publicatie, zoals de Models-pagina die toont |
| `label` | naam op het scherm, als die anders is dan `id` |
| `depthRangeKm` | `{ "min": 0, "max": 670 }`: het dieptebereik dat de app toelaat; een regionaal model en een votemap krijgen zonder dit veld het bereik uit het bestand |
| `layerBounds` | `{ "x1": -25, "y1": 30, "x2": 45, "y2": 60 }`: het kaartvenster van een regionaal model; zonder dit veld volgt het uit het raster |
| `voteComposition` | bij een votemap: waaruit de stemmen bestaan, bijvoorbeeld `P+S` |
| `metadata` | pad onder `models/` van een eigen `f.<id>`-bestand voor de plotsoftware; zonder dit veld maakt de stap er een |
| `alias` | tweede naam waaronder opgeslagen instellingen het model vinden |

`topography` in de config is het pad onder `models/` van de topografie voor de doorsneden.

`npm run models` controleert elk modelbestand, leest raster en dieptes uit de header en
schrijft de dataset naar `data/<datasetId>/`: de bestanden zelf (als hardlink), een
gzip-versie van elk bestand en `manifest.json` voor de app. Het `datasetId` is een hash
over de bestanden. De browser bewaart een model onder dat id, dus een gewijzigd bestand
wordt opnieuw opgehaald.

## Hosting

Elke webserver die statische bestanden serveert is genoeg. `build.screen.sh` zet naast
de broncode een map `Screen` klaar met alleen symlinks; laat de webserver daarnaar wijzen.

- Elke ingang van `dist/` krijgt een symlink. Een directe link naar bijvoorbeeld
  `/layers` vindt zo een echte `index.html`.
- `data` wijst naar de dataset en is bereikbaar als `/data/<datasetId>`.

De browser bewaart gedownloade modelbestanden zelf via de browser Cache API.
