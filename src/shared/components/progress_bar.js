// Een dunne voortgangsbalk: de vulling als fractie 0–1. Maat en plaats bepaalt de aanroeper via CSS
// (.comp.progress_bar); de kleuren zijn overal dezelfde. Met `smooth` loopt de vulling met een korte
// overgang naar de nieuwe waarde; zonder zet de aanroeper hem zelf per frame (model_download.js).

import { m } from '../stdimports.js';

import './progress_bar.css';


export const comp = {

    //vnode.attrs: {
    //    fraction: number      0–1
    //    smooth: bool          (optional) overgang naar de nieuwe breedte
    //}
    view(vnode) {
        const { fraction, smooth } = vnode.attrs;
        const width = `${Math.max(0, Math.min(100, 100 * (Number(fraction) || 0))).toFixed(1)}%`;

        return (
            <span class={`comp progress_bar ${smooth ? 'smooth' : ''}`}>
                <span class='fill' style={{ width }}></span>
            </span>
        )
    },

}
