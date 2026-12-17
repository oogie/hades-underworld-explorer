// Pijltjestoetsen op een kaartgreep: verplaatsen in beeldpunten, met Shift tien keer zo ver.
// Leaflet geeft een marker zelf alleen Enter en klik, dus dit hangt aan het icoon-element; dat
// wordt bij elk toevoegen aan de kaart opnieuw gemaakt, daarom haken we in op 'add'.

import L from 'leaflet';


const STEP_PX = 4;
const DELTAS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

//getMap: () => L.Map; onMove(latlng): de greep gaat naar latlng alsof hij daarheen gesleept is
export function keyboardNudge(marker, getMap, onMove) {
    marker.on('add', () => {
        const el = marker.getElement();
        if (!el || el.dataset.keyboard) return;
        el.dataset.keyboard = '1';
        el.tabIndex = 0;

        el.addEventListener('keydown', (event) => {
            const delta = DELTAS[event.key];
            const map = getMap();
            if (!delta || !map) return;

            event.preventDefault();
            event.stopPropagation();
            const step = event.shiftKey ? STEP_PX * 10 : STEP_PX;
            const p = map.latLngToLayerPoint(marker.getLatLng());
            onMove(map.layerPointToLatLng(L.point(p.x + delta[0] * step, p.y + delta[1] * step)));
        });
    });
}
