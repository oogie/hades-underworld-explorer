# shared/postscript: PostScript omzetten in de browser

PostScript erin, `svg` / `pdf` / `png` / `jpeg` / `mp4` / `json` eruit. Alles
gebeurt in de browser van de bezoeker; er gaat geen byte naar een server om
omgezet te worden.

```
converter.js        wat de app aanroept: één worker, opdrachten op een rij
convert.worker.js   het berichtcontract, buiten de main thread
engine/             de engine: parser, IR, renderers
  index.js          de enige ingang van de engine
  platform.js       het enige bestand dat browser-globals noemt
```

Wie een plot wil omzetten heeft aan `converter.js` genoeg:

```js
import { createConverter, mediaTypeFor, extensionFor } from '<pad>/shared/postscript/converter.js'
```

`engine/` rechtstreeks importeren hoort alleen in `convert.worker.js` thuis. Het
parsen van een plot van een paar megabyte duurt honderden milliseconden, en dat
is precies lang genoeg om de main thread zichtbaar te laten haperen.

## Opbouw van de engine

Buiten `engine/platform.js` noemt de engine geen browser-global. Parsen, meten
en schrijven zijn daardoor zuiver rekenwerk dat los te testen is.

`engine/provenance.js` schrijft naam en versie van de engine in elke PDF, PNG, JPEG en
MP4. Het versienummer moet worden opgehoogd zodra de engine wijzigt.
