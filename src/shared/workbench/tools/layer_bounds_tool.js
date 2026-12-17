// Het tekengereedschap van Layers: een gedraaid vak op de bol met grepen op de hoeken, de
// zijkanten, het middelpunt en een rotatiegreep. Globaal vrij ('centre') blijven alleen het middelpunt
// en de rotatiegreep over: die hangt dan recht boven het middelpunt, in de richting die in het plaatje
// boven wordt. De mechaniek (markers, slepen, labels, afronden, in- en uithaken op MapCanvas) komt uit
// map_tool.js.
//
// Het venster zelf staat in de werkbladstate ({lat, lng, a, b, rotation}, zie geo/layerwindow.js);
// het gereedschap leest het via getWindow() en meldt wijzigingen via onChange(patch). Na elke
// redraw roept MapCanvas refresh() aan, zodat getypte coördinaten de tekening verplaatsen.

import L from 'leaflet';
import './layer_bounds_tool.css';

import * as sphere from '../../geo/sphere.js';
import * as anti from '../../geo/antimeridian.js';
import * as bounds from '../../geo/layerbounds.js';
import { createMapTool, formatPoint } from './map_tool.js';


//afstand van de rotatiegreep buiten de hoek, in beeldpunten zodat hij niet meeschaalt
const ROTATION_OFFSET_PX = 30;
//globaal vrij: afstand van de rotatiegreep tot het middelpunt (de middelpuntgreep is 28px groot)
const CENTRE_ROTATION_PX = 60;
const OUTLINE_STEPS = 48;


//opties: {
//    getWindow: () => {lat, lng, a, b, rotation} | null   (null: nog geen venster, niets tekenen)
//    getMode: () => 'windowed' | 'centre' | 'hidden'     centre: alleen het middelpunt (globaal vrij)
//    onChange: (patch) => void
//}
export function createLayerBoundsTool({ getWindow, getMode, onChange }) {
    let shapes = null;
    let centreGroup = null;
    let handleGroup = null;
    let rotateGroup = null;   //de rotatiegreep met zijn lijntje: ook zichtbaar bij globaal vrij
    let handles = [];
    let rotationGrab = 0;

    function frameOf(w) {
        return sphere.makeFrame(w.lng, w.lat, w.rotation);
    }

    const tool = createMapTool({
        build() {
            //vulling en rand apart: de sluitnaad van een omsloten poolkap moet wel vullen, niet als lijn tonen
            shapes = L.layerGroup();
            shapes.shape = L.polygon([], { className: 'bounds_shape', stroke: false, fillRule: 'evenodd' }).addTo(shapes);
            shapes.border = L.polyline([], { className: 'bounds_border', weight: 2, interactive: false }).addTo(shapes);
            shapes.topEdge = L.polyline([], { className: 'bounds_top', weight: 6, interactive: false }).addTo(shapes);
            centreGroup = L.layerGroup();
            handleGroup = L.layerGroup();
            rotateGroup = L.layerGroup();
            rotateGroup.line = L.polyline([], { className: 'map_rotateline', weight: 1, dashArray: '3 3', interactive: false }).addTo(rotateGroup);
            handles = [];

            addHandle('center', 0, 'handle_center', 'move (hold Shift to snap to the grid)');
            for (let i = 0; i < 4; i++) addHandle('corner', i, 'handle_corner', 'resize (hold Shift to snap to the grid)');
            for (let i = 0; i < 4; i++) addHandle('edge', i, 'handle_edge', 'resize (hold Shift to snap to the grid)');
            addHandle('rotate', 0, 'handle_rotate', 'rotate (hold Shift for steps of 15°)');
        },

        teardown(map) {
            for (const group of [shapes, centreGroup, handleGroup, rotateGroup]) map.removeLayer(group);
        },

        refresh,
    });

    function addHandle(kind, index, className, title) {
        const marker = tool.handle({
            kind, index, title,
            className: 'bounds_handle ' + className,
            size: kind === 'center' ? 28 : 14,
            onStart(p) {
                if (kind === 'rotate') rotationGrab = bounds.rotationGrab(frameOf(getWindow()), p.lng, p.lat);
            },
            onDrag(latlng, snap) {
                const frame = frameOf(getWindow());
                let patch;
                if (kind === 'center') patch = bounds.dragCenter(latlng.lng, latlng.lat);
                else if (kind === 'corner') patch = bounds.dragCorner(frame, latlng.lng, latlng.lat);
                else if (kind === 'edge') patch = bounds.dragEdge(frame, index, latlng.lng, latlng.lat);
                else patch = { rotation: bounds.rotationFrom(frame, rotationGrab, latlng.lng, latlng.lat) };

                //afronden: de hoek op 15°, de rest op het raster (snap = de stap in graden)
                if (snap) patch = kind === 'rotate' ? { rotation: bounds.snapRotation(patch.rotation) } : bounds.snapPatch(patch, snap);
                onChange(patch);
            },
            //rotatie: de hoek; middelpunt: de coördinaat; hoek en zij: de afmeting
            label() {
                const w = getWindow();
                if (kind === 'rotate') return `${Math.round(w.rotation)}°`;
                if (kind === 'center') return formatPoint(w);
                return `${(2 * w.a).toFixed(1)}° × ${(2 * w.b).toFixed(1)}°`;
            },
        });

        (kind === 'center' ? centreGroup : kind === 'rotate' ? rotateGroup : handleGroup).addLayer(marker);
        handles.push({ kind, index, marker });
    }

    function refresh(map) {
        const w = getWindow();
        const mode = w ? getMode() : 'hidden';
        tool.setOnMap(shapes, mode === 'windowed');
        tool.setOnMap(handleGroup, mode === 'windowed');
        tool.setOnMap(centreGroup, mode !== 'hidden');
        tool.setOnMap(rotateGroup, mode !== 'hidden');
        if (mode === 'hidden') return;

        const frame = frameOf(w);
        const latlngs = (pieces) => pieces.map((piece) => piece.map((p) => [p.lat, p.lng]));

        if (mode === 'windowed') {
            //fillPieces levert vlakken met gaten als [buitenring, ...gaten], de nesting die Leaflet wil
            shapes.shape.setLatLngs(tool.polygons(bounds.fillPieces(frame, w.a, w.b, OUTLINE_STEPS)).map(latlngs));
            shapes.border.setLatLngs(latlngs(tool.pieces(bounds.outlinePieces(frame, w.a, w.b, OUTLINE_STEPS))));
            shapes.topEdge.setLatLngs(latlngs(tool.pieces(anti.splitLineAtAntimeridian(bounds.topEdge(frame, w.a, w.b, OUTLINE_STEPS)))));
        }

        const insets = {
            corner: bounds.cornerInsets(frame, w.a, w.b),
            edge: bounds.edgeInsets(frame, w.a, w.b),
        };
        const centre = { lat: w.lat, lng: w.lng };
        //globaal vrij: de greep staat op vaste afstand boven het middelpunt, in de richting die boven wordt
        //(de bovenste zijgreep van een klein vak geeft die richting)
        const up = bounds.edgeMidpoints(frame, 1, 1)[1];
        const positions = {
            center: [centre],
            corner: bounds.corners(frame, w.a, w.b),
            edge: bounds.edgeMidpoints(frame, w.a, w.b),
            rotate: [mode === 'windowed'
                ? tool.pushOut(bounds.anchorInset(frame, w.a, w.b), bounds.anchorCorner(frame, w.a, w.b), ROTATION_OFFSET_PX)
                : tool.offsetFrom(centre, up, CENTRE_ROTATION_PX)],
        };
        const dragging = tool.dragging();

        //de rotatiegreep hangt aan de hoekgreep rechtsonder (globaal vrij: aan het middelpunt); tijdens het
        //slepen volgt het lijntje de greep
        const anchor = mode === 'windowed' ? bounds.anchorCorner(frame, w.a, w.b) : centre;
        const tip = dragging?.spec.kind === 'rotate' ? dragging.marker.getLatLng() : positions.rotate[0];
        rotateGroup.line.setLatLngs(tool.pieces([[anchor, tip]]).map((piece) => piece.map((p) => [p.lat, p.lng])));

        for (const handle of handles) {
            const p = positions[handle.kind][handle.index];

            //de kaart herhaalt de wereld niet, dus de greep moet binnen -180..180 staan
            if (dragging?.marker !== handle.marker) handle.marker.setLatLng([p.lat, sphere.normalizeAngle(p.lng)]);

            //de cursor hoort bij de richting waarin de greep op het scherm staat en draait dus mee
            const el = handle.marker.getElement();
            if (el && (handle.kind === 'corner' || handle.kind === 'edge')) {
                el.style.cursor = tool.resizeCursor(insets[handle.kind][handle.index], p);
            }
        }
    }

    return tool;
}
