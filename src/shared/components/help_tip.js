// Een vraagteken achter een veldlabel: aanwijzen of aanklikken toont een kadertje met uitleg. Het kader
// staat absoluut onder de regel waar het icoon in staat (die regel krijgt position: relative).

import { m } from '../stdimports.js';

import './help_tip.css';


export const comp = {

    //vnode.attrs: {
    //    text: string   de uitleg; **tekst** wordt vet, regeleinden blijven staan (css)
    //}
    oninit(vnode) {
        vnode.state.open = false;
        //een tik buiten het icoon sluit het kader (op een touchscreen komt er geen blur)
        vnode.state.outside = (e) => {
            if (vnode.dom && !vnode.dom.contains(e.target)) { setOpen(vnode, false); m.redraw(); }
        };
    },

    onremove(vnode) {
        setOpen(vnode, false);
    },

    view(vnode) {
        const { open } = vnode.state;

        return (
            <span class={`help_tip ${open ? 'open' : ''}`}>
                <button type='button' class='help_icon' aria-label='Explanation' aria-expanded={open ? 'true' : 'false'}
                    onclick={() => setOpen(vnode, !open)}
                    onblur={() => setOpen(vnode, false)}
                    onkeydown={(e) => { if (e.key === 'Escape') setOpen(vnode, false); }}>
                    <i class='fa-solid fa-circle-question'></i>
                </button>
                <span class='help_box' role='tooltip'>{formatHelp(vnode.attrs.text)}</span>
            </span>
        )
    },

}

function setOpen(vnode, open) {
    if (vnode.state.open === open) return;
    vnode.state.open = open;
    if (open) document.addEventListener('pointerdown', vnode.state.outside);
    else document.removeEventListener('pointerdown', vnode.state.outside);
}

//de stukken tussen dubbele sterretjes vet, de rest als tekst
function formatHelp(text) {
    return String(text ?? '').split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <b>{part}</b> : part));
}
