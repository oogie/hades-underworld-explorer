# HADES – underworld explorer

HADES makes maps, cross-sections and movies of tomographic models of the Earth's mantle
in the browser. The site is at https://hades-underworld-explorer.org.

The app is static: there is no server API. All computation happens in the visitor's
browser, with plotting software compiled to WebAssembly.

Built by 9de Online for Utrecht University.
Licence: GPL-3.0-or-later, © Utrecht University.

## Directories

```
src/app_hades/          pages, routes, header and footer
src/shared/             shared code: geo, jobs, params, postscript, store, workbench, components
test/                   tests (node --test)
webpack/                build configuration
backend/                the compute engine: the plotting software as WebAssembly, with worker and manifests
models.config.json      the models the site offers
models/                 the model files (not in git), the topography and the f.<id> files
data/                   the dataset the web server serves, made by `npm run models`
dist/                   the built site
```

## Install and build

```
npm i
npm test
npm start                # dev server at https://localhost:6927/hades/
./build.screen.sh        # production build to dist/
```

npm start and the build run npm run models first. That step stops with a message
as long as there is no model file in models/.

The build uses Font Awesome Free. If there are Pro bundles in
src/shared/libs/fontawesome/pro/, the build uses those (see LICENSES.md).

Settings of an installation live in site.env next to build.screen.sh (not in git):
HADES_BASE_PATH, HADES_BUGSINK_DSN, HADES_PLAUSIBLE_DOMAIN, HADES_PLAUSIBLE_SCRIPT.
HADES_BASE_PATH is the path of the app in the URL: /hades without the setting, empty
for an app at the root of a domain. Without the other three the app builds without error
reporting and visitor statistics.

## Models

The repo contains no tomographic models. An installation offers the models from
models.config.json whose file is present in models/; a model without a file is
skipped. The config in the repo is that of the site itself, with for each model the
publication it comes from.

A model is a D3INT file, ascii or binary. The format is described in
docs/model_import/model_import_spec.ms; docs/model_import/netcdf_to_d3int.py converts
a NetCDF file.

A model in models.config.json:

```
{
    "id": "MyModel",
    "file": "MyModel.d3int",
    "type": "P",
    "status": "relevant",
    "year": 2020,
    "citation": "Someone et al. (2020)",
    "urls": ["https://doi.org/..."]
}
```

| Field                      | Meaning                                                                                                                                       |
|----------------------------|-----------------------------------------------------------------------------------------------------------------------------------------------|
| `id`                       | name of the model in the app and in saved settings                                                                                            |
| `file`                     | path of the file under `models/`                                                                                                              |
| `type`                     | `P`, `S` or `votemap`                                                                                                                         |
| `status`                   | group on the Models page: `recommended`, `relevant`, `work-in-progress`, `relevant-historical` or `historical`; `relevant` without this field |
| `year`, `citation`, `urls` | the publication, as shown on the Models page                                                                                                  |
| `label`                    | name on screen, when it differs from `id`                                                                                                     |
| `depthRangeKm`             | `{ "min": 0, "max": 670 }`: the depth range the app allows; without this field a regional model and a vote map get the range from the file    |
| `layerBounds`              | `{ "x1": -25, "y1": 30, "x2": 45, "y2": 60 }`: the map window of a regional model; without this field it follows from the grid                |
| `voteComposition`          | for a vote map: what the votes consist of, for example `P+S`                                                                                  |
| `metadata`                 | path under `models/` of a custom `f.<id>` file for the plotting software; without this field the step makes one                               |
| `alias`                    | second name under which saved settings find the model                                                                                         |

topography in the config is the path under models/ of the topography for the
cross-sections.

npm run models checks every model file, reads grid and depths from the header and
writes the dataset to data/<datasetId>/: the files themselves (as hardlinks), a gzip
version of each file and manifest.json for the app. The datasetId is a hash over the
files. The browser stores a model under that id, so a changed file is downloaded again.

## Hosting

Any web server that serves static files will do. build.screen.sh prepares a directory
Screen next to the source code, containing only symlinks; the web server points at
that directory.

- Every entry of dist/ gets a symlink. A direct link to, for example, /layers thus finds a real index.html.
- data points to the dataset and is reachable as /data/<datasetId>.

The browser stores downloaded model files itself, through the browser Cache API.