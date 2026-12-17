// Eén state-object per werkblad: `spec` (alles wat nodig is om een creatie te herhalen) en `ui`
// (tijdelijke toestand). Wijzigingen gaan via update(patch), dat valideert, in sessionStorage
// bewaart en m.redraw() doet, zodat kaart en velden altijd dezelfde spec lezen.

import { m } from '../stdimports.js';

import { defaultsOf, validate, followFps, labelOf } from '../params/common.js';
import { session } from '../store/settings.js';
import { catalog } from '../tomo_backend/catalog_state.js';
import { getCreation, blobIdsOf } from '../store/creations.js';
import { onSync, concerns, TOPICS, isHeld, creationLock } from '../store/sync.js';
import { forgetBlobUrls } from './blob_urls.js';
import { DEPTH_RANGE } from '../depth_range.js';


//de states per soort, zodat andere pagina's (Models: "use in Layers") erbij kunnen
const states = new Map();

export function getWorkbenchState(kind) {
    return states.get(kind) || null;
}

//een andere tab heeft creaties veranderd (of deze tab is weer zichtbaar): de history laadt opnieuw en het
//getoonde resultaat volgt de opslag; een gewist resultaat verdwijnt uit de viewer
onSync((message) => {
    if (concerns(message, TOPICS.settings)) m.redraw();
    if (!concerns(message, TOPICS.creations)) return;
    for (const state of states.values()) state.syncResult();
});

//een model is uit deze browser verwijderd (Models, About): een werkblad dat het gekozen had gaat terug
//naar de default, of, als die zelf weg is, naar het eerste model dat er nog wel staat (availableFor(kind):
//de id's die er voor dat werkblad staan). Het product volgt mee (catalog.selectModel)
export function forgetModels(isRemoved, availableFor = () => []) {
    for (const state of states.values()) {
        const current = state.spec.params.model;
        if (!isRemoved(current)) continue;
        const preferred = defaultsOf(state.defs).model;
        const available = availableFor(state.kind);
        const model = available.includes(preferred) ? preferred : available[0] ?? preferred;
        state.ensureParams((params) => catalog.selectModel(params, model, state.kind));
    }
}

//frameCount(params): hoeveel frames een creatie oplevert; stuurt de beeldsnelheid van een film zolang
//de gebruiker die niet zelf vastgezet heeft
export function createWorkbenchState({ kind, defs, initialSpec, frameCount = null }) {
    const key = `workbench.${kind}`;

    const defaults = () => ({
        params: defaultsOf(defs),
        //een slice gaat standaard door de hele mantel
        depth: kind === 'layer' ? { values: [300] } : { values: [DEPTH_RANGE.min, DEPTH_RANGE.max] },
        geometry: null,
        mapView: { center: [20, 10], zoom: 2 },
        ...initialSpec,
    });

    const state = {
        kind,
        defs,
        spec: withDefaults(defaults(), session.get(key, {})),
        //tijdelijk: fouten per veld, lopende creatie (busy, abort, progress, en `running`: de creatie zelf, die
        //ook doorloopt als de viewer ondertussen een andere toont), getoond resultaat (met de
        //sleutel van zijn instellingen, zie setResult) en frame, en welke weergave het podium vult: de kaart
        //('position') of het resultaat ('result'); de andere staat als vierkant in een hoek. introDone: de
        //openingsvraag (model downloaden?) is beantwoord, zie workbench.js. drawnKey: de vorm en kaartstand
        //zoals "new …" ze net gezet heeft (markDrawn), zolang ze niet veranderd zijn. removing: id van de creatie
        //die vanuit de viewer verwijderd wordt (spinner op de knop). fieldNotice: hoe vaak create geklikt is terwijl
        //velden fout staan (0: niet); boven de knop staat dan welke (fieldMessage), tot ze goed zijn
        ui: { errors: {}, busy: false, createError: '', abort: null, progress: null, running: null, result: null, resultKey: null, elsewhere: false, frame: 0, historyVersion: 0, tab: 'position', introDone: false, drawnKey: null, removing: null, fieldNotice: 0 },

        update(patch, { redraw = true } = {}) {
            Object.assign(this.spec, patch);
            this.spec.params = normalizeParams(defs, this.spec.params);
            if (frameCount) this.spec.params = followFps(this.spec.params, frameCount(this.spec.params));
            this.ui.errors = validate(defs, this.spec.params, this.context());
            if (Object.keys(this.ui.errors).length === 0) this.ui.fieldNotice = 0;
            session.set(key, this.spec);
            //de eerste verandering aan vorm of kaartstand zet "new …" weer aan, ook als de kaart stil bijwerkt
            if (this.ui.drawnKey && !this.isDrawn()) {
                this.ui.drawnKey = null;
                redraw = true;
            }
            if (redraw) m.redraw();
        },

        //"new …" heeft de vorm net gezet: de knop uit tot de vorm of de kaartstand verandert
        markDrawn() {
            this.ui.drawnKey = drawnKey(this.spec);
        },

        isDrawn() {
            return Boolean(this.ui.drawnKey) && this.ui.drawnKey === drawnKey(this.spec);
        },

        setParam(paramKey, value) {
            this.update({ params: { ...this.spec.params, [paramKey]: value } });
        },

        //nieuwe opties (catalogus geladen) kunnen een gekozen waarde ongeldig maken
        ensureParams(fix) {
            const params = { ...this.spec.params };
            fix(params);
            if (JSON.stringify(params) !== JSON.stringify(this.spec.params)) this.update({ params });
        },

        //de spec van een creatie zoals hij na restore in het werkblad staat: parameters die de creatie nog
        //niet kende krijgen hun default, de beeldsnelheid volgt het aantal frames als hij niet vastgezet is
        specOf(creation) {
            const spec = withDefaults(defaults(), structuredClone(creation.spec));
            spec.params = normalizeParams(defs, spec.params);
            if (frameCount) spec.params = followFps(spec.params, frameCount(spec.params));
            return spec;
        },

        //alle instellingen terugzetten naar die van een creatie
        restore(creation) {
            this.update(this.specOf(creation));
        },

        //een creatie openen: instellingen terug én het resultaat in de viewer, bij het eerste frame
        show(creation) {
            this.restore(creation);
            this.setResult(creation);
            this.ui.frame = 0;
            this.ui.tab = 'result';
            this.ui.createError = '';
        },

        //het getoonde resultaat; onthoudt bij welke instellingen het hoort (matchesResult). Een 'running'
        //resultaat dat niet van deze tab is: kijken of een andere tab hem aan het maken heeft (elsewhere)
        setResult(creation) {
            if (creation && this.ui.result?.id !== creation.id) this.ui.resultKey = specKey(this.specOf(creation));
            this.ui.result = creation;
            this.ui.elsewhere = false;
            if (!creation) this.ui.resultKey = null;
            if (creation?.status === 'running' && !this.ui.busy) {
                isHeld(creationLock(creation.id)).then((held) => {
                    if (this.ui.result?.id === creation.id && !this.ui.busy) { this.ui.elsewhere = held; m.redraw(); }
                });
            }
        },

        //staan de instellingen nog zoals bij het getoonde resultaat (de kaartpositie telt niet mee)?
        matchesResult() {
            return Boolean(this.ui.result) && specKey(this.spec) === this.ui.resultKey;
        },

        //het id van de creatie die "restart" zou vervangen: het getoonde resultaat als dat niet afkwam en de
        //instellingen niet veranderd zijn; anders null. Loopt hij in een andere tab, dan blijft hij staan
        restartId() {
            return this.matchesResult() && this.ui.result.status !== 'done' && !this.ui.elsewhere ? this.ui.result.id : null;
        },

        //na een wijziging elders: history opnieuw, en het getoonde resultaat (niet de eigen lopende creatie)
        //bijwerken uit de opslag of, als hij weg is, uit de viewer halen
        async syncResult() {
            this.ui.historyVersion += 1;
            const shown = this.ui.result;
            if (shown && !this.ui.busy) {
                const stored = await getCreation(shown.id);
                if (this.ui.result?.id !== shown.id) return;   //ondertussen iets anders gekozen
                if (!stored) {
                    forgetBlobUrls(blobIdsOf(shown));
                    this.setResult(null);
                    this.ui.frame = 0;
                }
                else {
                    this.setResult(stored);   //status of frames kunnen veranderd zijn, en het slot van de andere tab
                }
            }
            m.redraw();
        },

        reset() {
            this.spec = defaults();
            this.update({});
        },

        //"Fix Colour scale and Profile count first": de velden die nog fout staan, in paneelvolgorde
        fieldMessage() {
            const labels = [...new Set(Object.keys(this.ui.errors).map((k) => labelOf(defs, k)))];
            if (labels.length === 0) return '';
            const list = labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0];
            return `Fix ${list} first`;
        },

        isValid() {
            return Object.keys(validate(defs, this.spec.params, this.context())).length === 0;
        },

        //wat de keuring buiten de params nodig heeft: de productlijst van het gekozen model (stembereik van een votemap)
        context() {
            return { products: catalog.products(this.spec.params.model, kind) };
        },
    };

    states.set(kind, state);
    return state;
}

//definities met normalize zetten hun waarde recht na een wijziging elders (bijv. een ander product)
function normalizeParams(defs, params) {
    return defs.reduce((values, def) => (def.normalize ? def.normalize(values) : values), params);
}

//wat "dezelfde instellingen" is: alles behalve de kaartpositie en de kaartprojectie
function specKey(spec) {
    return JSON.stringify({ ...spec, mapView: undefined, params: { ...spec.params, mapProjection: undefined, mapCentre: undefined, mapPole: undefined } });
}

//de vorm en de kaartstand; de stand afgerond, want Leaflet meldt hem na een maatwijziging soms een fractie anders
function drawnKey(spec) {
    const view = spec.mapView || {};
    const round = (value, digits) => Number(value).toFixed(digits);
    return JSON.stringify({ geometry: spec.geometry, center: (view.center || []).map((c) => round(c, 3)), zoom: round(view.zoom, 2) });
}

//een bewaarde spec (sessie of history) van vóór een nieuwe parameter mist die sleutel
function withDefaults(base, saved) {
    return { ...base, ...saved, params: { ...base.params, ...(saved.params || {}) } };
}
