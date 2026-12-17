//Bouwt de Content Security Policy van de app. cfgpart.common.js geeft de string door aan
//HtmlWebpackPlugin en src/app_hades/index.html zet hem in een <meta>-tag.
//
//De app kan omgaan met een webserver die geen CSP-header meestuurt: deze meta tag is dan de
//enige policy. Stuurt de webserver er wel een, dan geldt de strengste van de twee.

module.exports = function buildCsp({ dev, bugsinkDsn = '', plausible = false }) {

    //De externe hosts die de app aanspreekt (zie ook LICENSES.md):

    //tiles van de achtergrondkaart (Leaflet)
    const tiles = 'tile.openstreetmap.org';
    //bezoekersstatistiek via Plausible: laadt een script en stuurt events. Alleen als
    //HADES_PLAUSIBLE_SCRIPT is gezet.
    const statistiek = plausible ? ' https://plausible.io' : '';
    //foutrapportage via Bugsink: de host uit HADES_BUGSINK_DSN. Zonder DSN geen host.
    const foutrapportage = bugsinkDsn ? new URL(bugsinkDsn).origin : '';

    const directives = [
        "default-src 'none'",

        //'unsafe-eval' hoort bij de eval-sourcemaps van de dev-server; de productiebuild
        //heeft het niet nodig en krijgt het daarom ook niet.
        `script-src 'self'${statistiek}${dev ? " 'unsafe-eval'" : ''}`,

        //style-loader zet de CSS bij het laden in een <style>-tag, en fontawesome doet hetzelfde
        //met zijn icoon-CSS. Beide hebben 'unsafe-inline' nodig.
        "style-src 'self' 'unsafe-inline'",

        "font-src 'self' data:",

        //blob: voor de omgezette plaatjes: die komen uit de converter in de browser en gaan via
        //URL.createObjectURL naar een <img>
        `img-src 'self' data: blob: ${tiles}`,

        //idem voor de mp4-uitvoer in een <video src=blob:>
        "media-src 'self' blob:",

        //modeldata (/hades/data) en de backend-runtime staan op dezelfde origin; daarnaast de
        //events van Plausible en de foutrapporten naar Bugsink
        `connect-src 'self'${statistiek}${foutrapportage ? ' ' + foutrapportage : ''}`,

        //de pipeline-worker van de backend en de conversieworker zijn eigen bestanden op onze origin
        "worker-src 'self'",

        //de pdf-uitvoer wordt in een <iframe src=blob:> aan de gebruiker getoond
        "frame-src blob:",

        "base-uri 'self'",
        "object-src 'none'",
        "form-action 'none'",
        'upgrade-insecure-requests',

        //frame-ancestors staat hier bewust niet bij: die directive werkt niet vanuit een meta tag.
    ];

    return directives.join('; ') + ';';
};
