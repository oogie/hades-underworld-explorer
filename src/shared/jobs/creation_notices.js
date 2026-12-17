// De meldingen "klaar" van creaties, los van de pagina: een creatie die afkomt of mislukt staat hier
// vier seconden op de lijst, met de weg terug naar zijn werkblad. components/creation_notice.js toont
// ze onderaan het scherm; creation_flow.js meldt ze aan. Een creatie die de gebruiker zelf afbreekt
// geeft geen melding.

import { m } from '../stdimports.js';


export const NOTICE_MS = 6000;

const notices = [];
let nextId = 1;

export function announceCreation(creation, { timers = globalThis } = {}) {
    if (!creation || creation.removed || !['done', 'error'].includes(creation.status)) return null;
    const notice = { id: nextId++, creation, kind: creation.kind, timer: null };
    notice.timer = timers.setTimeout(() => dismissNotice(notice.id), NOTICE_MS);
    notice.timer?.unref?.();   //onder Node (tests) houdt de timer het proces niet vast
    notices.push(notice);
    m.redraw();
    return notice;
}

export function dismissNotice(id) {
    const index = notices.findIndex((notice) => notice.id === id);
    if (index < 0) return;
    clearTimeout(notices[index].timer);
    notices.splice(index, 1);
    m.redraw();
}

export function listNotices() {
    return notices.slice();
}
