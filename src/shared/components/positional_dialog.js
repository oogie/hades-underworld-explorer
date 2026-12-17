// Paneel dat op de plek van zijn anker openvalt: een leeg element
// van 0×0 dat je direct na de knop zet en met CSS positioneert; de inhoud hangt eraan, en een
// lichte sluier over de hele pagina sluit het bij een klik ernaast. Escape sluit ook.

import { m } from '../stdimports.js';

import './positional_dialog.css';


export const comp = {

    //vnode.attrs: {
    //    isOpen: bool
    //    onClose: function()           klik op de sluier of Escape
    //    fillcontainer: bool           (optional) het anker neemt de breedte van zijn container (of de CSS) aan
    //    openup: bool                  (optional) de inhoud hangt boven het anker in plaats van eronder
    //}
    oncreate(vnode) {
        //de listener leeft langer dan deze vnode; de actuele attrs staan in state (zie onupdate)
        vnode.state.attrs = vnode.attrs;
        vnode.state.onKey = (e) => {
            const attrs = vnode.state.attrs;
            if (e.key === 'Escape' && attrs.isOpen) { attrs.onClose?.(); m.redraw(); }
        };
        document.addEventListener('keydown', vnode.state.onKey);
    },

    onupdate(vnode) {
        vnode.state.attrs = vnode.attrs;
    },

    onremove(vnode) {
        document.removeEventListener('keydown', vnode.state.onKey);
    },

    view(vnode) {
        return (
            <div class={`comp positionaldialog ${vnode.attrs.isOpen ? 'open' : 'closed'} ${vnode.attrs.fillcontainer ? 'fill' : ''} ${vnode.attrs.openup ? 'up' : ''}`}
                onclick={(e) => { if (e.target === e.currentTarget) vnode.attrs.onClose?.(); }}>
                <div class='content'>
                    {vnode.children}
                </div>
            </div>
        )
    },

}
