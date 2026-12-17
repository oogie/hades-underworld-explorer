// De melding onderaan het scherm als een creatie klaar is (of mislukt), op elke pagina: vier seconden
// met een leeglopende balk, dan weg; "view result" zet de creatie in zijn werkblad en gaat erheen.
// De lijst staat in jobs/creation_notices.js.

import { m, config } from '../stdimports.js';

import { listNotices, dismissNotice, NOTICE_MS } from '../jobs/creation_notices.js';
import { getWorkbenchState } from '../workbench/workbench_state.js';
import { revealWorkbench } from '../workbench/reveal.js';
import { KIND_ICONS } from './icons.js';

import './creation_notice.css';


export const comp = {

    view() {
        const notices = listNotices();
        if (!notices.length) return null;

        return (
            <div class='comp creation_notice'>
                {notices.map((notice) => {
                    const Icon = KIND_ICONS[notice.kind];
                    return (
                        <div class={`notice ${notice.creation.status}`} key={notice.id} role='status'>
                            <span class='text'><If condition={Icon}><Icon /></If>{describe(notice.creation)}</span>
                            <button class='btn_narrow btn_primary' onclick={() => view(notice)}>view result</button>
                            <button class='btn_icon close' aria-label='Dismiss' title='Dismiss' onclick={() => dismissNotice(notice.id)}>
                                <i class='fa-solid fa-xmark'></i>
                            </button>
                            <span class='timer' style={{ animationDuration: `${NOTICE_MS}ms` }}></span>
                        </div>
                    );
                })}
            </div>
        )
    },

}

//"Your slice is ready.", "Your 12 layers are ready.", "Your slice video is ready.", "Your layer could not be made."
function describe(creation) {
    const kind = creation.kind;
    if (creation.status !== 'done') return `Your ${kind} could not be made.`;
    if (creation.video) return `Your ${kind} video is ready.`;
    const n = creation.frames.length;
    return n > 1 ? `Your ${n} ${kind}s are ready.` : `Your ${kind} is ready.`;
}

//de creatie in zijn werkblad (instellingen en resultaat) en daarheen, als we er nog niet zijn
function view(notice) {
    dismissNotice(notice.id);
    getWorkbenchState(notice.kind)?.show(notice.creation);
    const target = config.basePath + (notice.kind === 'layer' ? '/layers' : '/slices');
    const current = (m.route.get() || '').replace(/\/+$/, '');
    if (current !== target) m.route.set(target);   //de route scrollt zelf naar boven (index.js)
    else revealWorkbench();
}
