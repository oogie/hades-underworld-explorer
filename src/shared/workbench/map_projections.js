// De projecties van de werkbladkaart (map_canvas.js): per keuze uit params/common.js een Leaflet-CRS en een
// ondergrond. Mercator is de ingebouwde CRS met de OSM-tiles zoals ze zijn. Mollweide, Robinson, Hammer, Winkel-Tripel en de
// poolkaarten zijn eigen CRS'en (geo/projections.js) met een tile-laag die de OSM-tiles in de browser herprojecteert:
// per doel-tile een plan (geo/tile_reprojection.js), de bron-tiles samengesteld op één canvas, en per cel
// van 16 px een drawImage met een affiene transformatie, geclipt op de cel. De gereedschappen merken er
// niets van: die rekenen via de CRS van de kaart.

import L from 'leaflet';

import { PROJECTIONS, centred, wrapLng } from '../geo/projections.js';
import { planTile, worldOutline } from '../geo/tile_reprojection.js';


export const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
export const OSM_MAX_ZOOM = 12;

const SOURCE_CACHE_SIZE = 128;   //gedecodeerde bron-tiles van 256 px, ~256 kB elk


//de CRS en de begrenzing van het pannen voor een projectiekeuze (de sleutels van PROJECTIONS, anders
//Mercator) en een middenmeridiaan (graden; niet bij Mercator en de poolkaarten). crs.lon0 is die meridiaan: de
//tools knippen hun figuren op lon0 ± 180, de rand van de kaart. Op een poolkaart is crs.pole de pool in
//het midden (90 of -90) en is er geen kaartrand op een meridiaan (lon0 undefined)
export function crsFor(key, centre = 0) {
    const projection = PROJECTIONS[key];
    if (!projection) return { crs: L.CRS.EPSG3857, maxBounds: L.latLngBounds([-85, -180], [85, 180]) };
    return { crs: crsOf(centred(projection, centre)), maxBounds: worldBounds() };
}

//de ondergrond voor een projectiekeuze
export function baseLayerFor(key, centre = 0) {
    const projection = PROJECTIONS[key];
    if (!projection) return L.tileLayer(OSM_URL, { attribution: OSM_ATTRIBUTION, maxZoom: OSM_MAX_ZOOM, noWrap: true });
    return new ReprojectedTiles(centred(projection, centre));
}

//Dezelfde transformatie als EPSG:3857, zodat een zoomniveau dezelfde schaal houdt als de OSM-tiles; geen
//wrapLng: de wereld staat er één keer. Naar Leaflet toe gaat de lengte in -180..180 (grepen, kaartmidden),
//naar de projectie toe in de wereld van de middenmeridiaan.
function crsOf(projection) {
    const [xmax, ymax] = projection.bounds;
    const lon0 = projection.lon0 || 0;
    const edge = projection.pole ? { pole: projection.pole } : { lon0 };
    const leafletProjection = {
        project(latlng) {
            if (latlng.worldCorner) return L.point(Math.sign(latlng.lng) * xmax, Math.sign(latlng.lat) * ymax);
            const [x, y] = projection.forward(latlng.lat, lon0 + wrapLng(latlng.lng - lon0));
            return L.point(x, y);
        },
        unproject(point) {
            const [lat, lng] = projection.inverse(point.x, point.y);
            return L.latLng(lat, wrapLng(lng));
        },
        bounds: L.bounds([-xmax, -ymax], [xmax, ymax]),
    };
    return L.extend({}, L.CRS.Earth, {
        code: `HADES:${projection.key}`,
        projection: leafletProjection,
        transformation: L.CRS.EPSG3857.transformation,
        wrapLng: undefined,
        ...edge,
    });
}

//Leaflet begrenst het pannen met maxBounds in lat/lng en projecteert daarvan de vier hoeken (±90, ±180),
//in _getBoundsOffset en in de sleephandler. Op de wereldkaarten (Mollweide, Robinson, Hammer, Winkel-Tripel) vallen die hoeken op de polen en
//wordt de begrenzing leeg; op een poolkaart vallen ze op het midden en op de rand. Deze bounds geven hun hoeken daarom gemarkeerd terug (worldCorner), en de
//CRS beeldt een gemarkeerde hoek af op de hoek van de geprojecteerde omhullende. Al het andere volgt
//de projectie zelf.
function worldBounds() {
    const bounds = L.latLngBounds([-90, -180], [90, 180]);
    const corner = (lat, lng) => Object.assign(L.latLng(lat, lng), { worldCorner: true });
    bounds.getNorthWest = () => corner(90, -180);
    bounds.getNorthEast = () => corner(90, 180);
    bounds.getSouthWest = () => corner(-90, -180);
    bounds.getSouthEast = () => corner(-90, 180);
    return bounds;
}


//De herprojecterende tile-laag. createTile geeft meteen een leeg canvas terug en tekent zodra de
//bron-tiles er zijn; een tile die Leaflet intussen uit de DOM heeft gehaald slaat hij over.
const ReprojectedTiles = L.GridLayer.extend({
    options: { attribution: OSM_ATTRIBUTION, maxZoom: OSM_MAX_ZOOM, noWrap: true },

    initialize(projection, options) {
        L.Util.setOptions(this, options);
        this._projection = projection;
    },

    createTile(coords, done) {
        const size = this.getTileSize();
        const tile = L.DomUtil.create('canvas', 'leaflet-tile');
        tile.width = size.x;
        tile.height = size.y;

        const plan = planTile({ projection: this._projection, coords, tileSize: size.x, maxSourceZoom: OSM_MAX_ZOOM });
        if (!plan) {
            setTimeout(() => done(null, tile), 0);
            return tile;
        }
        const outline = worldOutline(this._projection, coords, size.x);
        Promise.all(plan.sources.map((s) => loadSource(s)))
            .then((images) => {
                if (!tile.parentNode) return;
                drawTile(tile, plan, images, outline);
                done(null, tile);
            });
        return tile;
    },
});

//de bron-tiles op één canvas, met boven en onder een rand van de uitgerekte randrij (de poolkappen, zie
//het plan), en dan per cel de bron door de omgekeerde afbeelding getekend, alles geclipt op de wereldrand
function drawTile(tile, plan, images, outline) {
    const src = document.createElement('canvas');
    src.width = plan.columns * 256;
    src.height = plan.rows * 256 + 2 * plan.margin;
    const sctx = src.getContext('2d');
    const last = Math.pow(2, plan.zoom) - 1;
    images.forEach((img, i) => {
        if (!img) return;
        const s = plan.sources[i];
        const dx = (s.x - plan.origin.x) * 256, dy = plan.margin + (s.y - plan.origin.y) * 256;
        sctx.drawImage(img, dx, dy);
        if (s.y === 0) sctx.drawImage(img, 0, 0, 256, 1, dx, 0, 256, plan.margin);
        if (s.y === last) sctx.drawImage(img, 0, 255, 256, 1, dx, dy + 256, 256, plan.margin);
    });

    const ctx = tile.getContext('2d');
    ctx.beginPath();
    outline.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.clip();
    for (const cell of plan.cells) {
        const m = invert(cell.toSource);
        if (!m) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cell.x, cell.y, cell.size, cell.size);
        ctx.clip();
        ctx.setTransform(...m);
        ctx.drawImage(src, 0, 0);
        ctx.restore();
    }
}

//de omgekeerde van een canvas-matrix [a, b, c, d, e, f]; null als hij ontaard is (een cel op de pool)
function invert([a, b, c, d, e, f]) {
    const det = a * d - b * c;
    if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
    return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

//gedeelde cache van bron-tiles (als afbeelding; mislukt → null, dat stuk blijft leeg), met verdringing
//van de langst ongebruikte
const sources = new Map();

function loadSource({ fx, y, z, key }) {
    const hit = sources.get(key);
    if (hit) {
        sources.delete(key);
        sources.set(key, hit);
        return hit;
    }
    const promise = new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = L.Util.template(OSM_URL, { x: fx, y, z });
    });
    sources.set(key, promise);
    if (sources.size > SOURCE_CACHE_SIZE) sources.delete(sources.keys().next().value);
    return promise;
}
