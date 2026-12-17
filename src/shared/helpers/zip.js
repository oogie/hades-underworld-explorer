// Een zip zonder compressie (methode "stored"): de plaatjes die erin gaan (png, jpg, pdf) zijn zelf al
// gecomprimeerd, en zo blijft het zonder bibliotheek. Per bestand een local header en de inhoud, dan de
// central directory en het eindrecord (PKWARE APPNOTE 4.4.x). Geen zip64: tot 4 GB en 65535 bestanden.

const CRC_TABLE = new Int32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    return c;
});

export function crc32(bytes) {
    let crc = -1;
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    return (crc ^ -1) >>> 0;
}

//datum en tijd zoals MS-DOS ze telt (lokale tijd, seconden in tweetallen, vanaf 1980)
function dosDateTime(date) {
    const d = date.getFullYear() < 1980 ? new Date(1980, 0, 1) : date;
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const day = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, day };
}

//entries: [{name: string, bytes: Uint8Array, date: Date (optional)}]; geeft de zip als Uint8Array
export function zipStored(entries, { date = new Date() } = {}) {
    const encoder = new TextEncoder();
    const locals = [];
    const centrals = [];
    let offset = 0;

    for (const entry of entries) {
        const name = encoder.encode(entry.name);
        const bytes = entry.bytes instanceof Uint8Array ? entry.bytes : new Uint8Array(entry.bytes);
        const crc = crc32(bytes);
        const { time, day } = dosDateTime(entry.date || date);
        //bit 11: de naam is utf-8
        const flags = 0x0800;

        const local = new DataView(new ArrayBuffer(30 + name.length));
        local.setUint32(0, 0x04034B50, true);
        local.setUint16(4, 20, true);           //versie nodig: 2.0
        local.setUint16(6, flags, true);
        local.setUint16(8, 0, true);            //methode: stored
        local.setUint16(10, time, true);
        local.setUint16(12, day, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, bytes.length, true);
        local.setUint32(22, bytes.length, true);
        local.setUint16(26, name.length, true);
        local.setUint16(28, 0, true);           //extra
        new Uint8Array(local.buffer).set(name, 30);

        const central = new DataView(new ArrayBuffer(46 + name.length));
        central.setUint32(0, 0x02014B50, true);
        central.setUint16(4, 20, true);         //gemaakt met versie 2.0
        central.setUint16(6, 20, true);
        central.setUint16(8, flags, true);
        central.setUint16(10, 0, true);
        central.setUint16(12, time, true);
        central.setUint16(14, day, true);
        central.setUint32(16, crc, true);
        central.setUint32(20, bytes.length, true);
        central.setUint32(24, bytes.length, true);
        central.setUint16(28, name.length, true);
        central.setUint16(30, 0, true);         //extra
        central.setUint16(32, 0, true);         //commentaar
        central.setUint16(34, 0, true);         //schijf
        central.setUint16(36, 0, true);         //interne attributen
        central.setUint32(38, 0, true);         //externe attributen
        central.setUint32(42, offset, true);
        new Uint8Array(central.buffer).set(name, 46);

        locals.push(new Uint8Array(local.buffer), bytes);
        centrals.push(new Uint8Array(central.buffer));
        offset += local.byteLength + bytes.length;
    }

    const centralSize = centrals.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054B50, true);
    end.setUint16(4, 0, true);
    end.setUint16(6, 0, true);
    end.setUint16(8, entries.length, true);
    end.setUint16(10, entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, offset, true);
    end.setUint16(20, 0, true);

    const out = new Uint8Array(offset + centralSize + 22);
    let at = 0;
    for (const part of [...locals, ...centrals, new Uint8Array(end.buffer)]) { out.set(part, at); at += part.length; }
    return out;
}
