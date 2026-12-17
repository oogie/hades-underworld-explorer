// Balk onderaan zodra deze tab een oudere versie van de app draait dan een andere tab (de database is
// geüpgraded, zie store/db.js): opslaan en lezen werken dan niet meer tot de pagina herladen is.

import { m } from '../stdimports.js';
import { isOutdated, onOutdated } from '../store/db.js';

import './reload_notice.css';


onOutdated(() => m.redraw());

export const comp = {

    view() {
        if (!isOutdated()) return null;

        return (
            <div class='comp reload_notice' role='alert'>
                <span>HADES was updated in another tab. Reload this page to keep working.</span>
                <button class='btn_narrow btn_primary' onclick={() => window.location.reload()}>reload</button>
            </div>
        )
    },

}
