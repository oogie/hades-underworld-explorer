// Object-URL's voor blobs uit de store, lui geladen en gecachet zodat <img> ze rechtstreeks kan
// gebruiken. De eerste aanroep geeft '' en laadt; zodra de blob er is volgt een redraw.

import { m } from '../stdimports.js';

import { getBlob } from '../store/blobs.js';


const urls = new Map();

export function blobUrl(id) {
    if (!id) return '';
    if (urls.has(id)) return urls.get(id);

    urls.set(id, '');
    getBlob(id)
        .then((blob) => { if (blob) { urls.set(id, URL.createObjectURL(blob)); m.redraw(); } })
        .catch(() => {});

    return '';
}

export function forgetBlobUrls(ids) {
    for (const id of ids) {
        if (urls.get(id)) URL.revokeObjectURL(urls.get(id));
        urls.delete(id);
    }
}

export function forgetAllBlobUrls() {
    forgetBlobUrls([...urls.keys()]);
}
