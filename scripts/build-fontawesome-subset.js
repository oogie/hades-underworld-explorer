/**
 * Genereert afgeslankte Font Awesome bundels.
 *
 * De bundels van Font Awesome (solid.min.js, light.min.js) bevatten alle iconen per stijl, bij Pro
 * samen bijna 5 MB. HADES gebruikt daar een fractie van. Dit script leest de volledige bundels
 * uit, houdt alleen de iconen over die in de broncode voorkomen, en schrijft die met de core naar
 * src/shared/libs/fontawesome/generated/. Die bestanden worden geimporteerd door
 * src/app_hades/index.js.
 *
 * Bron: Font Awesome Pro als de bundels in src/shared/libs/fontawesome/pro/ staan (niet in git,
 * commerciele licentie; zie LICENSES.md), anders Font Awesome Free uit node_modules. Free kent
 * geen light-stijl: fa-light krijgt dan het regular-icoon, of het solid-icoon als dat er niet is.
 * Een icoon dat alleen in Pro bestaat krijgt in Free de vervanger uit free.fallbacks.js. Met Pro
 * controleert het script of elk gebruikt icoon zo'n Free-tegenhanger heeft. HADES_FONTAWESOME=free
 * of =pro dwingt de bron af.
 *
 * De icoondata wordt niet uit de bestanden geparsed maar opgehaald via het registratiemechanisme
 * van Font Awesome zelf: de bundel wordt in een vm-sandbox uitgevoerd en schrijft zijn iconen in
 * window.___FONT_AWESOME___.styles. Daardoor blijft dit script werken als Font Awesome de opbouw
 * van zijn bundels wijzigt.
 *
 * Welke iconen erin komen:
 *  - alle fa-<naam> classes in de broncode
 *  - alle string-literals in de broncode die een iconnaam zijn. Dat is bewust ruim: iconnamen
 *    worden ook dynamisch samengesteld (<i class={`fa-solid fa-${icon}`}>) uit datavelden, en
 *    die zijn zo ook gedekt.
 *  - alles in icons.allowlist.js, voor namen die op geen van beide manieren te vinden zijn.
 *
 * Oude v4/v5-namen (fa-sync-alt, fa-info-circle, ...) worden via de aliassen in de bundel naar de
 * huidige naam vertaald, zodat die markup blijft werken.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const LIB_DIR = path.join(ROOT, 'src', 'shared', 'libs', 'fontawesome');
const OUT_DIR = path.join(LIB_DIR, 'generated');
const SCAN_DIR = path.join(ROOT, 'src');
const ALLOWLIST_FILE = path.join(LIB_DIR, 'icons.allowlist.js');
const FALLBACK_FILE = path.join(LIB_DIR, 'free.fallbacks.js');
const PRO_DIR = path.join(LIB_DIR, 'pro');
const FREE_DIR = path.join(ROOT, 'node_modules', '@fortawesome', 'fontawesome-free', 'js');

// De stijlen die de app laadt, per bron. prefixes zijn de class-prefixen waaronder de iconen
// geregistreerd worden; sources de bundels waaruit een icoon komt (de eerste die het heeft) en de
// prefix waaronder die bundel zelf registreert.
const SOLID_PREFIXES = ['fas', 'fa-solid', 'fa'];
const LIGHT_PREFIXES = ['fal', 'fa-light'];

const PRO = {
    mode: 'pro',
    label: 'Font Awesome Pro',
    core: path.join(PRO_DIR, 'fontawesome.min.js'),
    styles: [
        { name: 'solid', prefixes: SOLID_PREFIXES, sources: [{ file: path.join(PRO_DIR, 'solid.min.js'), readFrom: 'fas' }] },
        { name: 'light', prefixes: LIGHT_PREFIXES, sources: [{ file: path.join(PRO_DIR, 'light.min.js'), readFrom: 'fal' }] },
    ],
};

const FREE_SOLID = { file: path.join(FREE_DIR, 'solid.min.js'), readFrom: 'fas' };
const FREE = {
    mode: 'free',
    label: 'Font Awesome Free',
    core: path.join(FREE_DIR, 'fontawesome.min.js'),
    styles: [
        { name: 'solid', prefixes: SOLID_PREFIXES, sources: [FREE_SOLID] },
        { name: 'light', prefixes: LIGHT_PREFIXES, sources: [{ file: path.join(FREE_DIR, 'regular.min.js'), readFrom: 'far' }, FREE_SOLID] },
    ],
};

const filesOf = (source) => [source.core, ...source.styles.flatMap(style => style.sources.map(s => s.file))];
const isAvailable = (source) => filesOf(source).every(file => fs.existsSync(file));

// fa-classes die geen icoon aanduiden maar opmaak. Alleen gebruikt om de waarschuwing over
// onbekende namen bruikbaar te houden.
const UTILITY_CLASSES = new Set([
    '2x', '3x', '4x', '5x', '6x', '7x', '8x', '9x', '10x', 'xs', 'sm', 'lg', 'xl', '2xl',
    'fw', 'ul', 'li', 'li-width', 'border', 'pull-left', 'pull-right', 'pull-margin',
    'spin', 'spin-pulse', 'spin-reverse', 'pulse', 'beat', 'fade', 'beat-fade', 'bounce', 'shake',
    'flip', 'flip-horizontal', 'flip-vertical', 'flip-both', 'rotate', 'rotate-by',
    'animation-delay', 'animation-direction', 'animation-duration', 'animation-iteration-count',
    'animation-timing', 'transform', 'inverse', 'stack', 'stack-1x', 'stack-2x',
    'layers', 'layers-text', 'layers-counter', 'layers-scale',
    'mask', 'swap-opacity', 'primary', 'secondary', 'primary-color', 'secondary-color',
    'primary-opacity', 'secondary-opacity', 'title-id',
    // familie- en stijlaanduidingen
    'solid', 'regular', 'light', 'thin', 'duotone', 'brands', 'sharp', 'sharp-duotone',
    'kit', 'kit-duotone', 'classic',
]);

const SCAN_EXTENSIONS = /\.(js|html|css)$/;

function log(message) {
    console.log(`[fontawesome] ${message}`);
}

function fail(message) {
    console.error(`[fontawesome] ${message}`);
    process.exit(1);
}

/**
 * Voert een Font Awesome bundel uit in een sandbox en geeft de iconen terug die hij registreert.
 * De bundel verwacht window/document/navigator maar leest daar alleen uit, dus lege objecten
 * volstaan.
 */
const loadedPacks = new Map();

function loadPack({ file: filePath, readFrom: prefix }) {
    if (loadedPacks.has(filePath)) {
        return loadedPacks.get(filePath);
    }
    const sourceFile = path.relative(ROOT, filePath);
    if (fs.existsSync(filePath) === false) {
        fail(`Bronbestand ontbreekt: ${sourceFile}`);
    }

    const fakeWindow = {};
    const sandbox = { window: fakeWindow, document: {}, navigator: {} };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);

    try {
        vm.runInContext(fs.readFileSync(filePath, 'utf8'), sandbox, { filename: sourceFile });
    } catch (error) {
        fail(`Kon ${sourceFile} niet uitvoeren: ${error.message}`);
    }

    const registry = fakeWindow['___FONT_AWESOME___'];
    const pack = registry && registry.styles && registry.styles[prefix];

    if (pack === undefined || Object.keys(pack).length === 0) {
        fail(`${sourceFile} registreerde geen iconen onder prefix "${prefix}". Is de bundel gewijzigd?`);
    }

    loadedPacks.set(filePath, pack);
    return pack;
}

/**
 * Kiest de bron: Pro als de bundels er staan, anders Free. HADES_FONTAWESOME dwingt een van de twee af.
 */
function chooseSource() {
    const forced = process.env.HADES_FONTAWESOME;
    if (forced && forced !== 'pro' && forced !== 'free') {
        fail(`HADES_FONTAWESOME moet "pro" of "free" zijn, niet "${forced}".`);
    }
    if (forced === 'pro' && isAvailable(PRO) === false) {
        fail(`HADES_FONTAWESOME=pro, maar de Pro-bundels staan niet in ${path.relative(ROOT, PRO_DIR)}/.`);
    }
    const source = (forced !== 'free' && isAvailable(PRO)) ? PRO : FREE;
    if (isAvailable(source) === false) {
        fail('Font Awesome Free ontbreekt in node_modules: draai eerst npm i.');
    }
    return source;
}

/**
 * Leest free.fallbacks.js: { naam van een icoon dat alleen in Pro bestaat: naam van de vervanger in Free }.
 */
function readFallbacks() {
    if (fs.existsSync(FALLBACK_FILE) === false) {
        return {};
    }
    const fallbacks = require(FALLBACK_FILE);
    if (fallbacks === null || typeof fallbacks !== 'object' || Array.isArray(fallbacks)) {
        fail(`${path.relative(ROOT, FALLBACK_FILE)} moet een object { pro-naam: free-naam } exporteren.`);
    }
    return fallbacks;
}

/**
 * Bouwt een index van iconnaam -> iconnaam en alias -> iconnaam. Het derde element van een
 * icoondefinitie bevat de aliassen: unicode-codepoints (getallen) en oude namen (strings).
 */
function buildNameIndex(pack) {
    const index = new Map();

    for (const [name, definition] of Object.entries(pack)) {
        index.set(name, name);

        const aliases = Array.isArray(definition) ? definition[2] : undefined;
        if (Array.isArray(aliases) === false) {
            continue;
        }

        for (const alias of aliases) {
            if (typeof alias === 'string' && index.has(alias) === false) {
                index.set(alias, name);
            }
        }
    }

    return index;
}

/**
 * Verzamelt alle tokens uit de broncode die een iconnaam kunnen zijn: fa-<naam> classes en losse
 * string-literals. De fontawesome-map zelf wordt overgeslagen, dat is de bron en geen gebruik.
 */
function collectCandidates(dir, candidates = new Map()) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const entryPath = path.join(dir, entry.name);

        if (entry.isDirectory()) {
            if (entryPath.startsWith(LIB_DIR) === false) {
                collectCandidates(entryPath, candidates);
            }
            continue;
        }

        if (SCAN_EXTENSIONS.test(entry.name) === false || entryPath.startsWith(LIB_DIR)) {
            continue;
        }

        const contents = fs.readFileSync(entryPath, 'utf8');
        const relativePath = path.relative(ROOT, entryPath);

        addCandidates(contents.matchAll(/\bfa-([a-z0-9-]+)/g), relativePath, true, candidates);
        addCandidates(contents.matchAll(/["'`]([a-z][a-z0-9-]{2,40})["'`]/g), relativePath, false, candidates);
    }

    return candidates;
}

function addCandidates(matches, relativePath, isClassName, candidates) {
    for (const match of matches) {
        const token = match[1];
        const existing = candidates.get(token);

        if (existing === undefined) {
            candidates.set(token, { isClassName, files: new Set([relativePath]) });
        } else {
            existing.isClassName = existing.isClassName || isClassName;
            existing.files.add(relativePath);
        }
    }
}

function readAllowlist() {
    if (fs.existsSync(ALLOWLIST_FILE) === false) {
        return [];
    }

    const allowlist = require(ALLOWLIST_FILE);
    if (Array.isArray(allowlist) === false) {
        fail(`${path.relative(ROOT, ALLOWLIST_FILE)} moet een array met iconnamen exporteren.`);
    }

    return allowlist;
}

function renderSubset(label, styleName, prefixes, icons) {
    const names = Object.keys(icons).sort();
    const entries = names.map(name => `        ${JSON.stringify(name)}: ${JSON.stringify(icons[name])}`);

    return `/**
 * Gegenereerd door scripts/build-fontawesome-subset.js - niet met de hand aanpassen.
 *
 * Bevat ${names.length} iconen uit ${label}, stijl ${styleName}: de iconen die in de broncode
 * voorkomen. Voeg een nieuw icoon toe door het gewoon te gebruiken en dit script opnieuw te
 * draaien (npm run fontawesome:subset).
 */
(function () {
    var NAMESPACE = "___FONT_AWESOME___";
    var scope = typeof window !== "undefined" ? window : {};
    var registry = scope[NAMESPACE] || (scope[NAMESPACE] = {});
    registry.styles = registry.styles || {};
    registry.hooks = registry.hooks || {};
    registry.shims = registry.shims || [];

    var icons = {
${entries.join(',\n')}
    };

    //de stijlbundels worden voor de core geladen, dus addPack bestaat meestal nog niet. Font
    //Awesome leest in dat geval registry.styles rechtstreeks uit.
    ${JSON.stringify(prefixes)}.forEach(function (prefix) {
        if (typeof registry.hooks.addPack === "function") {
            registry.hooks.addPack(prefix, icons);
        } else {
            registry.styles[prefix] = Object.assign({}, registry.styles[prefix], icons);
        }
    });
})();
`;
}

function main() {
    const source = chooseSource();
    const fallbacks = readFallbacks();

    // De naamgeving is gelijk voor alle stijlen, dus de index wordt uit de eerste stijl opgebouwd.
    const nameIndex = buildNameIndex(loadPack(source.styles[0].sources[0]));

    const candidates = collectCandidates(SCAN_DIR);
    const wanted = new Set();
    const wantedAsClass = new Set();     // namen die als fa-<naam> in de code staan, voor de Free-controle
    const substitutes = new Map();       // alleen bij Free: Pro-naam -> naam van de vervanger
    const unknownClasses = [];

    for (const [token, info] of candidates) {
        const canonical = nameIndex.get(token);

        if (canonical !== undefined) {
            wanted.add(canonical);
            if (info.isClassName) wantedAsClass.add(canonical);
        } else if (source === FREE && info.isClassName && fallbacks[token] !== undefined) {
            const substitute = nameIndex.get(fallbacks[token]);
            if (substitute === undefined) {
                fail(`free.fallbacks.js: "${fallbacks[token]}" (vervanger van "${token}") bestaat niet in Font Awesome Free.`);
            }
            substitutes.set(token, substitute);
        } else if (info.isClassName && UTILITY_CLASSES.has(token) === false) {
            unknownClasses.push({ token, files: [...info.files] });
        }
    }

    for (const name of readAllowlist()) {
        const canonical = nameIndex.get(name);

        if (canonical === undefined) {
            fail(`icons.allowlist.js noemt "${name}", maar dat icoon bestaat niet in ${source.label}.`);
        }

        wanted.add(canonical);
        wantedAsClass.add(canonical);
    }

    if (wanted.size === 0) {
        fail('Geen enkel icoon gevonden in de broncode. Dat klopt vrijwel zeker niet.');
    }

    // Met Pro: elk gebruikt icoon moet ook zonder Pro iets tonen, anders mist een build met
    // Free een knop. Zonder Free in node_modules valt er niets te controleren.
    if (source === PRO && isAvailable(FREE)) {
        const freeIndex = buildNameIndex(loadPack(FREE_SOLID));
        const badFallbacks = Object.entries(fallbacks).filter(([, free]) => freeIndex.has(free) === false);
        if (badFallbacks.length > 0) {
            fail(`free.fallbacks.js noemt vervangers die niet in Font Awesome Free bestaan: ${badFallbacks.map(([pro, free]) => `${pro} -> ${free}`).join(', ')}`);
        }
        const missing = [...wantedAsClass].filter(name => freeIndex.has(name) === false && fallbacks[name] === undefined).sort();
        if (missing.length > 0) {
            fail(`Deze iconen bestaan alleen in Font Awesome Pro en hebben geen vervanger in free.fallbacks.js: ${missing.join(', ')}`);
        }
    }

    fs.rmSync(OUT_DIR, { recursive: true, force: true });
    fs.mkdirSync(OUT_DIR, { recursive: true });

    // De core hoort bij de bundels (zelfde versie), dus die komt uit dezelfde bron.
    fs.copyFileSync(source.core, path.join(OUT_DIR, 'core.js'));
    // webpack/cfgpart.licence.js leest hieruit welke licentie in de attributielijst hoort.
    fs.writeFileSync(path.join(OUT_DIR, 'source.json'), JSON.stringify({ mode: source.mode, label: source.label }) + '\n');

    log(`bron: ${source.label}`);

    for (const style of source.styles) {
        const packs = style.sources.map(loadPack);
        const pick = (name) => packs.map(pack => pack[name]).find(icon => icon !== undefined);
        const subset = {};

        for (const name of wanted) {
            const icon = pick(name);
            if (icon !== undefined) {
                subset[name] = icon;
            }
        }
        for (const [proName, freeName] of substitutes) {
            const icon = pick(freeName);
            if (icon !== undefined) {
                subset[proName] = icon;
            }
        }

        const outputFile = path.join(OUT_DIR, `${style.name}.subset.js`);
        fs.writeFileSync(outputFile, renderSubset(source.label, style.name, style.prefixes, subset));

        const originalSize = style.sources.reduce((sum, s) => sum + fs.statSync(s.file).size, 0);
        const subsetSize = fs.statSync(outputFile).size;

        log(`${style.name}: ${Object.keys(subset).length} iconen, `
            + `${Math.round(originalSize / 1024)} KB -> ${Math.round(subsetSize / 1024)} KB`);
    }

    if (substitutes.size > 0) {
        log(`vervangers uit free.fallbacks.js: ${[...substitutes].map(([pro, free]) => `${pro} -> ${free}`).join(', ')}`);
    }

    // Onbekende fa-classes zijn meestal een typefout of een icoon uit een familie die niet geladen
    // wordt. Ze blokkeren de build niet, want opmaakclasses komen hier ook langs.
    if (unknownClasses.length > 0) {
        log(`${unknownClasses.length} fa-class(es) verwijzen naar een naam die niet in de bundels zit:`);
        for (const { token, files } of unknownClasses) {
            console.log(`[fontawesome]   fa-${token}  (${files.slice(0, 3).join(', ')}${files.length > 3 ? ', ...' : ''})`);
        }
    }
}

main();
