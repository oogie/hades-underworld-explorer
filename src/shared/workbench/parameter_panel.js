// Het parameterpaneel: rendert een declaratieve definitie (params/) als velden, in drie secties: de
// basisvelden (altijd open), "Manual coordinate input" (de velden van type coordinates, die ook met de kaart
// te zetten zijn) en "Advanced parameters"; de laatste twee staan ingeklapt. Model- en productopties komen
// uit de catalogus. De create-knop (CreateActions) staat breed onderin het paneel; op een smal scherm zet
// workbench.js hem los onder het werkblad.

import { m } from '../stdimports.js';

import { isBound, isVisible, isOtherChosen, isPresetChoice, optionsOf } from '../params/common.js';
import { comp as InputSelect } from '../components/input_select.js';
import { comp as InputChoice } from '../components/input_choice.js';
import { comp as FieldInput } from '../components/field_input.js';
import { comp as HelpTip } from '../components/help_tip.js';
import { ICONS } from '../components/icons.js';
import { comp as BoundFields } from './bound_fields.js';
import { comp as ModelChoice } from './model_choice.js';

import './parameter_panel.css';


export const comp = {

    oninit(vnode) {
        //kindgroepen (velden met parent): een groep die er bij de eerste render al stond vliegt niet in; een
        //groep die later verschijnt wel, en houdt zijn enter-klasse zolang hij in beeld blijft (anders breekt
        //de volgende redraw de animatie af). Verdwijnt hij, dan vliegt hij bij terugkomst opnieuw in
        vnode.state.groups = null;   //key → enter, zoals bij de vorige render
        vnode.state.open = { coordinates: false, advanced: false };   //de inklapbare secties
    },

    //vnode.attrs: {
    //    defs: [...]                 parameterdefinities, zie params/common.js
    //    values: {key: value}
    //    errors: {key: message}      (optional)
    //    options: {models: [], products: [], error}   opties voor velden met een source; error: lijst niet geladen
    //    onchange: function(key, value)
    //    geometry, onGeometry: function(geometry)   voor velden van type 'coordinates'
    //    depth, onDepth: function(values)           voor velden van type 'depth' ([km] of [min, max])
    //    lead: vnode                 (optional) bovenin, onder de kop en boven de velden (smal: de dieptebalk)
    //    onImport: function(file)    (optional) knop onderaan in de advanced-groep die een instellingenbestand laat kiezen
    //    onCreate, message, …        (optional) de create-knop onderin, zie CreateActions; zonder onCreate en message geen knop
    //}
    view(vnode) {
        const { defs, values, errors = {}, options = {}, onchange } = vnode.attrs;
        const visible = defs.filter((def) => isVisible(def, values));
        const basic = visible.filter((def) => !def.advanced && def.type !== 'coordinates');
        const coordinates = visible.filter((def) => def.type === 'coordinates');
        const advanced = visible.filter((def) => def.advanced && def.type !== 'coordinates');
        const field = (def) => isBound(def)
            ? boundField(def, vnode.attrs)
            : plainField(def, values, errors, options, onchange);
        //velden met een parent komen als groep onder dat veld; een groep die nu pas verschijnt vliegt in
        const rendered = new Map();
        const group = (parent, children) => {
            const before = vnode.state.groups;
            const enter = before !== null && (before.has(parent.key) ? before.get(parent.key) : true);
            rendered.set(parent.key, enter);
            return (
                <div class={`children ${enter ? 'enter' : ''}`} key={`${parent.key}-children`} style={`--n: ${children.length}`}
                    onbeforeremove={leaveGroup}>
                    {children.map((def, index) => <div class='child' key={def.key} style={`--i: ${index}`}>{field(def)}</div>)}
                </div>
            )
        };
        const fields = (list) => nest(list).flatMap(({ def, children }) => (children.length ? [field(def), group(def, children)] : [field(def)]));
        //een inklapbare sectie: de knop met chevron, en de velden zolang hij openstaat
        const open = vnode.state.open;
        const section = (name, label, list, extra = null) => (
            <div class={`group ${name}`}>
                <button class='btn_narrow group_toggle' aria-expanded={open[name] ? 'true' : 'false'}
                    onclick={() => { open[name] = !open[name]; }}>
                    <span class='chevron'><i class='fa-solid fa-chevron-right'></i></span>
                    &nbsp;{label}
                </button>
                <If condition={open[name]}>
                    {fields(list)}
                    {extra}
                </If>
            </div>
        );
        const basicFields = fields(basic);
        vnode.state.groups = rendered;

        return (
            <div class='comp parameter_panel'>
                <h4>Parameters</h4>

                <If condition={vnode.attrs.lead}>
                    <div class='lead'>{vnode.attrs.lead}</div>
                </If>
                <div class='group basic'>{basicFields}</div>

                <If condition={coordinates.length > 0}>
                    {section('coordinates', 'Manual coordinate input', coordinates)}
                </If>

                <If condition={advanced.length > 0}>
                    {section('advanced', 'Advanced parameters', advanced, importField(vnode))}
                </If>

                {/* blijft onderin zichtbaar terwijl het paneel scrolt; aan het eind staat hij gewoon onder de velden */}
                <If condition={vnode.attrs.onCreate || vnode.attrs.message}>
                    <CreateActions {...vnode.attrs} />
                </If>
            </div>
        )
    },

}

//onderaan de advanced-sectie: een instellingenbestand kiezen; slepen op de pagina kan ook (drop_zone.js)
function importField(vnode) {
    if (!vnode.attrs.onImport) return null;
    return (
        <div class='import'>
            <input type='file' accept='.json,application/json' tabindex='-1' aria-hidden='true'
                onchange={(e) => { const file = e.target.files[0]; e.target.value = ''; if (file) vnode.attrs.onImport(file); }} />
            <button class='btn_narrow' title='Load a settings file (JSON, downloaded from a layer or slice) and create it right away'
                onclick={(e) => e.currentTarget.parentNode.querySelector('input[type=file]').click()}>
                <i class='fa-light fa-file-import'></i>&nbsp; load settings file…
            </button>
            <p class='hint'>or drop the file anywhere on this page</p>
        </div>
    )
}

//de melding en de create-knop; in het paneel (breed) of los onder het werkblad (smal, workbench.js)
export const CreateActions = {

    //vnode.attrs: {
    //    onCreate: function()        (optional)
    //    createLabel: string         (optional) tekst op de create-knop, standaard 'create image'
    //    createDisabled: bool        (optional) de knop staat uit (het model moet eerst opgehaald worden)
    //    createTitle: string         (optional) uitleg bij een uitgeschakelde knop
    //    busy: bool                  (optional) er loopt een creatie
    //    message: string             (optional) foutmelding boven de create-knop
    //    messageKey: any             (optional) verandert hij, dan wordt de melding opnieuw gemaakt (en animeert hij weer)
    //}
    view(vnode) {
        const { onCreate, createLabel, createDisabled, createTitle, busy, message, messageKey } = vnode.attrs;
        return (
            <div class='create_actions'>
                {/* eigen wrapper: de melding heeft een key (messageKey) en mag dus geen ongekeyde broers of gaten naast zich hebben */}
                <div class='message_slot'>
                    <If condition={message}>
                        <div class='message txt_error' key={`message-${messageKey ?? ''}`}>{message}</div>
                    </If>
                </div>
                <If condition={onCreate}>
                    <button class={`btn_primary create ${createDisabled || busy ? 'disabled' : ''}`}
                        disabled={busy || Boolean(createDisabled)}
                        title={createDisabled && !busy ? createTitle || '' : ''}
                        onclick={onCreate}>
                        <If condition={busy}>
                            <span><i class='fa-solid fa-spinner fa-spin'></i>&nbsp;&nbsp;creating…</span>
                        </If>
                        <If condition={!busy}>
                            <span>{createLabel || 'create image'}</span>
                        </If>
                    </button>
                </If>
            </div>
        )
    },

}

//de groep verdwijnt: de velden vliegen gestaffeld naar rechts uit en daarna krimpt de lijn; de DOM blijft zolang
//staan. De tijden horen bij de animaties in parameter_panel.css (children_out, children_line)
const LEAVE_FIELD_MS = 200;
const LEAVE_STAGGER_MS = 60;
const LEAVE_LINE_MS = 200;

function leaveGroup(vnode) {
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    vnode.dom.classList.add('leave');
    const count = vnode.children.length;
    return new Promise((resolve) => setTimeout(resolve, LEAVE_STAGGER_MS * count + Math.max(LEAVE_FIELD_MS, LEAVE_LINE_MS)));
}

//→ [{def, children}]: een veld met parent hangt onder zijn ouder (of staat los als die ouder er niet is)
function nest(list) {
    const nodes = [];
    for (const def of list) {
        const owner = def.parent && nodes.find((node) => node.def.key === def.parent);
        if (owner) owner.children.push(def);
        else nodes.push({ def, children: [] });
    }
    return nodes;
}

//het label met, als het veld uitleg heeft (def.help), een vraagteken erachter
function fieldLabel(def) {
    return (
        <div class='label_row'>
            <label>{def.label}</label>
            <If condition={def.help}><HelpTip text={def.help} /></If>
        </div>
    )
}

function boundField(def, attrs) {
    const [bound, onchange] = def.type === 'depth' ? [attrs.depth, attrs.onDepth] : [attrs.geometry, attrs.onGeometry];

    return (
        <div class='field' key={def.key}>
            {fieldLabel(def)}
            <BoundFields def={def} values={attrs.values} bound={bound} onchange={onchange} />
        </div>
    )
}

function plainField(def, values, errors, options, onchange) {
    //een select met een andere optielijst (catalogus geladen) wordt opnieuw aangemaakt via de key
    const listLength = def.source ? (options[def.source] || []).length : 0;
    //een rij toont de eerste fout van zijn velden, met de naam van dat veld; het veld zelf krijgt de rode rand
    const faulty = def.type === 'row' ? def.fields.find((field) => errors[field.key]) : null;
    const error = faulty ? `${faulty.label}: ${errors[faulty.key]}` : errors[def.key] || (def.other && errors[def.other.key]) || '';

    return (
        <div class={`field ${error && !faulty ? 'invalid' : ''}`} key={`${def.key}-${listLength}`}>
            {fieldLabel(def)}
            {control(def, values[def.key], values, options, onchange, errors)}
            <If condition={error}><div class='error txt_error'>{error}</div></If>
        </div>
    )
}

//het veld met de slotknop ernaast (def.lockKey): dicht houdt de waarde, open laat hem het aantal frames volgen;
//openen zet bij een preset-choice ook "other" dicht, de automatische waarde is een preset
function lockable(def, values, onchange, field) {
    const locked = Boolean(values[def.lockKey]);
    const toggle = () => {
        onchange(def.lockKey, !locked);
        if (locked && def.otherKey) onchange(def.otherKey, false);
    };
    return (
        <div class='lockable'>
            {field}
            <button class={`btn_narrow btn_icon lock ${locked ? 'on' : ''}`} aria-pressed={locked ? 'true' : 'false'}
                title={locked ? 'Locked: keeps this value when the number of frames changes' : 'Unlocked: follows the number of frames'}
                onclick={toggle}>
                <If condition={locked}><span><i class='fa-solid fa-lock'></i></span></If>
                <If condition={!locked}><span><i class='fa-solid fa-lock-open'></i></span></If>
            </button>
        </div>
    )
}

//Een choice met def.more: {label, options}. De gewone opties staan als knopjes naast elkaar, met als
//laatste het knopje def.more.label; staat dat aan, dan verschijnen eronder de opties van def.more. De
//waarde is altijd een van de opties zelf (gewoon of uit more), het knopje heeft geen eigen waarde: het
//kiest de optie uit more die het laatst gekozen was (deze sessie), anders de eerste.
const MORE = '__more__';
const lastMore = new Map();   //def.key → de laatst gekozen optie uit more

function moreChoice(def, value, values, onchange) {
    const toOption = (o) => ({ value: String(o.value), label: o.label, icon: o.icon ? ICONS[o.icon] : null, title: o.title });
    const base = optionsOf(def, values);
    const more = def.more.options;
    const current = value === null || value === undefined ? '' : String(value);
    const inMore = more.some((o) => String(o.value) === current);
    if (inMore) lastMore.set(def.key, current);
    const pick = (list, v) => { const option = list.find((o) => String(o.value) === v); if (option) onchange(def.key, option.value); };

    return (
        <InputChoice
            options={[...base.map(toOption), { value: MORE, label: def.more.label, title: def.more.title }]}
            value={inMore ? MORE : current}
            onchange={(v) => (v === MORE ? pick(more, lastMore.get(def.key) ?? String(more[0].value)) : pick(base, v))}>
            {inMore ? <InputChoice options={more.map(toOption)} value={current} onchange={(v) => pick(more, v)} /> : null}
        </InputChoice>
    )
}

//één veld naar zijn definitie; ook los te gebruiken (het downloadmenu rendert zo dezelfde velden)
export function control(def, value, values, options, onchange, errors = {}) {
    //getalvelden met eigen key naast elkaar, elk met zijn naam erboven
    if (def.type === 'row') {
        return (
            <div class='row' style={`--n: ${def.fields.length}`}>
                {def.fields.map((field) => (
                    <label class={`part ${errors[field.key] ? 'invalid' : ''}`} key={field.key}>
                        <span>{field.label}</span>
                        <FieldInput type='number' value={values[field.key]} min={field.min} max={field.max} step={field.step ?? 'any'}
                            onchange={(raw) => onchange(field.key, raw === '' ? null : Number(raw))} />
                    </label>
                ))}
            </div>
        )
    }

    //de gedownloade modellen als knopjes, met "download other…" (model_choice.js)
    if (def.type === 'model') {
        return <ModelChoice models={options[def.source] || []} value={value} error={options.error} onchange={(v) => onchange(def.key, v)} />;
    }

    if (def.type === 'select') {
        const list = def.source ? (options[def.source] || []) : def.options;
        const disabled = def.source && list.length === 0;
        //InputSelect geeft strings terug; via de optielijst krijgen we het oorspronkelijke type terug
        const byString = new Map(list.map((o) => [String(o.value), o.value]));

        return (
            <InputSelect
                options={list.map((o) => ({ value: String(o.value), label: o.label, group: o.group }))}
                value={value === null || value === undefined ? '' : String(value)}
                placeholder={disabled ? (options.error ? 'unavailable' : 'loading…') : (value === null ? 'choose…' : undefined)}
                disabled={disabled}
                onchange={(v) => onchange(def.key, byString.has(v) ? byString.get(v) : v)} />
        )
    }

    //een choice waarvan een deel van de opties achter een extra knopje zit (def.more)
    if (def.type === 'choice' && def.more) return moreChoice(def, value, values, onchange);

    if (def.type === 'choice') {
        //met een source komt de lijst van de catalogus (zonder "other"); zolang hij leeg is staan de knopjes uit
        const list = def.source ? (options[def.source] || []) : optionsOf(def, values);
        const byString = new Map(list.map((o) => [String(o.value), o.value]));
        const last = list[list.length - 1];
        const otherValue = def.other && last ? String(last.value) : null;
        const otherChosen = Boolean(def.other) && isOtherChosen(def, values);
        //preset-choice: "other" zet alleen de vlag (de waarde blijft), een preset zet de vlag uit en de waarde
        const set = (v) => {
            //kiezen zet het slot dicht (eerst, anders overschrijft de automatische waarde de keuze nog)
            if (def.lockKey) onchange(def.lockKey, true);
            if (isPresetChoice(def)) {
                onchange(def.otherKey, v === otherValue);
                if (v === otherValue) return;
            }
            //"other": eerst wat de definitie daar wil neerzetten (de grenzen van de vorige keuze), dan de keuze zelf
            if (v === otherValue && def.onOther) {
                for (const [key, patchValue] of Object.entries(def.onOther(values, options))) onchange(key, patchValue);
            }
            onchange(def.key, byString.has(v) ? byString.get(v) : v);
        };
        //typen in het "other"-veld zet het slot ook dicht
        const setOther = (key, v) => { if (def.lockKey) onchange(def.lockKey, true); onchange(key, v); };
        //het "other"-veld is een gewone definitie en rendert via control(); zijn fout staat onder het hele veld
        const choice = (
            <InputChoice
                options={list.map((o) => ({ value: String(o.value), label: o.label, icon: o.icon ? ICONS[o.icon] : null, title: o.title }))}
                value={otherChosen ? otherValue : (value === null || value === undefined ? '' : String(value))}
                disabled={Boolean(def.source) && list.length === 0}
                onchange={set}>
                {otherChosen ? control(def.other, values[def.other.key], values, options, setOther) : null}
            </InputChoice>
        );
        return def.lockKey ? lockable(def, values, onchange, choice) : choice;
    }

    if (def.type === 'number') {
        const set = (raw) => {
            //zelf typen zet het slot dicht (eerst, anders overschrijft de automatische waarde het getal nog)
            if (def.lockKey) onchange(def.lockKey, true);
            onchange(def.key, raw === '' ? null : Number(raw));
        };
        const input = <FieldInput type='number' value={value} min={def.min} max={def.max} step={def.step ?? 'any'} onchange={set} />;
        return def.lockKey ? lockable(def, values, onchange, input) : input;
    }

    //één rij: min en max naast elkaar, de eenheid erachter
    if (def.type === 'range') {
        const unit = typeof def.unit === 'function' ? def.unit(values) : def.unit || '';
        const step = typeof def.step === 'function' ? def.step(values) : def.step ?? 'any';
        const set = (part, raw) => onchange(def.key, { ...(value || {}), [part]: raw === '' ? null : Number(raw) });
        return (
            <div class='range'>
                {def.fields.map((field) => (
                    <label class='part' key={field.key}>
                        <span>{field.label}</span>
                        <FieldInput type='number' value={value?.[field.key]} step={step} onchange={(raw) => set(field.key, raw)} />
                    </label>
                ))}
                <If condition={unit}><span class='unit'>{unit}</span></If>
            </div>
        )
    }

    if (def.type === 'boolean') {
        return (
            <label class='checkbox'>
                <input type='checkbox' checked={Boolean(value)} onchange={(e) => onchange(def.key, e.target.checked)} />
                <span>{value ? 'yes' : 'no'}</span>
            </label>
        )
    }

    return <FieldInput type='text' value={value} onchange={(raw) => onchange(def.key, raw)} />;
}
