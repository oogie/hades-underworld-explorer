// Het downloadmenu bij een creatie: formaat, beeldsnelheid, welke frames (alle of een reeks
// van..tot), resolutie (dezelfde velden als Video speed en Image quality in het parameterpaneel), downloaden;
// JSON geeft de instellingen in plaats van een plaatje, CSV de waarden erachter (opnieuw gerekend). Naast de kop staat waarmee de creatie al gerenderd
// is: die keuze downloadt zonder rekenen (downloads.js isReady). Valt open als PositionalDialog onder (of met openup boven) de knop in de MenuAnchor
// van de aanroeper (components/menu_anchor.js); de dialog sluit bij een klik ernaast, Escape of een geslaagde download.

import { m } from '../stdimports.js';

import { comp as PositionalDialog } from '../components/positional_dialog.js';
import { comp as InputChoice } from '../components/input_choice.js';
import { comp as FieldInput } from '../components/field_input.js';

import { FORMATS, downloadCreation, chosenPositions } from './downloads.js';
import { exportCreationData } from './data_export_flow.js';
import { control } from './parameter_panel.js';
import { qualityDef, fpsDef, validate } from '../params/common.js';
import { sharedConverter } from '../jobs/converter_instance.js';
import { friendlyError } from '../helpers/friendly_error.js';

import './download_menu.css';


export const comp = {

    //vnode.attrs: {
    //    creation: creatie uit de store (status done)
    //    frame: index van het getoonde frame (optional, standaard 0): daar begint de reeks, tot het laatste frame
    //    openup: bool              (optional) boven de knop openen in plaats van eronder
    //    onClose: function()
    //}
    oninit(vnode) {
        const { frames = [], video, spec } = vnode.attrs.creation;
        const frame = Math.min(vnode.attrs.frame || 0, Math.max(frames.length - 1, 0));
        //start op de dpi en fps waarmee de creatie gemaakt is; `values` is het stukje parameters dat de velden Image
        //quality en Video speed lezen en schrijven (de waarde en de vlag dat "other" openstaat); from/to zijn 1-based,
        //zoals de teller onder de preview
        const quality = Number(spec?.params?.quality) || 300;
        const fps = video?.fps || Number(spec?.params?.fps) || fpsDef.default;
        const isPreset = (def, v) => def.options.some((o) => o.value === v);
        Object.assign(vnode.state, {
            format: video ? 'mp4' : 'png', scope: 'all', from: frame + 1, to: Math.max(frames.length, 1),
            values: { quality, qualityOther: !isPreset(qualityDef, quality), fps, fpsOther: !isPreset(fpsDef, fps) },
            busy: '', error: '',
        });
    },

    view(vnode) {
        const { creation } = vnode.attrs;
        const s = vnode.state;
        const frames = creation.frames?.length || 0;
        const format = FORMATS.find((f) => f.value === s.format);
        //alleen de zichtbare velden tellen mee
        const errors = validate([...(format?.raster ? [qualityDef] : []), ...(s.format === 'mp4' ? [fpsDef] : [])], s.values);
        const set = (key, v) => { s.values[key] = v; };
        const multi = frames > 1 && s.format !== 'mp4' && !format?.settings;
        const ranged = multi && s.scope === 'range';
        //hoeveel plaatjes het worden: meer dan één gaat als zip
        const count = multi ? chosenPositions(frames, { scope: s.scope, range: [s.from - 1, s.to - 1] }).length : 1;
        const empty = ranged && !count;
        const blocked = Boolean(s.busy) || empty || Object.keys(errors).length > 0;
        //dezelfde keuzeknopjes als het parameterpaneel; InputChoice werkt met strings, dus getallen gaan heen en terug
        const toggle = (list, current, set, label = (v) => v) => (
            <InputChoice
                options={list.map((o) => ({ value: String(o.value ?? o), label: label(o), disabled: o.disabled }))}
                value={String(current)}
                onchange={(v) => set(typeof current === 'number' ? Number(v) : v)} />
        );

        return (
            <PositionalDialog fillcontainer={true} openup={vnode.attrs.openup} isOpen={true} onClose={() => vnode.attrs.onClose?.()}>
            <div class='comp download_menu'>
                <If condition={frames > 0}>
                    <div class='group'>
                        <h5>Download<span class='rendered'> · previously rendered as {renderedAs(creation)}</span></h5>
                        <div class='row'><span>format</span>{toggle(FORMATS.map((f) => ({ ...f, disabled: (f.series && frames < 2) || (f.data && !creation.jobs?.length) })), s.format,
                            (v) => { s.format = v; }, (f) => f.label)}</div>
                        <If condition={s.format === 'mp4'}>
                            <div class={`row ${errors.fps ? 'invalid' : ''}`}><span>speed</span>
                                {control(fpsDef, s.values.fps, s.values, {}, set, errors)}
                                <If condition={errors.fps}><div class='hint txt_error'>{errors.fps}</div></If>
                            </div>
                        </If>
                        <If condition={multi}>
                            <div class='row'><span>{format?.data ? 'frames' : 'images'}</span>
                                {/* "select range" is de laatste optie: InputChoice toont het kind eronder zolang die gekozen is */}
                                <InputChoice options={[{ value: 'all', label: `all ${frames} ${format?.data ? 'frames' : 'images'}` }, { value: 'range', label: 'select range' }]}
                                    value={s.scope} onchange={(v) => { s.scope = v; }}>
                                    {ranged ? rangeFields(s, frames) : null}
                                </InputChoice>
                            </div>
                        </If>
                        <If condition={format?.raster}>
                            <div class={`row ${errors.quality ? 'invalid' : ''}`}><span>{s.format === 'mp4' ? 'video quality' : 'image quality'}</span>
                                {control(qualityDef, s.values.quality, s.values, {}, set, errors)}
                                <If condition={errors.quality}><div class='hint txt_error'>{errors.quality}</div></If>
                            </div>
                        </If>
                        <If condition={format?.settings}>
                            <div class='hint'>the settings of this creation, to make it again</div>
                        </If>
                        <If condition={format?.data}>
                            <div class='hint'>the values behind the plot with their coordinates, computed again from the model; not an image</div>
                        </If>
                        <If condition={empty}><div class='hint txt_error'>"from" must not be after "to"</div></If>
                        <button class={`btn_primary action ${blocked ? 'disabled' : ''}`} disabled={blocked} onclick={() => download(vnode)}>
                            <If condition={s.busy}><span><i class='fa-solid fa-spinner fa-spin'></i>&nbsp; {s.busy}</span></If>
                            {/* meer dan één bestand gaat als zip (downloads.js deliver): dat staat op de knop */}
                            <If condition={!s.busy}><span><i class='fa-solid fa-download'></i>&nbsp; download{count > 1 ? ` (zip with ${count} files)` : ''}</span></If>
                        </button>
                        <If condition={s.error}><div class='txt_error error'>{s.error}</div></If>
                    </div>
                </If>
            </div>
            </PositionalDialog>
        )
    },

}

//"MP4, 5 fps, 150 dpi" of "PNG, 150 dpi": wat er bij het maken al gerenderd is (de film, of de previews)
function renderedAs(creation) {
    const dpi = creation.video?.dpi ?? creation.spec?.params?.quality;
    const quality = dpi ? `, ${dpi} dpi` : '';
    return creation.video ? `MP4, ${creation.video.fps} fps${quality}` : `PNG${quality}`;
}

//van..tot (1-based, beide inclusief) onder "select range"; buiten 1..frames wordt afgeknipt
function rangeFields(s, frames) {
    const clamp = (raw, fallback) => { const n = Math.round(Number(raw)); return Number.isFinite(n) && raw !== '' ? Math.min(Math.max(n, 1), frames) : fallback; };
    return (
        <div class='range'>
            <label><span>from</span><FieldInput type='number' min={1} max={frames} step={1} value={s.from} onchange={(raw) => { s.from = clamp(raw, s.from); }} /></label>
            <label><span>to</span><FieldInput type='number' min={1} max={frames} step={1} value={s.to} onchange={(raw) => { s.to = clamp(raw, s.to); }} /></label>
        </div>
    )
}

async function download(vnode) {
    const s = vnode.state;
    const { creation, frame = 0 } = vnode.attrs;
    s.error = '';
    s.busy = 'starting…';

    try {
        await downloadCreation(creation, { format: s.format, scope: s.scope, frame, range: [s.from - 1, s.to - 1], dpi: s.values.quality, fps: s.values.fps }, {
            converter: sharedConverter(),
            exportData: exportCreationData,
            onProgress: (text) => { s.busy = text; m.redraw(); },
        });
        //klaar (meteen, of na de voortgang): het menu dicht; bij een fout blijft het open met de melding
        s.busy = '';
        vnode.attrs.onClose?.();
    }
    catch (error) {
        const friendly = friendlyError(error, 'The download did not work.');
        s.error = friendly.details && friendly.details !== friendly.text ? `${friendly.text} (${friendly.details})` : friendly.text;
        s.busy = '';
    }
    m.redraw();
}
