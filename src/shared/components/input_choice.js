// Keuzeknopjes naast elkaar, één geselecteerd; bij ruimtegebrek lopen ze door op de volgende regel.
// Is de laatste optie "other", dan verschijnt daaronder het invoerelement dat de aanroeper als kind meegeeft.

import { m } from '../../shared/stdimports.js';

import './input_choice.css';


export const comp = {

    //vnode.attrs: {
    //    options: [{value: string, label: string, icon: component, title: string, disabled: bool}]   icon (optional) vóór de tekst
    //    value: string
    //    onchange: function(value)
    //    disabled: bool (optional)
    //}
    //vnode.children: (optional) het invoerelement onder de knopjes zolang de laatste optie gekozen is
    oninit(vnode) {
        vnode.state.otherWas = null;      //stond "other" open bij de vorige render? null: nog niet gerenderd
        vnode.state.otherEnter = false;   //het veld is na een klik verschenen en schuift van boven in
    },

    view(vnode) {
        const { options = [], value, onchange, disabled } = vnode.attrs;
        const last = options[options.length - 1];
        //een kind dat null is (het paneel geeft er altijd één mee) telt niet
        const children = (vnode.children || []).filter((child) => child !== null && child !== undefined && child !== false);
        const otherOpen = Boolean(last) && value === last.value && children.length > 0;
        //staat het veld er bij de eerste render al, dan schuift het niet in; de klasse blijft zolang het openstaat
        if (!otherOpen) vnode.state.otherEnter = false;
        else if (vnode.state.otherWas === false) vnode.state.otherEnter = true;
        vnode.state.otherWas = otherOpen;

        return (
            <div class={`comp input input_choice ${disabled ? 'disabled' : ''}`}>
                <div class='buttons' role='group'>
                    {options.map((option) => (
                        <button type='button' key={option.value} class={`choice ${option.value === value ? 'on' : ''}`}
                            aria-pressed={option.value === value ? 'true' : 'false'}
                            title={option.title || ''} disabled={disabled || option.disabled === true}
                            onclick={() => { if (option.value !== value) onchange?.(option.value); }}>
                            {option.icon ? m(option.icon) : null}{option.label}
                        </button>
                    ))}
                </div>
                <If condition={otherOpen}>
                    <div class={`other ${vnode.state.otherEnter ? 'enter' : ''}`} onbeforeremove={leaveOther}>{children}</div>
                </If>
            </div>
        )
    },

}

//het veld schuift naar boven weg; de DOM blijft zolang staan (duur als other_out in input_choice.css)
const LEAVE_MS = 200;

function leaveOther(vnode) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    vnode.dom.classList.add('leave');
    return new Promise((resolve) => setTimeout(resolve, LEAVE_MS));
}
