// Kaal invoerveld (number of text) dat de getypte tekst zelf bewaart tot de gebruiker hem bevestigt
// (blur of Enter). Een kale <input value=...> springt bij elke m.redraw terug naar de spec-waarde,
// want Mithril zet `value` altijd opnieuw; tijdens een creatie komt zo'n redraw elke 200 ms.

import { m } from '../../shared/stdimports.js';


export const comp = {

    //vnode.attrs: {
    //    type: 'number' | 'text'
    //    value: de bevestigde waarde (number, string, null of undefined)
    //    onchange: function(raw: string)   bij blur of Enter, de tekst zoals de browser hem geeft
    //    ...overige attrs (min, max, step, placeholder) gaan door naar de <input>
    //}
    oninit(vnode) {
        vnode.state.text = null;   //null: geen bewerking bezig, het veld toont attrs.value
    },

    //een nieuwe waarde van buiten (history-klik, automatische beeldsnelheid) wint van wat hier getypt was
    onbeforeupdate(vnode, old) {
        if (vnode.attrs.value !== old.attrs.value) vnode.state.text = null;
    },

    view(vnode) {
        const { value, onchange, ...rest } = vnode.attrs;
        const shown = vnode.state.text ?? (value === null || value === undefined ? '' : value);

        return (
            <input {...rest} value={shown}
                oninput={(e) => { vnode.state.text = e.target.value; e.redraw = false; }}
                onchange={(e) => { vnode.state.text = null; onchange?.(e.target.value); }} />
        )
    },

}
