const PAD2 = n => String(n).padStart(2, '0');

export function formatLocalIsoOffset(dateObj) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
    const offsetMin = -dateObj.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    return `${sign}${PAD2(Math.floor(absMin / 60))}:${PAD2(absMin % 60)}`;
}

export function formatLocalDateTimeIso(dateObj) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '';
    return `${dateObj.getFullYear()}-${PAD2(dateObj.getMonth() + 1)}-${PAD2(dateObj.getDate())}T${PAD2(dateObj.getHours())}:${PAD2(dateObj.getMinutes())}:${PAD2(dateObj.getSeconds())}${formatLocalIsoOffset(dateObj)}`;
}

export function hhmmFromIso(iso) {
    if (!iso) return null;
    const m = String(iso).match(/T(\d{2}:\d{2})/);
    if (m) return m[1];
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? null : `${PAD2(d.getHours())}:${PAD2(d.getMinutes())}`;
}

export function datePartFromIso(iso) {
    if (!iso) return null;
    const m = String(iso).match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
}

export function formatRealtimeAge(unixSec) {
    const num = Number(unixSec);
    if (!Number.isFinite(num) || num <= 0) return 'Keine Echtzeit-Zeitstempel';
    const d = new Date(num * 1000);
    const timeStr = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const diffMin = Math.max(0, Math.round((Date.now() - num * 1000) / 60000));
    const ageText = diffMin === 0 ? 'gerade eben' : `vor ${diffMin} Min.`;
    return `Echtzeit-Stand: ${timeStr} (${ageText})`;
}

export function toTimestampMs(val) {
    if (val == null || val === '') return 0;
    if (typeof val === 'number') {
        if (!Number.isFinite(val) || val <= 0) return 0;
        return val < 1e12 ? Math.round(val * 1000) : Math.round(val);
    }
    const str = String(val).trim();
    if (/^\d+$/.test(str)) {
        const num = Number(str);
        if (!Number.isFinite(num) || num <= 0) return 0;
        return num < 1e12 ? Math.round(num * 1000) : Math.round(num);
    }
    const parsed = Date.parse(str);
    return Number.isNaN(parsed) ? 0 : parsed;
}

export function parseTimestampMs(isoOrTime, fallbackDate = '') {
    if (!isoOrTime) return NaN;
    const rawStr = String(isoOrTime).trim();

    // Priorität 1: Vorhandener API-ISO-Zeitstempel (inkl. Zeitzonen-Offset)
    if (/^\d{4}-\d{2}-\d{2}T/.test(rawStr) || /[+-]\d{2}:\d{2}$|Z$/i.test(rawStr)) {
        const direct = Date.parse(rawStr);
        if (!Number.isNaN(direct)) return direct;
    }

    // Priorität 2: Lokale Zeit dynamisch in aktueller Zeitzone (Sommer-/Winterzeit) auflösen
    const hmMatch = rawStr.match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    if (hmMatch && /^\d{4}-\d{2}-\d{2}$/.test(String(fallbackDate || ''))) {
        const [y, m, d] = String(fallbackDate).split('-').map(Number);
        const hh = Number(hmMatch[1]);
        const mm = Number(hmMatch[2]);
        const ss = Number(hmMatch[3] || 0);
        const localDate = new Date(y, m - 1, d, hh, mm, ss);
        if (!Number.isNaN(localDate.getTime())) return localDate.getTime();
    }

    const fallbackParsed = Date.parse(rawStr);
    return Number.isNaN(fallbackParsed) ? NaN : fallbackParsed;
}

export function buildDynamicIsoTimestamp(dateStr, timeStr, fallbackIso = '') {
    // Priorität 1: Vorhandenen API-ISO-Zeitstempel verwenden
    if (fallbackIso && typeof fallbackIso === 'string' && fallbackIso.trim()) {
        const parsed = Date.parse(fallbackIso.trim());
        if (!Number.isNaN(parsed)) {
            return formatLocalDateTimeIso(new Date(parsed));
        }
    }

    // Priorität 2: Lokale Zeitzone dynamisch berechnen
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return '';
    const [y, m, d] = String(dateStr).split('-').map(Number);
    const tMatch = String(timeStr || '').match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
    const hh = tMatch ? Number(tMatch[1]) : 0;
    const mm = tMatch ? Number(tMatch[2]) : 0;
    const ss = tMatch ? Number(tMatch[3] || 0) : 0;

    const localDate = new Date(y, m - 1, d, hh, mm, ss);
    if (Number.isNaN(localDate.getTime())) return '';
    return formatLocalDateTimeIso(localDate);
}

export function formatUnixTimestampIso(unixSec) {
    const num = Number(unixSec);
    if (!Number.isFinite(num) || num <= 0) return '';
    const d = new Date(num * 1000);
    if (Number.isNaN(d.getTime())) return '';
    return formatLocalDateTimeIso(d);
}

export function getLocalTodayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${PAD2(now.getMonth() + 1)}-${PAD2(now.getDate())}`;
}

export function formatMsTimestamp(ms) {
    const num = Number(ms);
    if (!Number.isFinite(num) || num <= 0) return '';
    const d = new Date(num);
    if (Number.isNaN(d.getTime())) return '';
    return `${PAD2(d.getDate())}.${PAD2(d.getMonth() + 1)}. ${PAD2(d.getHours())}:${PAD2(d.getMinutes())}:${PAD2(d.getSeconds())}`;
}