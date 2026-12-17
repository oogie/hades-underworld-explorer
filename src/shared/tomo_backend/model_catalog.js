// Rekenwerk op het modelmanifest van de dataset (scripts/models-build.mjs): de modellen en producten per methode voor
// het parameterpaneel. De geladen toestand staat in catalog_state.js.

//de groepen van de Models-pagina en de downloaddialoog, naar wetenschappelijke status; een status die
//nergens bij hoort valt in de eerste groep. De laatste groep zijn de modellen die de gebruiker zelf
//importeerde (imported_catalog.js); de Models-pagina toont die altijd, ook leeg
export const MODEL_GROUPS = [
    {
        key: 'in-use', title: 'Models', statuses: ['recommended', 'relevant'], open: true,
        intro: 'Published models that are used in the literature today. UU-P07 is the default.',
    },
    {
        key: 'work-in-progress', title: 'Work in progress', statuses: ['work-in-progress'], open: false,
        intro: 'Models that are still being developed; results may change between releases.',
    },
    {
        key: 'historical', title: 'Historical models', statuses: ['relevant-historical', 'historical'], open: false,
        intro: 'Older models kept for reference, among them the Utrecht series that led up to UU-P07.',
    },
    {
        key: 'imported', title: 'Imported models', statuses: ['imported'], open: true,
        intro: 'Models you imported yourself from a D3INT file. They stay in this browser.',
    },
];

export function modelGroupOf(scientific) {
    const status = scientific?.scientificStatus || '';
    return MODEL_GROUPS.find((group) => group.statuses.includes(status)) || MODEL_GROUPS[0];
}

function modeCapabilities(entry, mode) {
    return entry && entry.capabilities && entry.capabilities[mode] || null;
}

// Some catalog IDs map to older runtime IDs used by packaged files.
function runtimeId(entry) {
    return entry && entry.demoManifest && entry.demoManifest.id || entry && entry.id || '';
}

function catalogEntries(manifest) {
    return manifest && Array.isArray(manifest.models) ? manifest.models : [];
}

function entryFor(manifest, modelId) {
    return catalogEntries(manifest).find((entry) => entry.id === modelId || runtimeId(entry) === modelId) || null;
}

//nieuwste publicatie eerst, label als vaste tweede sleutel; geïmporteerde modellen achteraan, onderling
//de laatst geïmporteerde eerst
export function compareModels(left, right) {
    if (Boolean(left.imported) !== Boolean(right.imported)) return left.imported ? 1 : -1;
    if (left.imported) return (right.importedAt || 0) - (left.importedAt || 0);

    const a = left.scientific || {};
    const b = right.scientific || {};

    return (b.year || -1) - (a.year || -1)
        || String(left.label || left.id).localeCompare(String(right.label || right.id));
}

export function modelsFor(manifest, mode) {
    return catalogEntries(manifest)
        .filter((entry) => entry.runtimeInputs && entry.runtimeInputs[mode] && modeCapabilities(entry, mode))
        .sort(compareModels)
        .map((entry) => {
            const science = entry.scientific || {};

            //alleen de naam; groep en jaar staan op de Models-pagina
            return {
                value: runtimeId(entry),
                label: entry.label || entry.id,
                scientific: science,
                catalogId: entry.id,
                imported: Boolean(entry.imported),
            };
        });
}

//korte namen op de knopjes: welke golfsoort het is zegt het model al. 'data' (de modeleigen snelheid,
//een alias van P of S) staat niet in de lijst
const PRODUCT_LABELS = { P: 'velocity', S: 'velocity', Ptemp: 'temperature', Stemp: 'temperature', votemap: 'vote map' };
const PRODUCT_FAMILIES = { P: 'velocity', S: 'velocity', Ptemp: 'temperature', Stemp: 'temperature', votemap: 'votes' };

export function productFamily(type, definitions = {}) {
    return definitions[type]?.family || PRODUCT_FAMILIES[type] || type;
}

export function productsFor(manifest, modelId, mode) {
    const entry = entryFor(manifest, modelId);
    const capabilities = modeCapabilities(entry, mode);

    if (!capabilities) return [];

    const definitions = manifest && manifest.productDefinitions || {};
    //de volledige omschrijving uit het manifest als tooltip
    const product = (type) => {
        const definition = definitions[type];
        return { value: type, label: PRODUCT_LABELS[type] || type, family: productFamily(type, definitions),
            title: definition ? `${type}: ${definition.label} (${definition.units})` : type };
    };
    //votemaps geven hun stembereik mee, voor de kleurgrenzen in het paneel
    const voteRange = entry.scientific && entry.scientific.voteRendering && entry.scientific.voteRendering.range || null;

    //de snelheid (P of S) voorop, dan de rest in de volgorde van het manifest
    const waves = capabilities.products.includes('data') ? (capabilities.waves || []) : [];
    return [
        ...waves.map(product),
        ...capabilities.products.filter((type) => type !== 'data')
            .map((type) => ({ ...product(type), ...(type === 'votemap' && voteRange ? { voteRange } : {}) })),
    ];
}

//de snelheid als het model die heeft, anders wat er is (votemap)
export function preferredProduct(products) {
    const wave = products.find((product) => product.value === 'P' || product.value === 'S');
    return (wave || products[0])?.value || '';
}

//het product bij een ander model: dezelfde keuze als die er is, anders dezelfde soort (velocity blijft
//velocity als een P-model een S-model wordt), anders de voorkeur
export function followProduct(products, previous, definitions = {}) {
    if (products.some((product) => product.value === previous)) return previous;
    const family = previous ? productFamily(previous, definitions) : null;
    const same = family && products.find((product) => product.family === family);
    return same ? same.value : preferredProduct(products);
}


export async function loadModelCatalog(config, fetchImpl = fetch) {
    //geen force-cache: het manifest kan wijzigen (een citatie) zonder dat het datasetId verandert
    const response = await fetchImpl(config.manifestUrl);

    if (!response.ok)
        throw new Error(`Loading the model manifest failed (HTTP ${response.status})`);

    const manifest = await response.json();

    if (!manifest || !Array.isArray(manifest.models))
        throw new Error('The model manifest has an invalid shape');

    return manifest;
}
