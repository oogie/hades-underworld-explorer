// De importdialoog van de Models-pagina: een modaal venster (sluier, focus-trap, Escape sluit) met het
// bestand, het modeltype, de naam en onder "advanced" een apart layerbestand. De validatie start zodra
// er een bestand is (d3int_validator.js, eigen worker) en toont voortgang, fout of samenvatting;
// votemaps vragen bevestiging van het gevonden bereik. De toestand staat op moduleniveau, zoals
// confirm_dialog.js: de pagina opent hem met openImportDialog(file) en geeft gesleepte bestanden door
// met dropImportFile(file). Het rekenwerk staat in import_summary.js.

import { m, helpers } from '../../../shared/stdimports.js';

import { importedModels } from '../../../shared/data/imported_models_state.js';
import { labelFromFilename, normalizeLabel, MAX_LABEL } from '../../../shared/data/imported_models.js';
import { validateD3intFile } from '../../../shared/tomo_backend/d3int_validator.js';
import { friendlyError } from '../../../shared/helpers/friendly_error.js';
import { comp as InputChoice } from '../../../shared/components/input_choice.js';
import { comp as InputText } from '../../../shared/components/input_text.js';
import { comp as ProgressBar } from '../../../shared/components/progress_bar.js';
import { summaryOf, voteSummary, looksLikeVotes, explainError, VOTE_WARNING, TYPE_LABELS } from './import_summary.js';
import SPEC_PDF from '../../../shared/assets/docs/model_import_spec.pdf';

import './import_dialog.css';


const TYPE_OPTIONS = ['P', 'S', 'votemap'].map((value) => ({ value, label: TYPE_LABELS[value] }));

//de validatie van één bestand: status idle | checking | valid | invalid
const idleCheck = () => ({ status: 'idle', fraction: 0, descriptor: null, error: null, job: null });

const state = {
    open: false,
    opener: null,
    files: { slice: null, layer: null },
    checks: { slice: idleCheck(), layer: idleCheck() },
    classification: '',
    label: '',
    labelEdited: false,
    advancedOpen: false,
    separateLayer: false,
    voteConfirmed: false,
    saving: false,
    saveError: '',
};

export function openImportDialog(file = null) {
    if (state.open) { if (file) setFile('slice', file); return; }
    state.open = true;
    state.opener = document.activeElement;
    if (file) setFile('slice', file);
    m.redraw();
}

//een bestand dat op de pagina is losgelaten: opent de dialoog, of vervangt het modelbestand als hij al openstaat
export function dropImportFile(file) {
    openImportDialog(file);
}

function close() {
    if (!state.open) return;
    const { opener } = state;
    cancelCheck('slice');
    cancelCheck('layer');
    Object.assign(state, {
        open: false, opener: null, files: { slice: null, layer: null }, checks: { slice: idleCheck(), layer: idleCheck() },
        classification: '', label: '', labelEdited: false, advancedOpen: false, separateLayer: false,
        voteConfirmed: false, saving: false, saveError: '',
    });
    if (opener?.isConnected) opener.focus();
}

function cancelCheck(role) {
    state.checks[role].job?.cancel();
    state.checks[role] = idleCheck();
}

//nieuw bestand: de vorige controle afbreken en opnieuw beginnen; de naam volgt het modelbestand zolang hij niet getypt is
function setFile(role, file) {
    cancelCheck(role);
    state.files[role] = file;
    state.voteConfirmed = false;
    state.saveError = '';
    if (role === 'slice' && !state.labelEdited) state.label = labelFromFilename(file.name);
    if (!file) return;

    const check = state.checks[role];
    check.status = 'checking';
    check.job = validateD3intFile(file, {
        onProgress: ({ processedBytes, totalBytes }) => {
            check.fraction = totalBytes ? processedBytes / totalBytes : 0;
            m.redraw();
        },
    });
    check.job.promise
        .then((descriptor) => { check.status = 'valid'; check.fraction = 1; check.descriptor = descriptor; })
        .catch((error) => { if (error.code !== 'cancelled') { check.status = 'invalid'; check.error = error; } })
        .finally(() => { check.job = null; m.redraw(); });
}

//de rollen die meedoen: alleen slice, of slice en layer bij een apart layerbestand
const roles = () => (state.separateLayer ? ['slice', 'layer'] : ['slice']);

//votemap: het bereik per bestand, of de fout die import tegenhoudt
function voteInfo() {
    if (state.classification !== 'votemap') return null;
    const checked = roles().map((role) => state.checks[role]).filter((check) => check.status === 'valid');
    if (!checked.length) return null;
    const results = checked.map((check) => voteSummary(check.descriptor));
    const failed = results.find((result) => result.error);
    if (failed) return failed;
    //twee bestanden met een verschillend bereik: beide noemen
    const texts = [...new Set(results.map((result) => result.text))];
    return { text: texts.join(' ') };
}

function labelValid() {
    return normalizeLabel(state.label).length > 0 && state.label.length <= MAX_LABEL;
}

function canImport() {
    if (state.saving || !state.classification || !labelValid()) return false;
    if (roles().some((role) => state.checks[role].status !== 'valid')) return false;
    const vote = voteInfo();
    if (state.classification === 'votemap' && (!vote || vote.error || !state.voteConfirmed)) return false;
    return true;
}

async function save() {
    if (!canImport()) return;
    state.saving = true;
    state.saveError = '';
    try {
        await importedModels.add({
            label: state.label,
            classification: state.classification,
            separateLayer: state.separateLayer,
            files: { slice: state.files.slice, layer: state.separateLayer ? state.files.layer : null },
            descriptors: { slice: state.checks.slice.descriptor, layer: state.separateLayer ? state.checks.layer.descriptor : null },
            voteRangeConfirmed: state.voteConfirmed,
        });
        close();
    }
    catch (error) {
        const friendly = friendlyError(error, '');
        state.saveError = friendly.text || friendly.details || String(error);
    }
    finally {
        state.saving = false;
        m.redraw();
    }
}

//Tab blijft binnen het venster; verborgen file-inputs en uitgeschakelde knoppen doen niet mee
function trapTab(e) {
    if (e.key !== 'Tab') return;
    const focusable = [...e.currentTarget.querySelectorAll('button, input')]
        .filter((el) => !el.disabled && el.tabIndex >= 0 && el.type !== 'file');
    if (!focusable.length) return;
    const index = focusable.indexOf(document.activeElement);
    if (e.shiftKey && index <= 0) { e.preventDefault(); focusable.at(-1).focus(); }
    else if (!e.shiftKey && index === focusable.length - 1) { e.preventDefault(); focusable[0].focus(); }
}


export const comp = {

    oncreate(vnode) {
        vnode.state.onKey = (e) => { if (e.key === 'Escape' && state.open && !state.saving) { close(); m.redraw(); } };
        document.addEventListener('keydown', vnode.state.onKey);
    },

    onremove(vnode) {
        document.removeEventListener('keydown', vnode.state.onKey);
        close();
    },

    view() {
        if (!state.open) return null;
        const vote = voteInfo();
        const slice = state.checks.slice;
        const showVoteHint = ['P', 'S'].includes(state.classification) && slice.status === 'valid' && looksLikeVotes(slice.descriptor);

        return (
            <div class='comp import_dialog'>
                <div class='veil' onclick={(e) => { if (e.target === e.currentTarget && !state.saving) close(); }}>
                    <div class='box' role='dialog' aria-modal='true' aria-labelledby='import_dialog_title' onkeydown={trapTab}
                        oncreate={(v) => requestAnimationFrame(() => v.dom.querySelector('button')?.focus())}>
                        <h4 id='import_dialog_title'>Import a model</h4>
                        <p class='txt_default_lesser'>
                            The file stays in this browser and is never uploaded to a server. It must be a D3INT file, ascii or
                            binary: see the <a href={SPEC_PDF} target='_blank' rel='noopener'>specification (PDF)</a>.
                        </p>

                        <div class='fields'>
                            {fileField('slice', 'Model file', 'Drop a D3INT model file here to import it, or choose one.')}

                            <div class='field'>
                                <div class='field_title'>Model type</div>
                                <InputChoice options={TYPE_OPTIONS} value={state.classification}
                                    onchange={(value) => { state.classification = value; state.voteConfirmed = false; state.saveError = ''; }} />
                                <If condition={showVoteHint}><p class='hint txt_warning'>{VOTE_WARNING}</p></If>
                            </div>

                            <div class='field'>
                                <div class='field_title'>Name</div>
                                <InputText value={state.label} placeholder='Name of the model'
                                    isvalid={(value) => normalizeLabel(value).length > 0 && value.length <= MAX_LABEL}
                                    onchange={(value) => { state.label = value; state.labelEdited = true; }} />
                                <If condition={state.label.length > MAX_LABEL}>
                                    <p class='hint txt_error'>At most {MAX_LABEL} characters.</p>
                                </If>
                            </div>

                            <div class='advanced'>
                                <button type='button' class='btn_narrow group_toggle' aria-expanded={state.advancedOpen ? 'true' : 'false'}
                                    aria-controls='import_dialog_advanced' onclick={() => { state.advancedOpen = !state.advancedOpen; }}>
                                    <span class='chevron'><i class='fa-solid fa-chevron-right'></i></span>
                                    &nbsp;Advanced
                                </button>
                                <If condition={state.advancedOpen}>
                                    <div id='import_dialog_advanced' class='advanced_fields'>
                                        <label class='checkbox'>
                                            <input type='checkbox' checked={state.separateLayer}
                                                onchange={(e) => { state.separateLayer = e.target.checked; state.voteConfirmed = false; state.saveError = ''; }} />
                                            <span>separate file for layers (for example a coarser grid, same model type)</span>
                                        </label>
                                        <If condition={state.separateLayer}>
                                            {fileField('layer', 'Layer file', 'A second D3INT file, used for layers instead of the model file.')}
                                        </If>
                                    </div>
                                </If>
                            </div>

                            <If condition={vote}>
                                <div class='field vote'>
                                    <If condition={vote?.error}><p class='txt_error'>{vote?.error}</p></If>
                                    <If condition={!vote?.error}>
                                        <label class='checkbox'>
                                            <input type='checkbox' checked={state.voteConfirmed}
                                                onchange={(e) => { state.voteConfirmed = e.target.checked; }} />
                                            <span>{vote?.text}</span>
                                        </label>
                                    </If>
                                </div>
                            </If>

                            <If condition={slice.status === 'valid'}>
                                <dl class='summary' aria-label='Summary of the model file'>
                                    {summaryOf(slice.descriptor).flatMap((row) => [<dt key={`${row.label}-t`}>{row.label}</dt>, <dd key={`${row.label}-d`}>{row.value}</dd>])}
                                </dl>
                            </If>

                            <If condition={state.saveError}>
                                <p class='txt_error'>The model could not be stored: {state.saveError}</p>
                            </If>
                        </div>

                        <div class='buttons'>
                            <button type='button' class='btn_narrow cancel' disabled={state.saving} onclick={close}>cancel</button>
                            <button type='button' class='btn_narrow btn_primary' disabled={!canImport()} onclick={save}>
                                <If condition={state.saving}><span class='spin'><i class='fa-solid fa-spinner fa-spin'></i></span></If>
                                <If condition={!state.saving}><span><i class='fa-light fa-file-import'></i></span></If>
                                &nbsp;import
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        )
    },

}

//bestandskeuze met de voortgang, de fout of een vinkje; de echte <input type=file> blijft verborgen
function fileField(role, title, hint) {
    const file = state.files[role];
    const check = state.checks[role];
    const explained = check.status === 'invalid' ? explainError(check.error) : null;

    return (
        <div class={`field file ${check.status}`}>
            <div class='field_title'>{title}</div>
            <div class='file_row'>
                <button type='button' class='btn_narrow' onclick={(e) => e.currentTarget.parentNode.querySelector('input[type=file]').click()}>
                    <i class='fa-light fa-folder-open'></i>&nbsp; Choose file…
                </button>
                <input type='file' tabindex='-1' aria-hidden='true'
                    onchange={(e) => { const picked = e.target.files[0]; e.target.value = ''; if (picked) setFile(role, picked); }} />
                <If condition={file}>
                    <span class='file_name' title={file?.name}>{file?.name}</span>
                    <span class='file_size txt_default_lesser'>{helpers.general.displayFileSize(file?.size || 0)}</span>
                </If>
            </div>
            <If condition={!file}><p class='hint txt_default_lesser'>{hint}</p></If>
            <If condition={check.status === 'checking'}>
                <div class='checking'>
                    <ProgressBar smooth fraction={check.fraction} />
                    <span class='txt_default_lesser'>Checking the file…</span>
                </div>
            </If>
            <If condition={check.status === 'valid'}>
                <p class='hint ok'><span><i class='fa-solid fa-circle-check'></i></span> The file is a valid D3INT model.</p>
            </If>
            <If condition={explained}>
                <div class='error'>
                    <p class='txt_error'>{explained?.plain}</p>
                    <If condition={explained?.technical}><p class='technical'>{explained?.technical}</p></If>
                    <p class='hint'>
                        See the <a href={SPEC_PDF} target='_blank' rel='noopener'>specification (PDF)</a>, chapter "Validation and error messages".
                    </p>
                </div>
            </If>
        </div>
    )
}
