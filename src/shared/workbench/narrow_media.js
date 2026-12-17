// De stapelgrens van het werkblad (workbench.css): daaronder staan kaart, dieptebalk en paneel
// onder elkaar. Componenten die zich daarnaar richten volgen hem via matchMedia.

import { m } from '../stdimports.js';


export const NARROW = '(max-width: 1000px)';

//zet vnode.state.narrow en houdt hem bij; aanroepen in oninit, unwatchNarrow in onremove
export function watchNarrow(vnode) {
    vnode.state.media = globalThis.matchMedia?.(NARROW) || null;
    vnode.state.narrow = Boolean(vnode.state.media?.matches);
    vnode.state.onMedia = (e) => { vnode.state.narrow = e.matches; m.redraw(); };
    vnode.state.media?.addEventListener?.('change', vnode.state.onMedia);
}

export function unwatchNarrow(vnode) {
    vnode.state.media?.removeEventListener?.('change', vnode.state.onMedia);
}
