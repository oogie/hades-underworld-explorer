// Eigen bevestigingsvenster in plaats van window.confirm: één keer gemonteerd (index.js), aangeroepen
// als belofte. Escape en de sluier annuleren; de focus staat eerst op Cancel en gaat bij sluiten
// terug naar het element dat het venster opende.
//
//   if (!await confirmDialog({ title: 'Delete history', message: '…', okLabel: 'delete', danger: true })) return;
//
// Met dontAskKey een vinkje "Don't ask me again for one hour": na OK met vinkje zegt deze vraag een uur lang
// meteen ja, in alle tabs van deze browser (localStorage). alertDialog: alleen een melding met één knop.

import { m } from '../stdimports.js';
import { settings } from '../store/settings.js';

import './confirm_dialog.css';


export const DONT_ASK_MS = 60 * 60 * 1000;

const state = { open: false, options: null, resolve: null, opener: null, dontAsk: false };

export function confirmDialog({ title = '', message, okLabel = 'OK', cancelLabel = 'Cancel', danger = false, dontAskKey = '' }) {
    if (dontAskKey && skipsConfirm(dontAskKey)) return Promise.resolve(true);
    if (state.open) state.resolve(false);   //een tweede vraag vervangt de eerste

    state.open = true;
    state.options = { title, message, okLabel, cancelLabel, danger, dontAskKey };
    state.dontAsk = false;
    state.opener = document.activeElement;
    m.redraw();
    requestAnimationFrame(() => document.querySelector('.comp.confirmdialog .cancel, .comp.confirmdialog .ok')?.focus());

    return new Promise((resolve) => { state.resolve = resolve; });
}

//een melding zonder keuze: één knop, en de belofte vervult als hij dicht is
export function alertDialog({ title = '', message, okLabel = 'OK' }) {
    return confirmDialog({ title, message, okLabel, cancelLabel: null });
}

//true als deze vraag nu niet gesteld wordt: de opslag bewaart tot wanneer (ms sinds epoch)
export function skipsConfirm(dontAskKey, now = Date.now()) {
    const until = settings.get(`dontAsk.${dontAskKey}`, 0);
    return typeof until === 'number' && until > now;
}

function close(answer) {
    if (!state.open) return;
    const { resolve, opener } = state;
    if (answer && state.dontAsk && state.options.dontAskKey) settings.set(`dontAsk.${state.options.dontAskKey}`, Date.now() + DONT_ASK_MS);
    state.open = false;
    state.resolve = null;
    state.opener = null;
    resolve(answer);
    m.redraw();
    if (opener?.isConnected) opener.focus();
}

//Tab blijft binnen het venster (ook voor andere vensters, zie workbench/model_choice.js)
export function trapTab(e) {
    if (e.key !== 'Tab') return;
    const buttons = [...e.currentTarget.querySelectorAll('button, input')];
    const index = buttons.indexOf(document.activeElement);
    if (e.shiftKey && index <= 0) { e.preventDefault(); buttons.at(-1).focus(); }
    else if (!e.shiftKey && index === buttons.length - 1) { e.preventDefault(); buttons[0].focus(); }
}


export const comp = {

    oncreate(vnode) {
        vnode.state.onKey = (e) => { if (e.key === 'Escape' && state.open) close(false); };
        document.addEventListener('keydown', vnode.state.onKey);
    },

    onremove(vnode) {
        document.removeEventListener('keydown', vnode.state.onKey);
    },

    view() {
        if (!state.open) return null;
        const { title, message, okLabel, cancelLabel, danger, dontAskKey } = state.options;

        return (
            <div class='comp confirmdialog' onclick={(e) => { if (e.target === e.currentTarget) close(false); }}>
                <div class='box' role='dialog' aria-modal='true' aria-labelledby={title ? 'confirmdialog-title' : null}
                    aria-describedby='confirmdialog-message' onkeydown={trapTab}>
                    <If condition={title}><h4 id='confirmdialog-title'>{title}</h4></If>
                    <p id='confirmdialog-message'>{message}</p>
                    <If condition={dontAskKey}>
                        <label class='dontask'>
                            <input type='checkbox' checked={state.dontAsk} onchange={(e) => { state.dontAsk = e.target.checked; }} />
                            <span>Don't ask me again for one hour</span>
                        </label>
                    </If>
                    <div class='buttons'>
                        <If condition={cancelLabel}>
                            <button class='btn_narrow cancel' onclick={() => close(false)}>{cancelLabel}</button>
                        </If>
                        <button class={`btn_narrow ok ${danger ? 'btn_primary' : 'btn_secondary'}`} onclick={() => close(true)}>{okLabel}</button>
                    </div>
                </div>
            </div>
        )
    },

}
