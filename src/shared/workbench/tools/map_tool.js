// Gedeelde mechaniek van de kaarttools (layer_bounds_tool.js, slice_tool.js). Een tool geeft drie haken:
// build(map) maakt zijn vormen en grepen, teardown(map) haalt ze weg, refresh(map) tekent ze naar de
// state. Hier zit wat voor beide gelijk is: de grepen als Leaflet-markers (slepen, pijltjestoetsen,
// Shift-slepen, een label bij de greep tijdens het slepen, afronden zolang een modifier-toets vast is),
// de schermmeetkunde en het in- en uithaken op de kaart (MapCanvas: attach/detach/refresh).

import L from 'leaflet';
import './handles.css';

import { keyboardNudge } from './handle_keyboard.js';
import { chevronsAlong } from './chevrons.js';
import { helpers } from '../../helpers/helpers.js';
import { snapStep } from '../../geo/sphere.js';
import { splitLineAtAntimeridian, clipRingToWorlds, densifyMeridians, densifyPoleEdges, unwrap } from '../../geo/antimeridian.js';


//het label staat boven de greep; op een aanraakscherm een stuk hoger, zodat hij boven de vinger uitkomt
const TIP_OFFSET_PX = 10;
const TIP_OFFSET_TOUCH_PX = 44;
const TIP_FLASH_MS = 2000;   //na een pijltjestoets blijft het label zo lang staan
const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];


export function createMapTool({ build, teardown, refresh }) {
    let map = null;
    let drag = null;        //{ spec, marker } van de greep die vastgehouden wordt
    let dragAt = null;      //laatste aanwijzerpositie tijdens het slepen
    let snap = false;       //een modifier (Shift/Ctrl/Alt) rondt af
    let tip = null;         //het label, met de greep waar hij aan hangt en de timer die hem na een toets weer weghaalt
    let tipMarker = null;
    let tipTimer = null;
    let pointerType = '';   //van de laatste pointerdown op een greep: 'touch' zet het label hoger
    let clickHandler = null;   //(latlng) => void zolang een klik op de kaart iets doet (setMapClick)

    function onMapClick(e) {
        clickHandler?.(e.latlng);
    }

    //de kaart laat zien dat een klik nu iets neerzet (kruiscursor), en een dubbelklik zoomt dan niet in:
    //twee punten snel na elkaar zetten zou anders ook de kaart verspringen
    function applyClickMode() {
        if (!map) return;
        map.getContainer().classList.toggle('map_click_mode', Boolean(clickHandler));
        if (clickHandler) map.doubleClickZoom.disable();
        else map.doubleClickZoom.enable();
    }

    function redraw() {
        if (map) refresh(map);
    }

    //snap gaat als rasterstap in graden (0: niet afronden); de stap hangt van de zoom af
    function apply(latlng) {
        drag.spec.onDrag(latlng, snap ? snapStep(map.getZoom()) : 0);
        updateTip(drag.spec);
    }

    //de modifier-toetsen ook zonder muisbeweging volgen, zodat de vorm meteen springt (of weer loslaat)
    function onModifierKey(e) {
        if (!drag || !dragAt) return;
        if (e.key === 'Alt') e.preventDefault();   //anders opent Alt in sommige browsers het menu
        const next = hasModifier(e);
        if (next === snap) return;
        snap = next;
        apply(dragAt);
    }

    function startDrag(spec, marker) {
        drag = { spec, marker };
        dragAt = marker.getLatLng();
        snap = false;
        spec.onStart?.(dragAt);
        if (spec.label) {
            const touch = pointerType ? pointerType === 'touch' : Boolean(window.matchMedia?.('(pointer: coarse)').matches);
            showTip(spec, marker, touch);
        }
        document.addEventListener('keydown', onModifierKey);
        document.addEventListener('keyup', onModifierKey);
    }

    function stopDrag() {
        document.removeEventListener('keydown', onModifierKey);
        document.removeEventListener('keyup', onModifierKey);
        hideTip();
        drag = null;
        dragAt = null;
        snap = false;
    }

    function showTip(spec, marker, touch) {
        hideTip();
        tip = L.tooltip({
            permanent: true, direction: 'top', interactive: false,
            offset: [0, -(touch ? TIP_OFFSET_TOUCH_PX : TIP_OFFSET_PX)],
            className: touch ? 'handle_tip touch' : 'handle_tip',
        });
        tipMarker = marker;
        marker.bindTooltip(tip).openTooltip();
        updateTip(spec);
    }

    function hideTip() {
        clearTimeout(tipTimer);
        tipTimer = null;
        if (tip) tipMarker.unbindTooltip();
        tip = null;
        tipMarker = null;
    }

    //rood zolang er afgerond wordt
    function updateTip(spec) {
        if (!tip) return;
        tip.setContent(spec.label(snap));
        tip.getElement()?.classList.toggle('snapped', snap);
    }

    //na een pijltjestoets: het label even laten zien (het volgt de greep), elke toets verlengt
    function flashTip(spec, marker) {
        if (tipMarker === marker) updateTip(spec);
        else showTip(spec, marker, false);
        clearTimeout(tipTimer);
        tipTimer = setTimeout(hideTip, TIP_FLASH_MS);
    }

    //schermrichting van 'from' naar 'to'; project() rondt niet af, latLngToLayerPoint wel
    function screenDirection(from, to) {
        const f = map.project([from.lat, from.lng]);
        const t = map.project([to.lat, to.lng]);
        const dx = t.x - f.x;
        const dy = t.y - f.y;
        const len = Math.sqrt(dx * dx + dy * dy) || 1;
        return { x: dx / len, y: dy / len };
    }

    return {
        attach(target) {
            map = target;
            build(map);
            map.on('zoomend', redraw);
            map.on('click', onMapClick);
            applyClickMode();
            redraw();
        },

        detach() {
            if (!map) return;
            map.off('zoomend', redraw);
            map.off('click', onMapClick);
            map.getContainer().classList.remove('map_click_mode');
            map.doubleClickZoom.enable();
            teardown(map);
            map = null;
        },

        refresh: redraw,

        //Een klik op de kaart zelf (niet op een greep, en niet het loslaten na het verslepen van de kaart)
        //aan `handler` geven: (latlng) => void. null zet het weer uit.
        setMapClick(handler) {
            clickHandler = handler || null;
            applyClickMode();
        },

        //De stukken van een figuur zijn op ±180 geknipt. Op Mercator is dat de kaartrand en blijft alles
        //zoals het is. Op de wereldkaarten (Mollweide, Robinson, Hammer, Winkel-Tripel; map_projections.js, crs.lon0 gezet) ligt de kaartrand op
        //lon0 ± 180: staat de middenmeridiaan niet op 0, dan knipt dit de stukken daar nog eens (eerst
        //doorlopend gemaakt, zodat ook twee losse punten aan weerszijden van de rand goed gaan); en op
        //zijden langs een meridiaan, daar een boog, komen tussenpunten (densifyMeridians). Op een poolkaart
        //(crs.pole gezet) is er geen kaartrand op een meridiaan en zijn meridianen recht; de stukken sluiten
        //op ±180 vanzelf aan, alleen zijden langs een pool (de buitencirkel) krijgen tussenpunten.
        //pieces: lijnen; polygons: vlakken als [buitenring, ...gaten], terug als losse ringen (de vulling
        //is evenodd, de nesting doet er niet toe)
        pieces(pieces) {
            const crs = map?.options.crs;
            if (crs?.pole) return pieces.map((piece) => densifyPoleEdges(piece));
            const lon0 = crs?.lon0;
            if (lon0 === undefined) return pieces;
            const cut = lon0 ? pieces.flatMap((piece) => splitLineAtAntimeridian(unwrap(piece), lon0)) : pieces;
            return cut.map((piece) => densifyMeridians(piece));
        },
        polygons(polygons) {
            const crs = map?.options.crs;
            const closed = (ring, densify) => densify([...ring, ring[0]]).slice(0, -1);
            if (crs?.pole) return polygons.map((rings) => rings.map((ring) => closed(ring, densifyPoleEdges)));
            const lon0 = crs?.lon0;
            if (lon0 === undefined) return polygons;
            const cut = lon0 ? polygons.flatMap((rings) => rings.flatMap((ring) => clipRingToWorlds(ring, lon0)).map((r) => [r])) : polygons;
            return cut.map((rings) => rings.map((ring) => closed(ring, densifyMeridians)));
        },

        //wat er nu op de kaart te zien is, voor "new …". Op een poolkaart zeggen de kaartgrenzen in
        //lat/lng niets; daar komt de spanne uit de schaal (de projectie is rond de pool vrijwel
        //afstandsgetrouw: 360° over de wereldbreedte)
        visibleView() {
            if (!map) return null;
            const c = map.getCenter();
            if (map.options.crs.pole) {
                const size = map.getSize();
                const degPerPx = 360 / map.options.crs.scale(map.getZoom());
                return { lat: c.lat, lng: c.lng, latSpan: Math.min(180, size.y * degPerPx), lngSpan: Math.min(360, size.x * degPerPx) };
            }
            const b = map.getBounds();
            return { lat: c.lat, lng: c.lng, latSpan: b.getNorth() - b.getSouth(), lngSpan: Math.min(360, b.getEast() - b.getWest()) };
        },

        //de greep die vastgehouden wordt: { spec, marker } of null
        dragging() {
            return drag;
        },

        setOnMap(group, visible) {
            if (visible && !map.hasLayer(group)) group.addTo(map);
            if (!visible && map.hasLayer(group)) map.removeLayer(group);
        },

        //een punt `px` beeldpunten vanaf `centre`, in de schermrichting van `centre` naar `towards`
        offsetFrom(centre, towards, px) {
            const dir = screenDirection(centre, towards);
            const p = map.latLngToLayerPoint([centre.lat, centre.lng]);
            return map.layerPointToLatLng(L.point(p.x + dir.x * px, p.y + dir.y * px));
        },

        //een punt (dx, dy) beeldpunten naast `point` op het scherm (x naar rechts, y omlaag)
        offsetScreen(point, dx, dy) {
            const p = map.latLngToLayerPoint([point.lat, point.lng]);
            return map.layerPointToLatLng(L.point(p.x + dx, p.y + dy));
        },

        //een punt `px` beeldpunten voorbij `point`, in de schermrichting van `inner` naar `point`
        pushOut(inner, point, px) {
            const dir = screenDirection(inner, point);
            const p = map.latLngToLayerPoint([point.lat, point.lng]);
            return map.layerPointToLatLng(L.point(p.x + dir.x * px, p.y + dir.y * px));
        },

        //hoek op het scherm van `centre` naar `point`, met de klok mee in graden
        screenAngle(centre, point) {
            const dir = screenDirection(centre, point);
            return Math.atan2(dir.y, dir.x) * 180 / Math.PI;
        },

        //carets (>) in de looprichting langs lijnen van {lat, lng}-punten (chevrons.js), elk als drie
        //{lat, lng}-punten; maat en afstand in beeldpunten, dus ze schalen niet mee met de zoom
        //Eerst op de kaartrand knippen: een stuk dat daar overheen loopt springt op het scherm van de
        //ene rand naar de andere, en de carets zouden die sprong volgen.
        chevrons(pieces, options) {
            const toScreen = (p) => map.latLngToLayerPoint([p.lat, p.lng]);
            const fromScreen = (p) => map.layerPointToLatLng(L.point(p.x, p.y));
            return this.pieces(pieces).flatMap((piece) => chevronsAlong(piece.map(toScreen), options).map((c) => c.map(fromScreen)));
        },

        //de cursor hoort bij de richting waarin de greep op het scherm staat en draait dus mee
        resizeCursor(inner, point) {
            const angle = this.screenAngle(inner, point);
            const idx = ((Math.round(angle / 45) % 4) + 4) % 4;
            return RESIZE_CURSORS[idx];
        },

        //een greep. spec: {
        //    className: string              naast 'map_handle'
        //    size: number                   (optional) beeldpunten, standaard 14
        //    html: string                   (optional) inhoud van de greep, zoals een letter
        //    title: string
        //    onStart: (latlng) => void      (optional) bij het pakken, met de plek van de greep
        //    onDrag: (latlng, step) => void de greep is naar latlng gesleept; step: rasterstap in graden, 0 = niet afronden
        //    label: (snap) => string        (optional) tekst bij de greep tijdens het slepen
        //    ...eigen velden, terug te vinden via dragging().spec
        //}
        //Pijltjestoetsen doen onStart + onDrag alsof de greep een stukje gesleept is (handle_keyboard.js).
        handle(spec) {
            const size = spec.size || 14;
            const marker = L.marker([0, 0], {
                draggable: true,
                keyboard: false,
                title: spec.title,
                icon: L.divIcon({ className: `map_handle ${spec.className}`, iconSize: [size, size], html: spec.html || '' }),
            });

            marker.on('dragstart', () => startDrag(spec, marker));
            marker.on('drag', (e) => {
                snap = hasModifier(e.originalEvent);
                dragAt = e.target.getLatLng();
                apply(dragAt);
            });
            //pas na het slepen zetten we de greep zelf recht; tijdens het slepen volgt hij de aanwijzer
            marker.on('dragend', () => {
                stopDrag();
                redraw();
            });

            keyboardNudge(marker, () => map, (latlng) => {
                spec.onStart?.(marker.getLatLng());
                spec.onDrag(latlng, false);
                if (spec.label && !drag) flashTip(spec, marker);
            });

            marker.on('add', () => {
                const el = marker.getElement();
                if (!el || el.dataset.mapHandle) return;
                el.dataset.mapHandle = '1';
                el.addEventListener('pointerdown', (e) => { pointerType = e.pointerType || ''; }, true);
                allowShiftDrag(el);
            });

            return marker;
        },
    };
}


//Leaflet slaat een muisklik met Shift op een sleepbare greep over (Shift is voor de box-zoom, die hier
//uitstaat): dezelfde klik nog eens afvuren zonder Shift, zodat Shift+slepen ook werkt als je Shift al
//vasthoudt vóór de klik. De sleepbeweging zelf leest Shift daarna gewoon uit de muisbewegingen.
function allowShiftDrag(el) {
    el.addEventListener('mousedown', (e) => {
        if (!e.shiftKey || !e.isTrusted) return;
        e.stopImmediatePropagation();
        el.dispatchEvent(new MouseEvent('mousedown', {
            bubbles: true, cancelable: true, view: window,
            button: e.button, buttons: e.buttons, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY,
            ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey, shiftKey: false,
        }));
    }, true);
}

function hasModifier(e) {
    return Boolean(e && (e.shiftKey || e.ctrlKey || e.altKey));
}

//een punt op het raster (stap in graden), voor het afronden van een greep die een coördinaat zet
export function snapPoint(p, step = 1) {
    return { lat: Math.round(p.lat / step) * step, lng: Math.round(p.lng / step) * step };
}

export function formatPoint(p) {
    return helpers.general.formatLatLng(p);
}
