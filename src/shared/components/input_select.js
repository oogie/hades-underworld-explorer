import { m } from '../../shared/stdimports.js';

import './input.css';


export const comp = {

    oninit: function oninit(vnode) {
        vnode.state.value = vnode.attrs.value;
    },

    //een nieuwe waarde van buiten (history-klik) wint van wat hier gekozen was
    onbeforeupdate: function onbeforeupdate(vnode, old) {
        if (vnode.attrs.value !== old.attrs.value) vnode.state.value = vnode.attrs.value;
    },

    //vnode.attrs: {
    //    title: string (optional)
    //    placeholder: string (optional)
    //    options: [{value: string, label: string, disabled: bool, group: string}] (optional)
    //             met group komen de opties in optgroups, in de volgorde waarin de groepen voorkomen
    //    value: string
    //    disabled: bool (optional)
    //    autowidth: bool (optional)
    //    tabindex: number (optional, default 1)
    //    onchange: function(val) (optional)
    //    onblur: function(val) (optional)
    //}
    view: function view(vnode) {
        if (vnode.attrs.options === undefined) vnode.attrs.options = [];

        return (
            <div class={`comp input input_select ${vnode.attrs.disabled ? "disabled" : ""} ${vnode.attrs.autowidth ? "autowidth" : ""}`}>
                {vnode.attrs.title ? (<div class='title'>{vnode.attrs.title}</div>) : ""}
                <select
                    disabled={vnode.attrs.disabled === true}
                    onchange={(e) => {onChange(vnode, e.target.value);}}
                    onkeyup={(e) => {if (e.which == 13) {e.target.blur()}; e.redraw = false;}}
                    tabindex={vnode.attrs.tabindex || "1"}

                    value={vnode.state.value}
                    >
                    {!vnode.attrs.placeholder ? "" : (
                        <option value="" disabled>{vnode.attrs.placeholder}</option>
                    )}
                    {grouped(vnode.attrs.options).map((group) => group.label === undefined
                        ? group.options.map(optionVnode)
                        : <optgroup label={group.label}>{group.options.map(optionVnode)}</optgroup>)}
                </select>
            </div>
        )
    }
}

function optionVnode(option) {
    return <option value={option.value} disabled={option.disabled === true}>{option.label}</option>;
}

//→ [{label, options}], één groep zonder label als geen optie een group heeft
function grouped(options) {
    const groups = [];
    for (const option of options) {
        let group = groups.find((g) => g.label === option.group);
        if (!group) groups.push(group = { label: option.group, options: [] });
        group.options.push(option);
    }
    return groups;
}

function onChange(vnode, val) {
    vnode.state.value = val;

    if (vnode.attrs.onchange) {
        vnode.attrs.onchange(val);
    }

    if (vnode.attrs.onblur) {
        vnode.attrs.onblur(val);
    }
}
