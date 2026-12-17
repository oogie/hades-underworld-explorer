// De kaart van een werkblad. Leaflet leeft buiten Mithrils diffing: oncreate maakt de kaart, daarna
// raakt Mithril het element niet meer aan. Tools (LayerBoundsTool, SliceTool) haken in via
// attrs.tool met { attach(map), detach(), refresh() }; refresh() volgt op elke redraw. De projectie
// en de middenmeridiaan (map_projections.js) zitten in de CRS van de kaart en die kan Leaflet niet
// wisselen: verandert een van beide, dan wordt de kaart opnieuw gemaakt op dezelfde stand en haakt de
// tool opnieuw in.

import { m } from '../stdimports.js';

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './map_canvas.css';
import { addPlateBoundaries } from './plate_boundaries.js';
import { crsFor, baseLayerFor } from './map_projections.js';


export const comp = {

    //vnode.attrs: {
    //    view: { center: [lat, lng], zoom }      stand; verandert hij van buiten (history), dan volgt de kaart
    //    projection: 'mercator' | 'mollweide' | 'robinson' | 'hammer' | 'winkel3' | 'polar_north' | 'polar_south'   (optional, standaard mercator;
    //                                              de paneelkeuze 'polar' met de pool: geo/projections.js projectionKey)
    //    centre: number                            middenmeridiaan in graden (optional, alleen de eigen projecties)
    //    onMove: function({center, zoom})         (optional)
    //    tool: { attach(map), detach(), refresh() }   (optional)
    //}
    oncreate(vnode) {
        vnode.state.tool = null;
        this.createMap(vnode);

        //de hoogte komt uit de CSS; als die net na het aanmaken pas rond is, weet Leaflet anders niet hoe groot hij is
        setTimeout(() => vnode.state.map?.invalidateSize(), 0);
    },

    onupdate(vnode) {
        if (setupOf(vnode.attrs) !== vnode.state.setup) {
            this.destroyMap(vnode);
            this.createMap(vnode);
        }
        this.syncView(vnode);
        this.syncTool(vnode);
        vnode.state.tool?.refresh?.();
    },

    onremove(vnode) {
        this.destroyMap(vnode);
    },

    createMap(vnode) {
        const view = vnode.attrs.view || { center: [20, 10], zoom: 2 };
        const projection = vnode.attrs.projection || 'mercator';
        const centre = Number(vnode.attrs.centre) || 0;
        const { crs, maxBounds } = crsFor(projection, centre);

        //één wereld: de grepen van de tools rekenen binnen -180..180. De figuren van de tools worden tot twee
        //kaartbreedtes buiten het beeld getekend (padding, standaard 0.1), zodat ze tijdens het pannen niet
        //wegvallen; het zijn er maar een handvol, dus dat kost niets.
        const map = L.map(vnode.dom, {
            crs,
            renderer: L.svg({ padding: 2 }),
            zoomControl: true,
            boxZoom: false,   //Shift+slepen is voor de grepen (rotatie op 15°), niet voor inzoomen
            attributionControl: true,
            minZoom: 1,
            zoomSnap: 0,
            zoomDelta: 0.5,
            maxBounds,
            maxBoundsViscosity: 1,
        }).setView(view.center, view.zoom);

        baseLayerFor(projection, centre).addTo(map);
        addPlateBoundaries(map);

        map.on('moveend', () => {
            const c = map.getCenter();
            vnode.attrs.onMove?.({ center: [c.lat, c.lng], zoom: map.getZoom() });
        });

        //rechtsonder staat het resultaatvierkant (workbench.js), dus de bronvermelding naar boven
        map.attributionControl.setPosition('topright');

        vnode.state.map = map;
        vnode.state.setup = setupOf(vnode.attrs);
        this.syncTool(vnode);
    },

    destroyMap(vnode) {
        vnode.state.tool?.detach();
        vnode.state.tool = null;
        vnode.state.map?.remove();
        vnode.state.map = null;
    },

    //alleen bewegen als de gevraagde stand echt anders is dan wat de kaart toont (history-klik)
    syncView(vnode) {
        const view = vnode.attrs.view;
        const map = vnode.state.map;
        if (!view || !map) return;

        const c = map.getCenter();
        const moved = Math.abs(c.lat - view.center[0]) > 1e-6 || Math.abs(c.lng - view.center[1]) > 1e-6
            || Math.abs(map.getZoom() - view.zoom) > 1e-6;
        if (moved) map.setView(view.center, view.zoom, { animate: false });
    },

    syncTool(vnode) {
        const next = vnode.attrs.tool || null;
        if (next === vnode.state.tool) return;

        vnode.state.tool?.detach();
        next?.attach(vnode.state.map);
        vnode.state.tool = next;
    },

    view() {
        return <div class='comp map_canvas'></div>;
    },

}

//wat een nieuwe kaart vraagt
function setupOf(attrs) {
    return `${attrs.projection || 'mercator'}/${Number(attrs.centre) || 0}`;
}
