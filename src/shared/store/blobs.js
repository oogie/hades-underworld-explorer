// Binaire inhoud los van de creaties: PostScript per frame, thumbnails en de film. Opgeslagen als
// ArrayBuffer plus mime-type, niet als Blob: Safari weigert Blobs in IndexedDB in privémodus
// (WebKit-bug 156347, open sinds 2016), ArrayBuffers slaat elke browser op.

import { db } from './db.js';
import { general } from '../helpers/general.js';


//een view op een groter buffer wordt een strakke kopie, anders kloont de opslag het hele buffer mee
function tightBuffer(bytes) {
    if (bytes instanceof ArrayBuffer) return bytes;
    return bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
}

//bytes: Uint8Array of ArrayBuffer; type: mime-type
export async function putBlob(bytes, type, id = general.uuid()) {
    await db().put('blobs', { id, type, bytes: tightBuffer(bytes) });
    return id;
}

//→ Blob met het opgeslagen mime-type, of null
export async function getBlob(id) {
    const doc = await db().get('blobs', id);
    return doc?.bytes ? new Blob([doc.bytes], { type: doc.type || 'application/octet-stream' }) : null;
}

//in één transactie; een adapter zonder removeMany krijgt ze één voor één
export async function removeBlobs(ids) {
    if (!ids.length) return;
    if (db().removeMany) await db().removeMany('blobs', ids);
    else for (const id of ids) await db().remove('blobs', id);
}
