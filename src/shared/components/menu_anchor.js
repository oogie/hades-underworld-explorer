// Een knop met een menu dat eronder openvalt (of erboven, als de PositionalDialog `openup` heeft):
// het anker is position: relative, zodat de dialog erin zich rechts aan de knop uitlijnt en geen
// voorouder hem afkapt. Het menu zelf (DownloadMenu, een nav in een PositionalDialog) geeft de
// aanroeper als kind; die houdt ook bij of het open is. Valt het open menu over een rand van het
// venster (smal scherm, knop links op een kaart, laag scherm), dan schuift fit() het net binnen de rand.

import { m } from '../stdimports.js';

import './menu_anchor.css';


const EDGE_PX = 8;

export const comp = {

    oncreate(vnode) {
        fit(vnode);
    },

    onupdate(vnode) {
        fit(vnode);
    },

    //vnode.attrs: {
    //    isOpen: bool
    //    onToggle: function()
    //    label: vnode           inhoud van de knop
    //    class: string          (optional) klassen van de knop
    //    title: string          (optional)
    //}
    //vnode.children: het menu
    view(vnode) {
        const { isOpen, onToggle, label, title } = vnode.attrs;

        return (
            <div class='comp menu_anchor'>
                <button class={vnode.attrs.class || ''} title={title} aria-haspopup='true' aria-expanded={isOpen ? 'true' : 'false'}
                    onclick={onToggle}>
                    {label}
                </button>
                {vnode.children}
            </div>
        )
    },

}

//eenmaal per redraw, niet per frame. De verschuiving staat als inline transform op de inhoud en in
//data-shift ("dx,dy"), zodat een volgende meting de natuurlijke plaats terugrekent zonder eerst te resetten
//(dat zou de transition van positional_dialog.css elke redraw laten schokken). Verticaal mag het menu
//over de knop heen schuiven: die zit toch onder de sluier
function fit(vnode) {
    const content = vnode.dom.querySelector('.comp.positionaldialog.open > .content');
    for (const other of vnode.dom.querySelectorAll('.comp.positionaldialog > .content')) {
        if (other !== content) { other.style.transform = ''; delete other.dataset.shift; }
    }
    if (!content) return;

    const [shiftedX, shiftedY] = (content.dataset.shift || '0,0').split(',').map(Number);
    const rect = content.getBoundingClientRect();
    if (!rect.width) return;
    const dx = inside(rect.left - shiftedX, rect.right - shiftedX, window.innerWidth);
    const dy = inside(rect.top - shiftedY, rect.bottom - shiftedY, window.innerHeight);
    if (dx === shiftedX && dy === shiftedY) return;

    content.style.transform = dx || dy ? `translate(${dx}px, ${dy}px)` : '';
    if (dx || dy) content.dataset.shift = `${dx},${dy}`;
    else delete content.dataset.shift;
}

//hoeveel een bereik [from, to] op moet schuiven om binnen 0..size te vallen, met EDGE_PX marge; het begin wint
function inside(from, to, size) {
    return Math.round(from < EDGE_PX ? EDGE_PX - from : to > size - EDGE_PX ? size - EDGE_PX - to : 0);
}
