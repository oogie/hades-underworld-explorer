import '../shared/helpers/polyfills.js';   //eerst, vóór alles wat .at() of structuredClone gebruikt
import { m, config } from '../shared/stdimports.js';
import { patchEventDict } from '../shared/helpers/mithril_event_dict.js';

//fontawesome: eigen bundel, zie LICENSES.md en webpack/cfgpart.csp.js
import "../shared/libs/fontawesome/generated/core.js" //Pro of Free, zie scripts/build-fontawesome-subset.js
import "../shared/libs/fontawesome/generated/solid.subset.js" //gegenereerd door npm run fontawesome:subset
import "../shared/libs/fontawesome/generated/light.subset.js" //gegenereerd door npm run fontawesome:subset

//styling
import '../shared/styling/hades.css';
import './index.css';

//pages
import { page as Header } from "./pages/header/_header.js";
import { page as Footer } from "./pages/footer/_footer.js";
import { page as Home } from "./pages/home/_home.js";
import { page as Layers } from "./pages/layers/_layers.js";
import { page as Slices } from "./pages/slices/_slices.js";
import { page as Models } from "./pages/models/_models.js";
import { page as About } from "./pages/about/_about.js";
import { comp as ConfirmDialog } from "../shared/components/confirm_dialog.js";
import { comp as ReloadNotice } from "../shared/components/reload_notice.js";
import { comp as CreationNotice } from "../shared/components/creation_notice.js";

import { initErrorReporting } from '../shared/monitoring/errors.js';
import { initAnalytics } from '../shared/monitoring/analytics.js';
import { onOptOutChange } from '../shared/monitoring/optout.js';
import { onChanged } from '../shared/store/changed.js';


initApp();


function initApp() {
    //foutrapportage eerst, zodat ook fouten bij het opbouwen van de UI gemeld worden; het script
    //van Plausible staat als scripttag in index.html, de init hier
    initErrorReporting(config);
    initAnalytics(config);
    //het vinkje op About (ook in een andere tab): foutrapportage en statistiek gaan meteen uit of weer aan
    onOptOutChange(() => { initErrorReporting(); initAnalytics(); m.redraw(); });
    //de state-modules zonder Mithril (catalogus, modelopslag) melden hun wijzigingen hier
    onChanged(() => m.redraw());
    //vóór het monteren: extensies die listener.toString() aanroepen breken anders de eerste render
    patchEventDict();
    mountUI();
}

function mountUI() {
    //Padroutering in plaats van de hash-variant: elke route heeft ook een echte index.html in dist
    //(zie webpack/cfgpart.common.js), zodat een directe link werkt. Mithril neemt het daarna over.
    m.route.prefix = "";

    const base = config.basePath;

    //De webserver stuurt het basispad zonder slash door naar de variant met slash, dus beide
    //moeten bestaan; Mithril ziet ze als losse routes. De lijst moet gelijk lopen met ROUTES in webpack/cfgpart.common.js.
    const routes = {};
    const at = (path, component) => {
        const resolver = { onmatch: () => { window.scrollTo(0, 0); return component; } };
        routes[base + path] = resolver;
        if (path !== "/") routes[base + path + "/"] = resolver;
    };

    at("/", Home);
    at("/layers", Layers);
    at("/slices", Slices);
    at("/models", Models);
    at("/about", About);

    m.route(document.getElementById("app"), base + "/", routes);

    //Apart gemonteerd buiten #app: header en voettekst horen bij elke route.
    m.mount(document.getElementById("pageheader"), Header);
    m.mount(document.getElementById("pagefooter"), Footer);
    m.mount(document.getElementById("pagedialogs"), { view: () => [<ConfirmDialog />, <ReloadNotice />, <CreationNotice />] });
}
