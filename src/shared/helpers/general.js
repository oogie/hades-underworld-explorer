// Kleine hulpjes zonder domeinkennis: id's, datums, bestandsgroottes, downloads.

const dateFormatter = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });


export const general = {

    uuid() {
        if (globalThis.crypto?.randomUUID) return crypto.randomUUID();

        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
        });
    },

    //"5 July 2026", zoals de dagkoppen in de history
    formatDay(ms) {
        return dateFormatter.format(new Date(ms));
    },

    //"08:24:00"
    formatTime(ms) {
        return timeFormatter.format(new Date(ms));
    },

    //"0.93 seconds", "48.2 seconds", "2 min 7 s", "1 h 3 min"
    formatDuration(ms) {
        const seconds = Math.max(0, (Number(ms) || 0) / 1000);
        if (seconds < 10) return `${seconds.toFixed(2)} seconds`;
        if (seconds < 60) return `${seconds.toFixed(1)} seconds`;
        const total = Math.round(seconds);
        const h = Math.floor(total / 3600);
        const min = Math.floor((total % 3600) / 60);
        if (h) return `${h} h ${min} min`;
        return `${min} min ${total % 60} s`;
    },

    //"" binnen de minuut, dan "3 minutes ago", "2 hours ago", "yesterday", "3 days ago", daarna de datum
    formatAgo(ms, now = Date.now()) {
        const seconds = Math.max(0, (now - ms) / 1000);
        const minutes = Math.round(seconds / 60);
        const hours = Math.round(seconds / 3600);
        const days = Math.round(seconds / 86400);
        if (seconds < 60) return '';
        if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
        if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
        if (days === 1) return 'yesterday';
        if (days < 14) return `${days} days ago`;
        return `on ${general.formatDay(ms)}`;
    },

    //lokale dagsleutel, om creaties per dag te groeperen
    dayKey(ms) {
        const d = new Date(ms);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    },

    //"1.4 MB", "14.3 MB", "143 MB": één decimaal tot 100, daarna geen
    displayFileSize(bytes) {
        const units = ['B', 'kB', 'MB', 'GB', 'TB'];
        let value = Math.abs(Number(bytes) || 0);
        let u = 0;
        while (value >= 999.5 && u < units.length - 1) { value /= 1000; u += 1; }
        if (u === 0) return `${Math.round(value)} B`;
        return `${value.toFixed(value >= 99.95 ? 0 : 1)} ${units[u]}`;
    },

    downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    },

    //"45.00°N 10.00°E"
    formatLatLng(p, decimals = 2) {
        const lat = `${Math.abs(p.lat).toFixed(decimals)}°${p.lat < 0 ? 'S' : 'N'}`;
        const lng = `${Math.abs(p.lng).toFixed(decimals)}°${p.lng < 0 ? 'W' : 'E'}`;
        return `${lat} ${lng}`;
    },

    clamp(value, min, max) {
        return Math.min(max, Math.max(min, value));
    },

}
