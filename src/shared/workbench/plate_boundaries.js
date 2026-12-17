// De plaatgrenzen (MORVEL56, dezelfde als in de plots) op de werkbladkaart, met het grenstype uit
// Bird (2003): subductie met tandjes naar de overrijdende plaat, ruggen als dubbele lijn, transforms
// gestreept. De lijnen tekent L.geoJSON; de tandjes en de dubbele lijnen staan in schermpixels en
// worden daarom bij elke stand van de kaart opnieuw gelegd (renderer 'update': na pannen, zoomen en
// maatwijziging, niet per frame). Onder SYMBOLS_FROM_ZOOM zijn alle grenzen gewone lijnen: de klasse
// plate_symbols_on op de kaartcontainer schakelt de symbolen in CSS aan (map_canvas.css). Alles in een
// eigen pane onder de tools, want die tekenen in de overlayPane en wat later bijkomt zou daar bovenop
// staan.
//
// De data (~250 kB) komt als los chunk, zodat de hoofdbundel hem niet draagt.

import L from 'leaflet';

import { teethPath, offsetLine, linePath } from '../geo/line_symbols.js';
import { splitLineAtAntimeridian } from '../geo/antimeridian.js';


const PANE = 'plate_boundaries';
const TEETH = { spacing: 14, base: 7, height: 6 };
const RIDGE_OFFSET = 1.6;
const SYMBOLS_FROM_ZOOM = 2.9;   //daaronder alleen lijnen; de zoom is fractioneel

export const symbolsVisible = (zoom) => zoom >= SYMBOLS_FROM_ZOOM;

export function addPlateBoundaries(map) {
    const pane = map.createPane(PANE);
    pane.style.zIndex = 350;
    const renderer = L.svg({ pane: PANE, padding: 2 });

    const syncZoom = () => map.getContainer().classList.toggle('plate_symbols_on', symbolsVisible(map.getZoom()));
    map.on('zoomend', syncZoom);
    syncZoom();

    import(/* webpackChunkName: "plate_boundaries" */ '../assets/geo/plate_boundaries.json')
        .then((mod) => {
            if (!map.getPane(PANE)) return;   //kaart al weg
            const data = recut(mod.default, map.options.crs.lon0 || 0);
            const features = data.features;

            //alle grenzen als lijn; met de symbolen aan verbergt CSS de ruglijn (dubbele lijn van de
            //symboollaag) en zet hij de streepjes van transforms aan
            L.geoJSON(data, {
                pane: PANE, renderer, interactive: false,
                style: (f) => ({
                    className: `plate_boundary plate_boundary_${f.properties.type}`,
                    weight: f.properties.type === 'convergent' ? 2 : 1.5,
                }),
                attribution: '<a href="https://doi.org/10.1029/2011GC003751" target="_blank" rel="noopener">MORVEL56</a>, '
                    + 'types: <a href="https://doi.org/10.1029/2001GC000252" target="_blank" rel="noopener">Bird 2003</a>',
            }).addTo(map);

            new PlateSymbols(features, renderer).addTo(map);
        })
        .catch((err) => console.warn('plate boundaries not loaded', err));
}

//de lijnen zijn in de data op ±180 geknipt; staat de kaart op een andere middenmeridiaan, dan ligt de
//kaartrand op lon0 ± 180 en worden ze daar nog eens geknipt
function recut(geojson, lon0) {
    if (!lon0) return geojson;
    const features = geojson.features.flatMap((f) => {
        const line = f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
        return splitLineAtAntimeridian(line, lon0).map((piece) => ({
            ...f, geometry: { type: 'LineString', coordinates: piece.map((p) => [p.lng, p.lat]) },
        }));
    });
    return { ...geojson, features };
}

//Tandjes en dubbele lijnen als twee SVG-paden in de groep van de renderer, zodat ze meebewegen
//met pannen en zoomanimaties. _rootGroup en _bounds zijn interne velden van L.SVG (Leaflet 1.9.4,
//vastgepind in package.json)
const PlateSymbols = L.Layer.extend({
    initialize(features, renderer) {
        this._teethFeatures = features.filter((f) => f.properties.type === 'subduction' && f.properties.teeth);
        this._ridgeFeatures = features.filter((f) => f.properties.type === 'ridge');
        this._renderer = renderer;
    },

    onAdd(map) {
        const renderer = this._renderer;
        if (!renderer._map) map.addLayer(renderer);
        if (!renderer._rootGroup) renderer._initContainer();

        this._teeth = L.SVG.create('path');
        this._teeth.setAttribute('class', 'plate_symbol plate_symbol_teeth');
        this._ridges = L.SVG.create('path');
        this._ridges.setAttribute('class', 'plate_symbol plate_symbol_ridge');
        renderer._rootGroup.appendChild(this._teeth);
        renderer._rootGroup.appendChild(this._ridges);

        renderer.on('update', this._redraw, this);
        this._redraw();
    },

    onRemove() {
        this._renderer.off('update', this._redraw, this);
        this._teeth?.remove();
        this._ridges?.remove();
    },

    _redraw() {
        const map = this._map;
        const bounds = this._renderer._bounds;
        if (!map || !bounds) return;

        //uitgezoomd staan de paden leeg: CSS verbergt ze dan al, maar het rekenwerk hoeft ook niet
        if (!symbolsVisible(map.getZoom())) {
            this._teeth.setAttribute('d', 'M0 0');
            this._ridges.setAttribute('d', 'M0 0');
            return;
        }

        //alleen wat (ruim) in beeld ligt; de bounds van de renderer dekken al twee kaartbreedtes extra
        const project = (f) => {
            const pts = f.geometry.coordinates.map(([lng, lat]) => map.latLngToLayerPoint([lat, lng]));
            const box = L.bounds(pts);
            return bounds.intersects(box) ? pts : null;
        };

        let teeth = '';
        for (const f of this._teethFeatures) {
            const pts = project(f);
            if (pts) teeth += teethPath(pts, { ...TEETH, side: f.properties.teeth });
        }
        this._teeth.setAttribute('d', teeth || 'M0 0');

        let ridges = '';
        for (const f of this._ridgeFeatures) {
            const pts = project(f);
            if (pts) ridges += linePath(offsetLine(pts, RIDGE_OFFSET)) + linePath(offsetLine(pts, -RIDGE_OFFSET));
        }
        this._ridges.setAttribute('d', ridges || 'M0 0');
    },
});
