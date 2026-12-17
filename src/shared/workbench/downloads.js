// Downloads uit een creatie: het bewaarde PostScript per frame gaat door de converter naar het
// gekozen formaat en dan als bestand naar de gebruiker. Eén plaatje, meerdere plaatjes in één zip,
// één mp4 van alle frames, of een json met de instellingen om de creatie opnieuw te maken. Gedeeld
// door de resultaatviewer en de history. Wat bij het maken al gerenderd is (de film, de PNG-previews
// op de dpi van de creatie) gaat zonder conversie de deur uit; isReady() zegt wanneer dat zo is en
// het menu markeert die keuzes. CSV is geen plaatje maar de waarden erachter: die worden bij het
// downloaden opnieuw gerekend (data_export_flow.js, meegegeven als `exportData`).

import { config } from '../config.js';
import { getBlob } from '../store/blobs.js';
import { general } from '../helpers/general.js';
import { mediaTypeFor, extensionFor } from '../postscript/converter.js';
import { qualityDef } from '../params/common.js';
import { zipStored } from '../helpers/zip.js';


export const FORMATS = [
    { value: 'png', label: 'PNG', raster: true },
    { value: 'jpeg', label: 'JPG', raster: true },
    { value: 'svg', label: 'SVG', raster: false },
    { value: 'pdf', label: 'PDF', raster: false },
    { value: 'mp4', label: 'MP4', raster: true, series: true },
    { value: 'csv', label: 'CSV', raster: false, data: true },
    { value: 'json', label: 'JSON', raster: false, settings: true },
];

//dezelfde dpi-keuzes als Image quality in de parameters, zonder "other"
export const DPI_OPTIONS = qualityDef.options.map((o) => o.value).filter((v) => typeof v === 'number');

//"hades-layer-20260922-1424-03.png"; bij één frame of een mp4 geen volgnummer; 'zip' voor de bundel van meerdere
//plaatjes; de instellingen heten "hades-layer-20260922-1424-settings.json", de waarden "…-03-data.csv"
const OWN_EXTENSIONS = { zip: '.zip', csv: '.csv' };
const SUFFIXES = { json: '-settings', csv: '-data' };

export function fileName(creation, format, frameIndex = null) {
    const d = new Date(creation.created);
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
    const number = frameIndex === null ? '' : `-${pad(frameIndex + 1)}`;
    const suffix = SUFFIXES[format] || '';
    return `hades-${creation.kind}-${stamp}${number}${suffix}${OWN_EXTENSIONS[format] || extensionFor(format)}`;
}

//de instellingen van een creatie als tekst: de spec (parameters, gebied, kaartbeeld) waarmee het werkblad
//hem terugzet, plus de jobs zoals ze naar de engine gingen
export function settingsJson(creation) {
    const settings = {
        app: 'hades',
        version: config.version,
        kind: creation.kind,
        created: new Date(creation.created).toISOString(),
        spec: creation.spec,
        jobs: creation.jobs || [],
    };
    return JSON.stringify(settings, null, 2);
}

//de posities (0-based, in de volgorde van creation.frames) die een scope kiest:
//'all', 'selected' (het getoonde frame) of 'range' (range: [from, to], beide inclusief, buiten de reeks wordt afgeknipt)
export function chosenPositions(count, { scope = 'all', frame = 0, range = null }) {
    if (!count) return [];
    const clamp = (n) => Math.min(Math.max(Number(n) || 0, 0), count - 1);
    if (scope === 'selected') return [clamp(frame)];
    if (scope === 'range' && range) {
        const [from, to] = [clamp(range[0]), clamp(range[1])];
        return from > to ? [] : Array.from({ length: to - from + 1 }, (_, i) => from + i);
    }
    return Array.from({ length: count }, (_, i) => i);
}

//wat er precies gemaakt wordt: [{frames: [index...], name}]
export function planDownloads(creation, { format, scope = 'all', frame = 0, range = null }) {
    const frames = creation.frames || [];
    if (format === 'json') return [{ frames: [], name: fileName(creation, format) }];
    if (!frames.length) return [];

    if (format === 'mp4') return [{ frames: frames.map((f) => f.index), name: fileName(creation, format) }];

    const chosen = chosenPositions(frames.length, { scope, frame, range }).map((pos) => frames[pos].index);
    return chosen.map((index) => ({ frames: [index], name: fileName(creation, format, chosen.length > 1 ? index : null) }));
}

//de dpi waarmee de film gemaakt is (oudere creaties hebben geen video.dpi: de Image quality van de parameters)
function videoDpi(creation) {
    return creation.video?.dpi ?? creation.spec?.params?.quality ?? null;
}

//is deze keuze al gerenderd, zodat de download geen conversie vergt? De film bij dezelfde snelheid en
//kwaliteit; PNG op de dpi van de creatie zolang elk gekozen frame een preview heeft (bij een film alleen het eerste)
export function isReady(creation, { format, scope = 'all', frame = 0, range = null, dpi = 300, fps = 5 }) {
    const frames = creation.frames || [];
    if (format === 'mp4') {
        const made = videoDpi(creation);
        return Boolean(creation.video?.blobId) && creation.video.fps === fps && (made === null || made === dpi);
    }
    if (format === 'png') {
        const positions = chosenPositions(frames.length, { scope, frame, range });
        return positions.length > 0 && Number(creation.spec?.params?.quality) === dpi && positions.every((pos) => frames[pos].thumbBlobId);
    }
    return false;
}

function converterOptions(format, { dpi, fps }) {
    const options = { crop: 'ink' };
    if (FORMATS.find((f) => f.value === format)?.raster) options.dpi = dpi;
    if (format === 'mp4') options.video = { fps };
    return options;
}

async function postscriptOf(creation, index) {
    const frame = creation.frames.find((f) => f.index === index);
    const blob = frame && await getBlob(frame.psBlobId);
    if (!blob) throw new Error('The PostScript of this frame is no longer in this browser');
    return blob.arrayBuffer();
}

//onProgress(text); gooit bij een mislukte conversie. Meerdere plaatjes gaan als één zip de deur uit;
//geeft de namen van de aangeboden bestanden. `exportData(creation, indexes, {onProgress, signal})` levert
//voor CSV de tekst per frame ([{index, text}]; data_export_flow.js)
export async function downloadCreation(creation, { format, scope, frame, range, dpi = 300, fps = 5 }, { converter, exportData, onProgress, signal, save = general.downloadBlob }) {
    const items = planDownloads(creation, { format, scope, frame, range });
    const options = converterOptions(format, { dpi, fps });

    //de instellingen komen uit de creatie zelf, daar komt geen conversie aan te pas
    if (format === 'json') {
        save(new Blob([settingsJson(creation)], { type: mediaTypeFor(format) }), items[0].name);
        onProgress?.('');
        return [items[0].name];
    }

    //de waarden achter de plot: opnieuw gerekend, geen conversie
    if (format === 'csv') {
        if (!exportData) throw new Error('The data export is not available here');
        const texts = await exportData(creation, items.map((item) => item.frames[0]), { onProgress, signal });
        const made = items.map((item) => {
            const found = texts.find((t) => t.index === item.frames[0]);
            if (!found) throw new Error('The data of a frame is missing');
            return { name: item.name, bytes: new TextEncoder().encode(found.text) };
        });
        return deliver(creation, 'csv', made, { save, onProgress });
    }

    const ready = items.length > 0 && isReady(creation, { format, scope, frame, range, dpi, fps });

    //de film die bij het maken al gerenderd is hoeft niet opnieuw
    if (ready && format === 'mp4') {
        const stored = await getBlob(creation.video.blobId);
        if (stored) {
            save(stored, items[0].name);
            onProgress?.('');
            return [items[0].name];
        }
    }

    const made = [];
    //de PNG-previews zijn dezelfde conversie als de download (runner.js: png, de dpi van de creatie, crop ink)
    if (ready && format === 'png') {
        onProgress?.('collecting…');
        for (const item of items) {
            const stored = await getBlob(creation.frames.find((f) => f.index === item.frames[0]).thumbBlobId);
            if (!stored) { made.length = 0; break; }
            made.push({ name: item.name, bytes: new Uint8Array(await stored.arrayBuffer()) });
        }
    }

    for (const [i, item] of items.entries()) {
        if (made.length === items.length) break;
        if (signal?.aborted) throw new DOMException('cancelled', 'AbortError');
        onProgress?.(items.length > 1 ? `converting ${i + 1}/${items.length}…` : 'converting…');

        const buffers = [];
        for (const index of item.frames) buffers.push(await postscriptOf(creation, index));

        const { output } = await converter.convert({
            postscript: format === 'mp4' ? buffers : buffers[0],
            format,
            options,
            onProgress: (phase) => onProgress?.(items.length > 1 ? `${i + 1}/${items.length} ${phase}` : phase),
        });
        made.push({ name: item.name, bytes: output });
    }

    return deliver(creation, format, made, { save, onProgress });
}

const MEDIA_TYPES = { csv: 'text/csv' };

//[{name, bytes}] naar de gebruiker: één bestand zo, meer dan één als één zip, anders laat de browser er
//maar één door (of vraagt hij per bestand); geeft de namen van de aangeboden bestanden
function deliver(creation, format, made, { save, onProgress }) {
    if (made.length === 1) {
        save(new Blob([made[0].bytes], { type: MEDIA_TYPES[format] || mediaTypeFor(format) }), made[0].name);
        onProgress?.('');
        return [made[0].name];
    }

    onProgress?.('packing…');
    const zipName = fileName(creation, 'zip');
    save(new Blob([zipStored(made, { date: new Date(creation.created) })], { type: 'application/zip' }), zipName);
    onProgress?.('');
    return [zipName];
}
