// Groep getalvelden in het paneel die aan iets buiten de params hangt: de geometrie van het
// kaartgereedschap of de dieptes van de dieptebalk. De definitie (params/) zegt welke velden er
// zijn en hoe ze op die waarde afbeelden; daaronder eventueel afgeleide regels.
// Een definitie kan daarbij een tekstvak hebben (def.text: de punten van een pad, één per regel), dat ook
// uit een bestand te vullen is. De tekst wordt pas overgenomen als hij helemaal klopt; anders staat de
// melding eronder en blijft de getypte tekst staan.

import { m } from '../stdimports.js';

import { comp as FieldInput } from '../components/field_input.js';


export const comp = {

    oninit(vnode) {
        vnode.state.draft = null;   //getypte tekst die nog niet (of niet goed) is overgenomen; null: het vak toont de waarde
        vnode.state.error = '';
    },

    //vnode.attrs: {
    //    def: { fields(values): [{key, label, step, min, max, decimals}], read(bound, values): {key: number},
    //           write(fields, bound, values): bound, derived(bound, values): [{label, text}],
    //           text: { label, showIf(values), read(bound, values): string,                     (optional)
    //                   write(text, bound, values, {header}): {value: bound} | {error: string},
    //                   fileLabel, fileTitle, maxFileBytes } }
    //    values: paneelwaarden (voor fields/derived)
    //    bound: de gebonden waarde (geometrie of dieptes)
    //    onchange: function(bound)
    //}
    view(vnode) {
        const { def, values, bound, onchange } = vnode.attrs;
        const fields = def.fields(values);
        const current = def.read(bound, values);
        const derived = def.derived ? def.derived(bound, values) : [];

        const set = (key, raw) => {
            const value = raw === '' ? undefined : Number(raw);
            if (value !== undefined && !Number.isFinite(value)) return;
            onchange(def.write({ [key]: value }, bound, values));
        };

        const text = def.text && def.text.showIf(values) ? def.text : null;
        const state = vnode.state;
        //verandert de waarde buiten het vak om (slepen op de kaart, een andere modus), dan vervalt een
        //getypte tekst die nog niet klopte: het vak toont weer wat er is
        const shown = text ? text.read(bound, values) : null;
        if (shown !== state.shown) {
            state.shown = shown;
            state.draft = null;
            state.error = '';
        }
        //de tekst overnemen; header: de tekst komt uit een bestand, dat een kopregel kan hebben
        const commit = (raw, options) => {
            const result = text.write(raw, bound, values, options);
            if (result.error) {
                state.draft = raw;
                state.error = result.error;
                return;
            }
            state.draft = null;
            state.error = '';
            onchange(result.value);
        };
        const loadFile = (file) => {
            if (file.size > text.maxFileBytes) {
                state.error = `This file is too large: at most ${Math.round(text.maxFileBytes / 1000)} kB`;
                return;
            }
            file.text().then((content) => commit(content, { header: true }), () => { state.error = 'Could not read this file'; }).then(() => m.redraw());
        };

        return (
            <div class='comp bound_fields'>
                <div class='grid'>
                    {fields.map((field) => (
                        <label class='coord' key={field.key}>
                            <span>{field.label}</span>
                            <FieldInput type='number' value={round(current[field.key], field.decimals ?? 2)}
                                step={field.step ?? 'any'} min={field.min} max={field.max}
                                onchange={(raw) => set(field.key, raw)} />
                        </label>
                    ))}
                </div>
                {/* één element binnen de If: met meer kinderen geeft de If ze keys, en dan mag er geen gat (de melding) tussen staan */}
                <If condition={text}>
                  <div class='text_block'>
                    <label class='coord text'>
                        <span>{text.label}</span>
                        <textarea rows='6' spellcheck={false} autocomplete='off' class={state.error ? 'invalid' : ''}
                            value={state.draft ?? shown}
                            oninput={(e) => { state.draft = e.target.value; }}
                            onchange={(e) => commit(e.target.value)}></textarea>
                    </label>
                    <If condition={state.error}><div class='error txt_error'>{state.error}</div></If>
                    <div class='text_file'>
                        <input type='file' accept='.txt,.dat,.csv,text/plain' tabindex='-1' aria-hidden='true'
                            onchange={(e) => { const file = e.target.files[0]; e.target.value = ''; if (file) loadFile(file); }} />
                        <button class='btn_narrow' title={text.fileTitle}
                            onclick={(e) => e.currentTarget.parentNode.querySelector('input[type=file]').click()}>
                            <i class='fa-light fa-file-import'></i>&nbsp; {text.fileLabel}
                        </button>
                    </div>
                  </div>
                </If>
                <If condition={derived.length > 0}>
                    <div class='derived txt_default_lesser'>
                        {derived.map((line) => <div key={line.label}><span>{line.label}</span> {line.text}</div>)}
                    </div>
                </If>
            </div>
        )
    },

}

function round(value, decimals) {
    return Number.isFinite(value) ? Number(value.toFixed(decimals)) : '';
}

