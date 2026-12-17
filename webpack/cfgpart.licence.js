const path = require('path');
const { LicenseWebpackPlugin } = require('license-webpack-plugin');

//Licenties van derden: de attributielijst die met de app meegaat en de controle die de build laat
//falen op een copyleft-licentie. De achtergrond staat in LICENSES.md.

// Copyleft-licenties in dependencies laten de build falen, zodat zo'n pakket altijd een bewuste
// keuze is die in LICENSES.md terechtkomt. De GPL-licentie van HADES zelf staat hier los van.
const VERBODEN_LICENTIES = /\b(A?GPL|LGPL|SSPL|OSL|CPAL|EUPL|RPL)\b/i;

// Font Awesome komt niet als import uit node_modules maar als gegenereerde subset in src/, dus de
// plugin vindt het niet zelf. Welke van de twee erin zit (Pro of Free) schrijft
// scripts/build-fontawesome-subset.js in generated/source.json; zie LICENSES.md.
const FONTAWESOME_SOURCE = path.join(__dirname, '..', 'src', 'shared', 'libs', 'fontawesome', 'generated', 'source.json');
const FONTAWESOME = {
    pro: [
        'Font Awesome Pro',
        'Commercial licence, not open source',
        'Not loaded from node_modules; a subset is generated from bundles that are',
        'not part of the source repository. See https://fontawesome.com/license',
        'and LICENSES.md.',
    ],
    free: [
        'Font Awesome Free',
        'Icons: CC BY 4.0, Code: MIT',
        'Copyright Fonticons, Inc. See https://fontawesome.com/license/free',
    ],
};

//pas bij het renderen gelezen: de subset wordt vlak voor webpack gegenereerd
function fontawesomeBlok() {
    const { mode } = JSON.parse(require('fs').readFileSync(FONTAWESOME_SOURCE, 'utf8'));
    if (!FONTAWESOME[mode]) throw new Error(`Onbekende Font Awesome-bron in ${FONTAWESOME_SOURCE}: ${mode}`);
    return FONTAWESOME[mode].join('\n');
}

//Deze config staat in webpack/, node_modules een map hoger.
const ROOT = path.join(__dirname, '..');

module.exports = {
    plugins: [
        // MIT en BSD vragen om de copyrightvermelding van elk gedistribueerd pakket. Deze plugin
        // leest ze uit de LICENSE-bestanden in node_modules en zet ze in één bestand naast de
        // bundels. Terser neemt alleen de /*! */-banners over die pakketten zelf meeleveren;
        // extractComments staat daarom uit (cfg.app.js).
        //
        // Font Awesome wordt apart toegevoegd; zie renderLicenses en LICENSES.md.
        new LicenseWebpackPlugin({
            perChunkOutput: false,
            outputFilename: 'THIRD-PARTY-LICENSES.txt',

            // Zonder deze grens loopt de plugin ook over modules die niet uit node_modules komen
            // (de eigen src, de webpack-runtime). Die hebben geen pakketmap, en daarop breekt de
            // plugin de build af.
            modulesDirectories: [path.join(ROOT, 'node_modules')],

            // Een ontbrekende licentietekst breekt de build niet, maar valt wel op in het
            // overzicht.
            handleMissingLicenseText: (pakket, licentie) =>
                `[No licence text found. Declared type: ${licentie || 'unknown'}.]`,

            renderLicenses: (modules) => {
                const gesorteerd = [...modules].sort((a, b) => a.name.localeCompare(b.name));

                // De controle staat hier en niet in unacceptableLicenseTest: de plugin roept die
                // optie niet voor elke module aan. Hier is de volledige lijst beschikbaar.
                const verboden = gesorteerd.filter((m) => VERBODEN_LICENTIES.test(m.licenseId || ''));
                if (verboden.length > 0) {
                    const regels = verboden.map((m) => `  ${m.name}: ${m.licenseId}`).join('\n');
                    throw new Error(
                        `Deze pakketten zitten in de bundle met een copyleft-licentie; voeg ze bewust toe ` +
                        `of vervang ze:\n${regels}\nZie LICENSES.md.`
                    );
                }

                const blokken = gesorteerd.map((module) => [
                    module.name,
                    module.licenseId || 'licence type unknown',
                    module.licenseText || '',
                ].join('\n').trimEnd());

                // additionalModules werkt hier niet: dat verwacht een package.json in die map, en
                // die daar neerzetten verandert hoe webpack de map resolvet. Daarom komt het blok
                // er in de renderer bij.
                blokken.unshift(fontawesomeBlok());

                return [
                    'Licences of third-party software in this application.',
                    'Generated automatically during the build; do not edit by hand.',
                    `Number of packages: ${gesorteerd.length + 1}.`,
                    '',
                    '',
                ].join('\n') + blokken.join('\n\n') + '\n';
            },

            stats: { warnings: true, errors: true },
        }),
    ],
};
