// Eén voortgangsbalk voor een hele creatie, in drie vakken: generating frames, create image/video,
// save to disk. Het gewicht van een vak is zijn breedte: het rekenwerk het breedst. De teller (12/150)
// komt van de exacte per-frame-berichten van de worker. Binnen een frame volgt de balk de fasen die
// de worker meldt (engine starten, model inlezen, d3int, temperatuur, bathymetrie, P) en loopt hij
// binnen een fase op tijd door tegen de verwachte duur: uit een vorige creatie met dezelfde
// instellingen (frame_timing.js), anders de tabel hieronder; elke afgeronde fase leert de verwachting
// voor het volgende frame. Zo springt de balk op echte gebeurtenissen en staat hij nooit stil. Het
// converteren (create image) loopt per frame op tijd tegen de bewaarde duur. De snapshot geeft ook
// de verstreken tijd (elapsedMs) mee. Save to disk heeft geen teller.

export const TICK_MS = 200;
const CAP = 0.99;   //hoe ver de balk binnen een frame of conversie vooruit mag lopen

//fasen van een frame in de worker (tomo_browser_pipeline_worker.js) → korte naam; 'prepare' is wat
//eraan voorafgaat in de app: het model uit de opslag lezen en aan de worker geven (vóór elke batch)
const WORKER_PHASES = {
    'load-manifest': 'engine', 'load-modules': 'engine', 'fetch-inputs': 'model',
    'run-d3int-section': 'd3int', 'run-d3int-layer': 'd3int', 'run-temperature-converter': 'temperature',
    'run-d3int-bathymetry': 'bathymetry', 'run-p': 'plot',
};
const PHASE_ORDER = {
    layer: ['prepare', 'engine', 'model', 'd3int', 'temperature', 'plot'],
    slice: ['prepare', 'engine', 'model', 'd3int', 'temperature', 'bathymetry', 'plot'],
};
//verwachte duur in ms zolang er niets gemeten is (een laptop, UU-P07); 'convert' is per frame
export const DEFAULT_MS = {
    layer: { prepare: 400, engine: 200, model: 150, d3int: 300, temperature: 50, plot: 600, convert: 700 },
    slice: { prepare: 800, engine: 200, model: 300, d3int: 300, temperature: 50, bathymetry: 400, plot: 1600, convert: 700 },
};
const PHASE_LABELS = {
    prepare: 'loading model', engine: 'starting engine', model: 'loading model', d3int: 'interpolating',
    temperature: 'temperature', bathymetry: 'bathymetry', plot: 'plotting',
};

const WEIGHTS = {
    frames: { image: 72, video: 62 },
    create: { image: 20, video: 30 },
    save: 8,
};

const ORDER = ['frames', 'create', 'save'];

function labels({ frames, video }) {
    return {
        frames: frames > 1 ? 'generating frames' : 'generating frame',
        create: video ? 'create video' : frames > 1 ? 'create images' : 'create image',
        save: 'save to disk',
    };
}

//voortgang binnen een stap die naar verwachting `expected` ms duurt: lineair tot 0,9 op de verwachte
//tijd, daarna steeds langzamer verder zonder ooit stil te staan
export function curve(elapsed, expected) {
    const x = Math.max(0, elapsed) / Math.max(1, expected);
    return x <= 1 ? 0.9 * x : 0.9 + 0.1 * (1 - Math.exp(-(x - 1)));
}

//`skip`: fasen die de worker voor deze creatie overslaat (slices zonder kaart: geen 'bathymetry')
export function createProgress({ frames, video = false, kind = 'layer', expect = null, skip = [], onUpdate, now = () => Date.now(), timers = globalThis } = {}) {
    let active = null;                          //welk vak loopt
    let done = 0, total = 0, detail = null;     //de teller van het actieve vak
    let sub = 0;                                //voortgang binnen het actieve vak (0..1), los van de teller
    let stepStart = null;                       //begin van de lopende conversie (create)
    let ticker = null;
    let stopped = false;
    const startedAt = now();

    //de fasen binnen het lopende frame
    const phases = (PHASE_ORDER[kind] || PHASE_ORDER.layer).filter((name) => !skip.includes(name));
    const expected = { ...(DEFAULT_MS[kind] || DEFAULT_MS.layer), ...(expect || {}) };
    const learned = {};                         //eerste meting per fase (het eerste frame laadt engine en model)
    let phase = null;                           //korte naam, null = 'prepare'
    let phaseStart = null;
    let passedMs = 0;                           //verwachte ms van de afgeronde fasen van dit frame

    const kindOf = () => (video ? 'video' : 'image');
    const weight = (key) => (typeof WEIGHTS[key] === 'number' ? WEIGHTS[key] : WEIGHTS[key][kindOf()]);
    const current = () => phase || 'prepare';

    function learn(name, ms) {
        const value = Math.max(1, ms);
        if (!(name in learned)) learned[name] = value;
        expected[name] = value;
    }

    //voortgang binnen het frames-vak: afgeronde frames plus de fasen van het lopende frame
    function framesFill() {
        if (!total) return 0;
        if (done >= total) return 1;
        const frameMs = phases.reduce((sum, name) => sum + expected[name], 0);
        const elapsed = phaseStart === null ? 0 : now() - phaseStart;
        const within = Math.min(CAP, (passedMs + expected[current()] * curve(elapsed, expected[current()])) / frameMs);
        return Math.min(1, (done + within) / total);
    }

    //plaatjes: per frame op tijd tegen de verwachte conversieduur
    function createFill() {
        if (video || !total) return sub;
        if (done >= total) return 1;
        const elapsed = stepStart === null ? 0 : now() - stepStart;
        return Math.min(1, (done + Math.min(CAP, curve(elapsed, expected.convert))) / total);
    }

    function fill(key) {
        const position = ORDER.indexOf(key), currentPosition = ORDER.indexOf(active);
        if (active === null || position < currentPosition) return 1;
        if (position > currentPosition) return 0;
        if (key === 'frames') return framesFill();
        if (key === 'create') return createFill();
        return sub;
    }

    function counter(key) {
        if (key !== active || key === 'save') return null;   //save to disk gaat te snel voor een teller
        if (detail) return detail;
        if (total > 1) return `${done}/${total}`;
        return key === 'frames' && done < total ? PHASE_LABELS[current()] : null;
    }

    function snapshot() {
        const text = labels({ frames, video });
        return {
            active,
            elapsedMs: now() - startedAt,
            sections: ORDER.map((key) => ({
                key,
                label: text[key],
                weight: weight(key),
                fill: fill(key),
                active: key === active,
                counter: counter(key),
            })),
        };
    }

    function emit() {
        if (!stopped) onUpdate?.(snapshot());
    }

    function enter(key) {
        if (active === key) return;
        active = key;
        done = 0; total = 0; detail = null; sub = 0;
        stepStart = now();
        //de ticker houdt de verstreken tijd en de balk binnen een fase bij
        if (!ticker && timers?.setInterval) ticker = timers.setInterval(emit, TICK_MS);
    }

    function startFrame() {
        phase = null;
        phaseStart = now();
        passedMs = 0;
    }

    return {
        get video() { return video; },
        set video(value) { video = Boolean(value); },

        //exacte telling van de backend: `count` frames klaar van `of`
        frames(count, of) {
            if (active !== 'frames') {
                enter('frames');
                startFrame();
            }
            if (count > done) {
                //het lopende frame is af: zijn laatste fase meten en opnieuw beginnen
                if (phaseStart !== null) learn(current(), now() - phaseStart);
                startFrame();
            }
            done = count; total = of;
            emit();
        },

        //een fase van de worker binnen het lopende frame (de namen uit tomo_browser_pipeline_worker.js)
        phase(name) {
            const short = WORKER_PHASES[name];
            if (active !== 'frames' || !short || short === current()) return;
            const t = now();
            if (phaseStart !== null) learn(current(), t - phaseStart);
            passedMs = phases.slice(0, phases.indexOf(short)).reduce((sum, key) => sum + expected[key], 0);
            phase = short;
            phaseStart = t;
            emit();
        },

        //plaatjes: preview per frame; video: meetronde (klein deel, zonder teller) en dan het coderen
        create(count, of, step = null) {
            enter('create');
            if (video && step === 'measure') {
                sub = of ? 0.1 * count / of : 0;
                done = 0; total = 0;
            }
            else {
                if (!video && count > done && stepStart !== null) learn('convert', (now() - stepStart) / (count - done));
                if (count > done) stepStart = now();
                sub = of ? (video ? 0.1 + 0.9 * count / of : count / of) : 0;
                done = count; total = of;
            }
            emit();
        },

        save(count, of) {
            enter('save');
            done = count; total = of; sub = of ? count / of : 0;
            emit();
        },

        snapshot,

        //wat deze creatie gemeten heeft (ms per fase van het eerste frame, en per conversie), voor frame_timing.js
        learned() {
            return { ...learned };
        },

        stop() {
            stopped = true;
            if (ticker) timers.clearInterval(ticker);
            ticker = null;
        },
    };
}
