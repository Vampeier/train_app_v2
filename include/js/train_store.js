import { fetchTripDetails, fetchStopDepartures } from './vbb_api.js';
import { loadSettings, getSettings } from './settings.js';
import {
    hhmmFromIso,
    datePartFromIso,
    toTimestampMs,
    parseTimestampMs,
    formatUnixTimestampIso,
    formatMsTimestamp,
    formatRealtimeAge,
    buildDynamicIsoTimestamp,
    getLocalTodayIso
} from './date_utils.js';

export {
    hhmmFromIso,
    datePartFromIso,
    toTimestampMs,
    parseTimestampMs,
    formatUnixTimestampIso,
    formatMsTimestamp,
    formatRealtimeAge,
    buildDynamicIsoTimestamp,
    getLocalTodayIso
};

export const TRAIN_STORAGE_KEY = 'neb_train_data_v5';
export const STOPS_DB_URL = 'include/db/stops-v2.json';
export const MAX_REALTIME_AGE_SEC = 180;

const rl100ByStopId = new Map();
const rl100ByName = new Map();
const stopIdByName = new Map();
const stopIdByRl100 = new Map();
const stopsMemoryCache = new Map();
const plInfoByStopId = new Map();
const plInfoByNormName = new Map();

function getRealtimeAgeLimitSec() {
    const cfgVal = Number(getSettings()?.cache?.maxRealtimeAgeSec);
    return Number.isFinite(cfgVal) && cfgVal > 0 ? cfgVal : MAX_REALTIME_AGE_SEC;
}

function getStorageRetentionDays() {
    const cfgDays = Number(getSettings()?.cache?.maxStorageDays);
    return Number.isFinite(cfgDays) && cfgDays > 0 ? cfgDays : 30;
}

export function normalizeStationKey(name) {
    return String(name || '')
        .replace(/,\s*Bahnhof$/i, '')
        .replace(/,\s*Bhf$/i, '')
        .replace(/,\s*Hauptbahnhof$/i, ' Hbf')
        .replace(/\s*\(Oder\),\s*Bahnhof$/i, ' (Oder)')
        .toLowerCase()
        .trim();
}

export function shortStationName(name) {
    if (!name) return '?';
    return String(name)
        .replace(/,\s*Bahnhof$/i, '')
        .replace(/,\s*Bhf$/i, '')
        .replace(/,\s*Hauptbahnhof$/i, ' Hbf')
        .replace(/\s*\(Oder\),\s*Bahnhof$/i, ' (Oder)');
}

function indexStationEntry(entry) {
    const stopId = entry.id ? String(entry.id).trim() : '';
    const code = entry.rl100 && entry.rl100['RL100-Code']
        ? String(entry.rl100['RL100-Code']).trim().toUpperCase()
        : '';

    const aliases = new Set();
    if (entry.name) aliases.add(String(entry.name).trim());
    if (entry.rl100) {
        if (entry.rl100['RL100-Langname']) aliases.add(String(entry.rl100['RL100-Langname']).trim());
        if (entry.rl100['RL100-Kurzname']) aliases.add(String(entry.rl100['RL100-Kurzname']).trim());
    }
    if (entry.pl_info && typeof entry.pl_info === 'object') {
        if (entry.pl_info.name_pl) aliases.add(String(entry.pl_info.name_pl).trim());
        if (entry.pl_info.name_de) aliases.add(String(entry.pl_info.name_de).trim());
        if (entry.pl_info.name) aliases.add(String(entry.pl_info.name).trim());
    }

    if (stopId && code) stopIdByRl100.set(code, stopId);
    for (const alias of aliases) {
        const norm = normalizeStationKey(alias);
        const rawLower = alias.toLowerCase().trim();
        if (stopId) {
            if (norm) stopIdByName.set(norm, stopId);
            if (rawLower) stopIdByName.set(rawLower, stopId);
        }
        if (code) {
            if (norm) rl100ByName.set(norm, code);
            if (rawLower) rl100ByName.set(rawLower, code);
        }
    }

    if (entry.pl_info && typeof entry.pl_info === 'object') {
        if (stopId) plInfoByStopId.set(stopId, entry.pl_info);
        for (const alias of aliases) {
            const norm = normalizeStationKey(alias);
            if (norm) plInfoByNormName.set(norm, entry.pl_info);
        }
    }

    if (!code) return;
    if (stopId) rl100ByStopId.set(stopId, code);
    if (entry.stationDHID) rl100ByStopId.set(String(entry.stationDHID).trim(), code);
}

export async function loadStopsDb(url = STOPS_DB_URL) {
    await loadSettings();
    purgeOldDays();

    rl100ByStopId.clear();
    rl100ByName.clear();
    stopIdByName.clear();
    stopIdByRl100.clear();
    plInfoByStopId.clear();
    plInfoByNormName.clear();

    try {
        const res = await fetch(url, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        if (!data || typeof data !== 'object') return;

        for (const entry of Object.values(data)) {
            if (!entry || typeof entry !== 'object') continue;
            indexStationEntry(entry);
        }
    } catch (e) {
        console.warn(`Konnte ${url} nicht laden:`, e);
    }
}

export function getPolishStopInfo(stopId, stationName = '') {
    const cleanId = String(stopId || '').trim();
    if (cleanId && plInfoByStopId.has(cleanId)) {
        return plInfoByStopId.get(cleanId);
    }

    const norm = normalizeStationKey(stationName);
    if (!norm) return null;
    if (plInfoByNormName.has(norm)) return plInfoByNormName.get(norm);

    const withoutParens = norm.replace(/\s*\([^)]*\)\s*$/, '').trim();
    return (withoutParens && plInfoByNormName.get(withoutParens)) || null;
}

export function resolveRl100(stopObj, shortName) {
    const rawId = stopObj && stopObj.id ? String(stopObj.id).trim() : '';
    if (rawId && rl100ByStopId.has(rawId)) return rl100ByStopId.get(rawId);

    const normKey = normalizeStationKey(shortName || (stopObj && stopObj.name) || '');
    if (normKey && rl100ByName.has(normKey)) return rl100ByName.get(normKey);

    const withoutParens = normKey.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (withoutParens && rl100ByName.has(withoutParens)) return rl100ByName.get(withoutParens);

    return '';
}

export function resolveStopId(stopObj, shortName, pl100Code) {
    if (stopObj && stopObj.id) return String(stopObj.id).trim();

    const cleanPl100 = String(pl100Code || '').trim().toUpperCase();
    if (cleanPl100 && stopIdByRl100.has(cleanPl100)) return stopIdByRl100.get(cleanPl100);

    const normKey = normalizeStationKey(shortName || (stopObj && stopObj.name) || '');
    if (normKey && stopIdByName.has(normKey)) return stopIdByName.get(normKey);

    const withoutParens = normKey.replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (withoutParens && stopIdByName.has(withoutParens)) return stopIdByName.get(withoutParens);

    return '';
}

function formatTimeCompact(zeitStr) {
    const clean = String(zeitStr || '').replace(/[^0-9]/g, '');
    if (!clean) return '0000';
    return clean.padStart(4, '0').slice(-4);
}

export function normalizeTimestampsObj(rawTs) {
    const src = (rawTs && typeof rawTs === 'object') ? rawTs : {};
    return {
        erstellt: toTimestampMs(src.erstellt ?? src.createdAt) || 0,
        halte: toTimestampMs(src.halte ?? src.stopoversUpdatedAt) || 0,
        zustiege: toTimestampMs(src.zustiege ?? src.boardingUpdatedAt) || 0,
        abstiege: toTimestampMs(src.abstiege ?? src.alightingUpdatedAt) || 0
    };
}

export function isRealtimeStale(unixSec, maxAgeSec = getRealtimeAgeLimitSec()) {
    const num = Number(unixSec);
    if (!Number.isFinite(num) || num <= 0) return true;
    const ageSec = (Date.now() / 1000) - num;
    return ageSec > maxAgeSec;
}

export function buildTrainKey(zugNr, fahrtNr, depTime) {
    const z = String(zugNr || '').trim() || 'ohneNr';
    const f = String(fahrtNr || '').trim() || 'ohneFahrtNr';
    const t = formatTimeCompact(depTime);
    return `${z}_${f}_${t}`;
}

export function buildSearchAnchor(fahrtNr, startObj, zielObj, fallbackDepTime, fallbackArrTime) {
    return {
        fahrtNr: String(fahrtNr || '').trim(),
        startBahnhofId: String(startObj?.bahnhofId || '').trim(),
        startBahnhof: String(startObj?.bahnhof || '').trim(),
        startRl100: String(startObj?.rl100 || '').trim(),
        abfahrtZeitGeplant: String(startObj?.zeitGeplant || startObj?.zeit || fallbackDepTime || '').trim(),
        zielBahnhofId: String(zielObj?.bahnhofId || '').trim(),
        zielBahnhof: String(zielObj?.bahnhof || '').trim(),
        zielRl100: String(zielObj?.rl100 || '').trim(),
        ankunftZeitGeplant: String(zielObj?.zeitGeplant || zielObj?.zeit || fallbackArrTime || '').trim()
    };
}

function applyTripEndpoints(norm, parsedStops) {
    if (!Array.isArray(parsedStops) || parsedStops.length === 0) return;

    const firstStop = parsedStops[0];
    const lastStop = parsedStops[parsedStops.length - 1];

    if (firstStop) {
        norm.start = {
            datum: firstStop.date || norm.start?.datum || '',
            zeit: firstStop.depTime || firstStop.realDepTime || firstStop.plannedDepTime || null,
            zeitGeplant: firstStop.plannedDepTime || firstStop.depTime || null,
            iso: firstStop.depIso || '',
            bahnhofId: firstStop.stopId || '',
            bahnhof: firstStop.name || '?',
            rl100: firstStop.pl100 || ''
        };
    }

    if (lastStop) {
        norm.ziel = {
            datum: lastStop.date || norm.ziel?.datum || '',
            zeit: lastStop.arrTime || lastStop.realArrTime || lastStop.plannedArrTime || null,
            zeitGeplant: lastStop.plannedArrTime || lastStop.arrTime || null,
            iso: lastStop.arrIso || '',
            bahnhofId: lastStop.stopId || '',
            bahnhof: lastStop.name || '?',
            rl100: lastStop.pl100 || ''
        };
    }

    norm.suche = buildSearchAnchor(
        norm.verbindung.fahrtNr || norm.suche?.fahrtNr,
        norm.start,
        norm.ziel,
        norm.start?.zeitGeplant || norm.start?.zeit,
        norm.ziel?.zeitGeplant || norm.ziel?.zeit
    );
}

function normalizeConnectionEntry(rawEntry) {
    if (!rawEntry || typeof rawEntry !== 'object') return null;

    const line = rawEntry.line || {};
    const linie = String(rawEntry.linie ?? line.name ?? line.fahrtNr ?? 'Anschluss').trim() || 'Anschluss';
    const fahrtNr = String(rawEntry.fahrtNr ?? line.fahrtNr ?? '').trim();
    const richtung = String(rawEntry.richtung ?? shortStationName(rawEntry.direction || line.direction || '?')).trim() || '?';
    const destinationId = String(rawEntry.destinationId ?? rawEntry.destination?.id ?? '').trim();

    const rawCat = String(rawEntry.kategorie || '').toLowerCase().trim();
    let kategorie = 'oepnv';
    if (rawCat === 'fernverkehr' || rawCat === 'nahverkehr' || rawCat === 'oepnv') {
        kategorie = rawCat;
    } else {
        const prod = String(line.product || line.mode || '').toLowerCase();
        if (prod === 'nationalexpress' || prod === 'national' || prod === 'express' || /\b(ICE|IC|EC|FLX)\b/i.test(linie)) {
            kategorie = 'fernverkehr';
        } else if (prod === 'regional' || prod === 'suburban' || /\b(RE|RB|S\d+)\b/i.test(linie)) {
            kategorie = 'nahverkehr';
        }
    }

    const gleis = String(
        rawEntry.gleis
        ?? rawEntry.platform
        ?? rawEntry.prognosedPlatform
        ?? rawEntry.plannedPlatform
        ?? '—'
    ).trim() || '—';

    return {
        tripId: String(rawEntry.tripId ?? '').trim(),
        linie,
        fahrtNr,
        richtung,
        destinationId,
        kategorie,
        plannedWhen: String(rawEntry.plannedWhen ?? ''),
        when: String(rawEntry.when ?? ''),
        prognosedWhen: String(rawEntry.prognosedWhen ?? ''),
        gleis,
        cancelled: Boolean(rawEntry.cancelled),
        via: Array.isArray(rawEntry.via) ? rawEntry.via.map(v => String(v)).filter(Boolean) : []
    };
}

function normalizeConnectionsMap(rawMap) {
    const out = {};
    if (!rawMap || typeof rawMap !== 'object') return out;
    for (const [stopId, entry] of Object.entries(rawMap)) {
        if (!stopId || !entry || typeof entry !== 'object') continue;
        const cleanId = String(stopId).trim();
        const rawList = Array.isArray(entry.eintraege) ? entry.eintraege : [];
        const savedAt = toTimestampMs(entry.gespeichertAm ?? entry.zeitstempel?.erstellt) || 0;
        out[cleanId] = {
            bahnhofId: String(entry.bahnhofId || cleanId),
            bahnhof: String(entry.bahnhof || ''),
            bezugsZeit: String(entry.bezugsZeit || ''),
            gespeichertAm: savedAt,
            eintraege: rawList.map(normalizeConnectionEntry).filter(Boolean)
        };
    }
    return out;
}

function createEmptyTrainModel() {
    return {
        suche: {
            fahrtNr: '',
            startBahnhofId: '',
            startBahnhof: '',
            startRl100: '',
            abfahrtZeitGeplant: '',
            zielBahnhofId: '',
            zielBahnhof: '',
            zielRl100: '',
            ankunftZeitGeplant: ''
        },
        verbindung: {
            zugNr: '',
            fahrtNr: '',
            linie: '',
            modus: 'train',
            tripId: '',
            istSev: false,
            istZusatz: false,
            anzahlHalte: 0,
            realtimeDataUpdatedAt: null,
            realtimeUpdatedIso: '',
            hinweise: [],
            halte: [],
            abschnitt: null
        },
        start: { datum: '', zeit: null, zeitGeplant: null, iso: '', bahnhofId: '', bahnhof: '?', rl100: '' },
        ziel: { datum: '', zeit: null, zeitGeplant: null, iso: '', bahnhofId: '', bahnhof: '?', rl100: '' },
        zustieg: { bahnhofId: '', bahnhof: '', zeit: null, iso: '' },
        abstieg: { bahnhofId: '', bahnhof: '', zeit: null, iso: '' },
        zeitstempel: {
            erstellt: 0,
            halte: 0,
            zustiege: 0,
            abstiege: 0
        },
        anschluesse: {}
    };
}

function normalizeEndpoint(srcObj, fallbackObj, halteStop, kind) {
    const isStart = kind === 'start';
    const timeKey = isStart ? 'depTime' : 'arrTime';
    const realTimeKey = isStart ? 'realDepTime' : 'realArrTime';
    const plannedTimeKey = isStart ? 'plannedDepTime' : 'plannedArrTime';
    const isoKey = isStart ? 'depIso' : 'arrIso';

    const base = {
        datum: String(srcObj.datum ?? fallbackObj.datum ?? ''),
        zeit: srcObj.zeit ?? fallbackObj.zeit ?? null,
        zeitGeplant: srcObj.zeitGeplant ?? srcObj.zeit ?? fallbackObj.zeit ?? null,
        iso: String(srcObj.iso ?? fallbackObj.iso ?? ''),
        bahnhofId: String(srcObj.bahnhofId ?? fallbackObj.bahnhofId ?? ''),
        bahnhof: String(srcObj.bahnhof ?? fallbackObj.bahnhof ?? '?'),
        rl100: String(srcObj.rl100 ?? fallbackObj.rl100 ?? '')
    };

    if (!halteStop) return base;

    return {
        datum: String(halteStop.date || base.datum || ''),
        zeit: halteStop[timeKey] || halteStop[realTimeKey] || halteStop[plannedTimeKey] || base.zeit || null,
        zeitGeplant: halteStop[plannedTimeKey] || halteStop[timeKey] || base.zeitGeplant || null,
        iso: String(halteStop[isoKey] || base.iso || ''),
        bahnhofId: String(halteStop.stopId || base.bahnhofId || ''),
        bahnhof: String(halteStop.name || base.bahnhof || '?'),
        rl100: String(halteStop.pl100 || base.rl100 || '')
    };
}

function normalizeLegEndpoint(rawLeg, altLeg, absLeg, endpointFallback, timeField) {
    const src = rawLeg || altLeg || {};
    return {
        bahnhofId: String(src.bahnhofId ?? absLeg?.bahnhofId ?? endpointFallback.bahnhofId).trim(),
        bahnhof: String(src.bahnhof ?? absLeg?.bahnhof ?? endpointFallback.bahnhof).trim(),
        zeit: src.zeit ?? absLeg?.[timeField] ?? endpointFallback.zeit ?? null,
        iso: String(src.iso ?? endpointFallback.iso ?? '')
    };
}

function normalizeVerbindung(raw, vRaw, halteList, fahrtNr) {
    const rtAt = vRaw.realtimeDataUpdatedAt ?? raw.realtimeDataUpdatedAt ?? null;
    return {
        zugNr: String(vRaw.zugNr ?? raw.num ?? '').trim(),
        fahrtNr,
        linie: String(vRaw.linie ?? raw.lineName ?? '').trim(),
        modus: String(vRaw.modus ?? raw.mode ?? (vRaw.istSev ? 'bus' : 'train')),
        tripId: String(vRaw.tripId ?? raw.id ?? ''),
        istSev: Boolean(vRaw.istSev ?? raw.isSev),
        istZusatz: Boolean(vRaw.istZusatz ?? raw.isExtra),
        anzahlHalte: Number(vRaw.anzahlHalte ?? raw.stopCount ?? halteList.length ?? 0) || 0,
        realtimeDataUpdatedAt: rtAt,
        realtimeUpdatedIso: String(vRaw.realtimeUpdatedIso ?? raw.realtimeUpdatedIso ?? formatUnixTimestampIso(rtAt)),
        hinweise: Array.isArray(vRaw.hinweise) ? vRaw.hinweise : (Array.isArray(raw.remarks) ? raw.remarks : []),
        halte: halteList,
        abschnitt: vRaw.abschnitt || null
    };
}

export function normalizeStoredTrain(raw) {
    if (!raw || typeof raw !== 'object') return createEmptyTrainModel();

    const vRaw = raw.verbindung || {};
    const halteList = Array.isArray(vRaw.halte) ? vRaw.halte : [];
    const fahrtNr = String(vRaw.fahrtNr ?? raw.fahrtNr ?? raw.suche?.fahrtNr ?? '').trim();

    const firstStop = halteList.length > 0 ? halteList[0] : null;
    const lastStop = halteList.length > 0 ? halteList[halteList.length - 1] : null;

    const startObj = normalizeEndpoint(
        raw.start || raw.abfahrt || {},
        { datum: raw.depDate, zeit: raw.depTime, iso: raw.depIso, bahnhofId: raw.originId, bahnhof: raw.originAbbr, rl100: raw.originPL100 },
        firstStop,
        'start'
    );

    const zielObj = normalizeEndpoint(
        raw.ziel || raw.ankunft || {},
        { datum: raw.arrDate, zeit: raw.arrTime, iso: raw.arrIso, bahnhofId: raw.destId, bahnhof: raw.destAbbr, rl100: raw.destPL100 },
        lastStop,
        'ziel'
    );

    const sRaw = raw.suche || {};
    const suche = {
        fahrtNr: String(sRaw.fahrtNr ?? fahrtNr).trim(),
        startBahnhofId: String(sRaw.startBahnhofId ?? startObj.bahnhofId).trim(),
        startBahnhof: String(sRaw.startBahnhof ?? startObj.bahnhof).trim(),
        startRl100: String(sRaw.startRl100 ?? startObj.rl100).trim(),
        abfahrtZeitGeplant: String(sRaw.abfahrtZeitGeplant ?? startObj.zeitGeplant ?? startObj.zeit ?? '').trim(),
        zielBahnhofId: String(sRaw.zielBahnhofId ?? zielObj.bahnhofId).trim(),
        zielBahnhof: String(sRaw.zielBahnhof ?? zielObj.bahnhof).trim(),
        zielRl100: String(sRaw.zielRl100 ?? zielObj.rl100).trim(),
        ankunftZeitGeplant: String(sRaw.ankunftZeitGeplant ?? zielObj.zeitGeplant ?? zielObj.zeit ?? '').trim()
    };

    const absZu = vRaw.abschnitt?.zu || null;
    const absAb = vRaw.abschnitt?.ab || null;

    return {
        suche,
        verbindung: normalizeVerbindung(raw, vRaw, halteList, fahrtNr),
        start: startObj,
        ziel: zielObj,
        zustieg: normalizeLegEndpoint(raw.zustieg, raw.einstieg, absZu, startObj, 'abfahrtZeit'),
        abstieg: normalizeLegEndpoint(raw.abstieg, raw.ausstieg, absAb, zielObj, 'ankunftZeit'),
        zeitstempel: normalizeTimestampsObj(raw.zeitstempel),
        anschluesse: normalizeConnectionsMap(raw.anschluesse)
    };
}

function mergeTimestamps(existingTs, incomingTs) {
    const prev = normalizeTimestampsObj(existingTs);
    const next = normalizeTimestampsObj(incomingTs);
    return {
        erstellt: prev.erstellt || next.erstellt || 0,
        halte: next.halte || prev.halte || 0,
        zustiege: next.zustiege || prev.zustiege || 0,
        abstiege: next.abstiege || prev.abstiege || 0
    };
}

export function readStorage() {
    try {
        return JSON.parse(localStorage.getItem(TRAIN_STORAGE_KEY) || '{}');
    } catch (e) {
        return {};
    }
}

export function writeStorage(store) {
    localStorage.setItem(TRAIN_STORAGE_KEY, JSON.stringify(store));
}

export function purgeOldDays(maxDays = getStorageRetentionDays()) {
    const days = Number.isFinite(Number(maxDays)) && Number(maxDays) > 0 ? Number(maxDays) : 30;
    const store = readStorage();
    if (!store || typeof store !== 'object') return 0;

    const todayStr = getLocalTodayIso();
    const todayMs = Date.parse(`${todayStr}T00:00:00`);
    if (Number.isNaN(todayMs)) return 0;

    const cutoffMs = todayMs - (days * 24 * 60 * 60 * 1000);
    let removedCount = 0;

    for (const dateKey of Object.keys(store)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
        const entryMs = Date.parse(`${dateKey}T00:00:00`);
        if (!Number.isNaN(entryMs) && entryMs < cutoffMs) {
            delete store[dateKey];
            removedCount++;
        }
    }

    if (removedCount > 0) {
        writeStorage(store);
        for (const cacheKey of stopsMemoryCache.keys()) {
            const prefixDate = cacheKey.split('__')[0];
            const cacheMs = Date.parse(`${prefixDate}T00:00:00`);
            if (!Number.isNaN(cacheMs) && cacheMs < cutoffMs) {
                stopsMemoryCache.delete(cacheKey);
            }
        }
    }

    return removedCount;
}

export function getDayMap(dateStr, store = readStorage()) {
    const rawDay = store[dateStr];
    const map = {};
    if (!rawDay) return map;

    if (Array.isArray(rawDay)) {
        for (const item of rawDay) {
            const norm = normalizeStoredTrain(item);
            const key = buildTrainKey(norm.verbindung.zugNr, norm.verbindung.fahrtNr, norm.start.zeit);
            if (!map[key]) {
                map[key] = norm;
            } else {
                const prev = map[key];
                norm.zeitstempel = mergeTimestamps(prev.zeitstempel, norm.zeitstempel);
                if ((!norm.verbindung.halte || norm.verbindung.halte.length === 0) && prev.verbindung.halte?.length) {
                    norm.verbindung.halte = prev.verbindung.halte;
                    norm.verbindung.hinweise = prev.verbindung.hinweise;
                    norm.verbindung.realtimeDataUpdatedAt = prev.verbindung.realtimeDataUpdatedAt;
                    norm.verbindung.realtimeUpdatedIso = prev.verbindung.realtimeUpdatedIso;
                    applyTripEndpoints(norm, norm.verbindung.halte);
                }
                if (!Object.keys(norm.anschluesse || {}).length && Object.keys(prev.anschluesse || {}).length) {
                    norm.anschluesse = prev.anschluesse;
                }
                map[key] = norm;
            }
        }
        return map;
    }

    if (typeof rawDay === 'object') {
        for (const [k, item] of Object.entries(rawDay)) {
            const norm = normalizeStoredTrain(item);
            const key = buildTrainKey(norm.verbindung.zugNr, norm.verbindung.fahrtNr, norm.start.zeit) || k;
            map[key] = norm;
        }
    }
    return map;
}

export function saveTrainRecord(dateStr, trainObj, oldKey = null, options = {}) {
    const now = Date.now();
    const norm = normalizeStoredTrain(trainObj);
    if (norm.verbindung.halte?.length) {
        applyTripEndpoints(norm, norm.verbindung.halte);
    }

    const newKey = buildTrainKey(norm.verbindung.zugNr, norm.verbindung.fahrtNr, norm.start.zeit);
    const store = readStorage();
    const dayMap = getDayMap(dateStr, store);

    const lookupKey = (oldKey && Object.prototype.hasOwnProperty.call(dayMap, oldKey))
        ? oldKey
        : (Object.prototype.hasOwnProperty.call(dayMap, newKey) ? newKey : null);

    const prev = lookupKey ? normalizeStoredTrain(dayMap[lookupKey]) : null;

    if (oldKey && oldKey !== newKey && Object.prototype.hasOwnProperty.call(dayMap, oldKey)) {
        delete dayMap[oldKey];
        stopsMemoryCache.delete(`${dateStr}__${oldKey}`);
    }

    if (prev) {
        if ((!norm.verbindung.halte || norm.verbindung.halte.length === 0) && prev.verbindung.halte?.length) {
            norm.verbindung.halte = prev.verbindung.halte;
            if (!norm.verbindung.hinweise?.length) {
                norm.verbindung.hinweise = prev.verbindung.hinweise;
            }
            if (norm.verbindung.realtimeDataUpdatedAt == null) {
                norm.verbindung.realtimeDataUpdatedAt = prev.verbindung.realtimeDataUpdatedAt;
                norm.verbindung.realtimeUpdatedIso = prev.verbindung.realtimeUpdatedIso;
            }
            applyTripEndpoints(norm, norm.verbindung.halte);
        }
        if (!Object.keys(norm.anschluesse || {}).length && Object.keys(prev.anschluesse || {}).length) {
            norm.anschluesse = prev.anschluesse;
        }
        norm.zeitstempel = mergeTimestamps(prev.zeitstempel, norm.zeitstempel);
    }

    norm.zeitstempel = normalizeTimestampsObj(norm.zeitstempel);

    if (!norm.zeitstempel.erstellt && (options.isInitialCreate || !prev)) {
        norm.zeitstempel.erstellt = now;
    }

    if (options.touchHalte || (norm.verbindung.halte?.length && !norm.zeitstempel.halte)) {
        norm.zeitstempel.halte = now;
    }

    const zustiegChanged = prev && (
        prev.zustieg.bahnhofId !== norm.zustieg.bahnhofId ||
        prev.zustieg.bahnhof !== norm.zustieg.bahnhof ||
        prev.zustieg.zeit !== norm.zustieg.zeit
    );
    if (options.touchZustiege || zustiegChanged || ((norm.zustieg.bahnhofId || norm.zustieg.bahnhof || norm.zustieg.zeit) && !norm.zeitstempel.zustiege)) {
        norm.zeitstempel.zustiege = now;
    }

    const abstiegChanged = prev && (
        prev.abstieg.bahnhofId !== norm.abstieg.bahnhofId ||
        prev.abstieg.bahnhof !== norm.abstieg.bahnhof ||
        prev.abstieg.zeit !== norm.abstieg.zeit
    );
    if (options.touchAbstiege || abstiegChanged || ((norm.abstieg.bahnhofId || norm.abstieg.bahnhof || norm.abstieg.zeit) && !norm.zeitstempel.abstiege)) {
        norm.zeitstempel.abstiege = now;
    }

    norm.suche = buildSearchAnchor(
        norm.verbindung.fahrtNr || norm.suche.fahrtNr,
        norm.start,
        norm.ziel,
        norm.start.zeitGeplant || norm.start.zeit,
        norm.ziel.zeitGeplant || norm.ziel.zeit
    );

    dayMap[newKey] = norm;
    store[dateStr] = dayMap;
    writeStorage(store);

    if (norm.verbindung.halte?.length) {
        stopsMemoryCache.set(`${dateStr}__${newKey}`, {
            stopovers: norm.verbindung.halte,
            remarks: norm.verbindung.hinweise || [],
            realtimeDataUpdatedAt: norm.verbindung.realtimeDataUpdatedAt,
            realtimeUpdatedIso: norm.verbindung.realtimeUpdatedIso,
            halteZeitstempel: norm.zeitstempel.halte
        });
    }

    return { key: newKey, train: norm, dayMap };
}

export function saveStopConnections(dateStr, trainKey, stopId, payload) {
    if (!dateStr || !trainKey || !stopId) return null;
    const store = readStorage();
    const dayMap = getDayMap(dateStr, store);
    if (!Object.prototype.hasOwnProperty.call(dayMap, trainKey)) return null;

    const norm = normalizeStoredTrain(dayMap[trainKey]);
    norm.zeitstempel = normalizeTimestampsObj(norm.zeitstempel);

    const cleanStopId = String(stopId).trim();
    const savedAt = toTimestampMs(payload?.gespeichertAm) || Date.now();
    const rawList = Array.isArray(payload?.eintraege) ? payload.eintraege : [];

    norm.anschluesse[cleanStopId] = {
        bahnhofId: cleanStopId,
        bahnhof: String(payload?.bahnhof || ''),
        bezugsZeit: String(payload?.bezugsZeit || ''),
        gespeichertAm: savedAt,
        eintraege: rawList.map(normalizeConnectionEntry).filter(Boolean)
    };

    dayMap[trainKey] = norm;
    store[dateStr] = dayMap;
    writeStorage(store);
    return norm.anschluesse[cleanStopId];
}

export function getSavedStopConnections(dateStr, trainKey, stopId) {
    if (!dateStr || !trainKey || !stopId) return null;
    const dayMap = getDayMap(dateStr);
    const raw = dayMap[trainKey];
    if (!raw) return null;
    const norm = normalizeStoredTrain(raw);
    const entry = norm.anschluesse?.[String(stopId).trim()];
    if (!entry || !Array.isArray(entry.eintraege)) return null;
    return entry;
}

export function deleteTrainRecord(dateStr, trainKey) {
    const store = readStorage();
    const dayMap = getDayMap(dateStr, store);
    if (!Object.prototype.hasOwnProperty.call(dayMap, trainKey)) return { deleted: false, dayMap };

    delete dayMap[trainKey];
    stopsMemoryCache.delete(`${dateStr}__${trainKey}`);

    if (Object.keys(dayMap).length === 0) {
        delete store[dateStr];
    } else {
        store[dateStr] = dayMap;
    }
    writeStorage(store);
    return { deleted: true, dayMap };
}

export function moveTrainRecord(dateStr, index, delta) {
    const store = readStorage();
    const dayMap = getDayMap(dateStr, store);
    const entries = Object.entries(dayMap);
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= entries.length) return dayMap;

    const [moved] = entries.splice(index, 1);
    entries.splice(targetIdx, 0, moved);

    const reordered = {};
    for (const [k, v] of entries) {
        reordered[k] = normalizeStoredTrain(v);
    }
    store[dateStr] = reordered;
    writeStorage(store);
    return reordered;
}

export function parseStopoversList(rawStopovers = [], fallbackDate = '') {
    return (Array.isArray(rawStopovers) ? rawStopovers : []).map(st => {
        const stopObj = st?.stop || null;
        const name = shortStationName(stopObj?.name);
        const pl100 = resolveRl100(stopObj, name);
        const stopId = resolveStopId(stopObj, name, pl100);

        const plannedArrIso = st?.plannedArrival || '';
        const realArrIso = st?.arrival || '';
        const plannedDepIso = st?.plannedDeparture || '';
        const realDepIso = st?.departure || '';

        const arrIso = realArrIso || plannedArrIso || '';
        const depIso = realDepIso || plannedDepIso || '';

        const plannedArrPlatform = String(st?.plannedArrivalPlatform || '').trim();
        const realArrPlatform = String(st?.arrivalPlatform || '').trim();
        const plannedDepPlatform = String(st?.plannedDeparturePlatform || '').trim();
        const realDepPlatform = String(st?.departurePlatform || '').trim();

        const platform = realDepPlatform || realArrPlatform || plannedDepPlatform || plannedArrPlatform || '';

        const remarks = Array.isArray(st?.remarks)
            ? st.remarks.map(r => ({
                type: String(r?.type || 'hint'),
                code: String(r?.code || ''),
                summary: String(r?.summary || ''),
                text: String(r?.text || '')
            })).filter(r => r.text || r.summary)
            : [];

        return {
            stopId,
            name,
            pl100,
            platform,
            plannedArrPlatform,
            realArrPlatform,
            plannedDepPlatform,
            realDepPlatform,
            remarks,
            cancelled: Boolean(st?.cancelled),
            arrIso,
            depIso,
            plannedArrTime: plannedArrIso ? hhmmFromIso(plannedArrIso) : null,
            realArrTime: realArrIso ? hhmmFromIso(realArrIso) : null,
            plannedDepTime: plannedDepIso ? hhmmFromIso(plannedDepIso) : null,
            realDepTime: realDepIso ? hhmmFromIso(realDepIso) : null,
            arrTime: arrIso ? hhmmFromIso(arrIso) : null,
            depTime: depIso ? hhmmFromIso(depIso) : null,
            date: datePartFromIso(depIso || arrIso) || fallbackDate
        };
    });
}

function findMatchingDeparture(departures, suche) {
    const list = Array.isArray(departures) ? departures.filter(d => d && d.tripId) : [];
    if (list.length === 0) return null;

    const targetFahrtNr = String(suche?.fahrtNr || '').trim();
    const targetDepTime = String(suche?.abfahrtZeitGeplant || '').trim();
    const targetZielId = String(suche?.zielBahnhofId || '').trim();
    const targetZielName = normalizeStationKey(suche?.zielBahnhof || '');

    const scored = list.map(dep => {
        let score = 0;
        const depFahrtNr = String(dep.line?.fahrtNr || '').trim();
        const depPlannedTime = hhmmFromIso(dep.plannedWhen);
        const depWhenTime = hhmmFromIso(dep.when);
        const depDestId = String(dep.destination?.id || '').trim();
        const depDirNorm = normalizeStationKey(dep.direction || dep.destination?.name || '');

        if (targetFahrtNr && depFahrtNr === targetFahrtNr) score += 100;
        if (targetDepTime && depPlannedTime === targetDepTime) score += 60;
        if (targetDepTime && depWhenTime === targetDepTime) score += 30;
        if (targetZielId && depDestId === targetZielId) score += 40;
        if (targetZielName && depDirNorm && (depDirNorm.includes(targetZielName) || targetZielName.includes(depDirNorm))) score += 20;

        return { dep, score };
    }).sort((a, b) => b.score - a.score);

    return scored[0]?.score > 0 ? scored[0].dep : null;
}

export async function loadStopoversForTrain(dateStr, trainKey, trainObj, language = 'de', forceRefresh = false) {
    await loadSettings();
    const maxAgeSec = getRealtimeAgeLimitSec();
    const norm = normalizeStoredTrain(trainObj);
    const key = trainKey || buildTrainKey(norm.verbindung.zugNr, norm.verbindung.fahrtNr, norm.start.zeit);
    const cacheId = `${dateStr}__${key}`;
    const halteAgeSec = norm.zeitstempel?.halte ? (Date.now() - norm.zeitstempel.halte) / 1000 : Infinity;

    if (!forceRefresh && halteAgeSec <= maxAgeSec) {
        if (stopsMemoryCache.has(cacheId) && stopsMemoryCache.get(cacheId).stopovers.length > 0) {
            return stopsMemoryCache.get(cacheId);
        }
        if (Array.isArray(norm.verbindung.halte) && norm.verbindung.halte.length > 0) {
            const cachedObj = {
                stopovers: norm.verbindung.halte,
                remarks: norm.verbindung.hinweise || [],
                realtimeDataUpdatedAt: norm.verbindung.realtimeDataUpdatedAt ?? null,
                realtimeUpdatedIso: norm.verbindung.realtimeUpdatedIso || formatUnixTimestampIso(norm.verbindung.realtimeDataUpdatedAt)
            };
            stopsMemoryCache.set(cacheId, cachedObj);
            return cachedObj;
        }
    }

    const suche = norm.suche || {};
    const directTripId = String(norm.verbindung.tripId || '').trim();
    let chosenTrip = null;

    if (directTripId) {
        try {
            chosenTrip = await fetchTripDetails(directTripId, language);
        } catch (e) {
            chosenTrip = null;
        }
    }

    if (!chosenTrip) {
        const searchStartId = suche.startBahnhofId || norm.start.bahnhofId || resolveStopId(null, suche.startBahnhof || norm.start.bahnhof, suche.startRl100 || norm.start.rl100);
        const searchDepTime = suche.abfahrtZeitGeplant || norm.start.zeitGeplant || norm.start.zeit;

        if (!searchStartId) {
            throw new Error('Keine Startbahnhofs-ID für Zwischenhalt-Suche gefunden');
        }

        const departures = await fetchStopDepartures(searchStartId, dateStr, searchDepTime, language);
        const bestDep = findMatchingDeparture(departures, suche);
        if (!bestDep || !bestDep.tripId) {
            throw new Error('Keine passende Verbindung in den Abfahrten gefunden');
        }

        chosenTrip = await fetchTripDetails(String(bestDep.tripId), language);
    }

    const parsedStops = parseStopoversList(chosenTrip?.stopovers || [], dateStr);
    const tripRemarks = Array.isArray(chosenTrip?.remarks) ? chosenTrip.remarks : [];
    const rtUpdatedAt = chosenTrip?.realtimeDataUpdatedAt ?? null;
    const rtUpdatedIso = formatUnixTimestampIso(rtUpdatedAt);
    const fetchedAtMs = Date.now();

    const resultPayload = {
        stopovers: parsedStops,
        remarks: tripRemarks,
        realtimeDataUpdatedAt: rtUpdatedAt,
        realtimeUpdatedIso: rtUpdatedIso,
        halteZeitstempel: fetchedAtMs
    };
    stopsMemoryCache.set(cacheId, resultPayload);

    const store = readStorage();
    const dayMap = getDayMap(dateStr, store);
    if (key && Object.prototype.hasOwnProperty.call(dayMap, key)) {
        const updated = normalizeStoredTrain(dayMap[key]);
        if (chosenTrip?.id) updated.verbindung.tripId = String(chosenTrip.id);
        if (chosenTrip?.line?.fahrtNr) {
            updated.verbindung.fahrtNr = String(chosenTrip.line.fahrtNr).trim();
        }
        updated.verbindung.halte = parsedStops;
        updated.verbindung.anzahlHalte = parsedStops.length;
        updated.verbindung.hinweise = tripRemarks;
        updated.verbindung.realtimeDataUpdatedAt = rtUpdatedAt;
        updated.verbindung.realtimeUpdatedIso = rtUpdatedIso;

        applyTripEndpoints(updated, parsedStops);

        updated.zeitstempel = normalizeTimestampsObj(updated.zeitstempel);
        updated.zeitstempel.halte = fetchedAtMs;
        if (updated.zustieg.bahnhofId || updated.zustieg.bahnhof || updated.zustieg.zeit) {
            updated.zeitstempel.zustiege = fetchedAtMs;
        }
        if (updated.abstieg.bahnhofId || updated.abstieg.bahnhof || updated.abstieg.zeit) {
            updated.zeitstempel.abstiege = fetchedAtMs;
        }

        const finalKey = buildTrainKey(updated.verbindung.zugNr, updated.verbindung.fahrtNr, updated.start.zeit);
        if (finalKey !== key) delete dayMap[key];
        dayMap[finalKey] = updated;
        store[dateStr] = dayMap;
        writeStorage(store);
    }

    return resultPayload;
}

export async function getFullTripView(dateStr, trainKey, language = 'de', forceRefresh = false) {
    await loadSettings();
    const maxAgeSec = getRealtimeAgeLimitSec();
    const dayMap = getDayMap(dateStr);
    const raw = dayMap[trainKey];
    if (!raw) return null;

    const norm = normalizeStoredTrain(raw);
    let loaded = await loadStopoversForTrain(dateStr, trainKey, norm, language, forceRefresh);

    const updatedNorm = normalizeStoredTrain(getDayMap(dateStr)[trainKey] || norm);
    const halteStale = !updatedNorm.zeitstempel?.halte || ((Date.now() - updatedNorm.zeitstempel.halte) / 1000) > maxAgeSec;
    if (!forceRefresh && (halteStale || isRealtimeStale(loaded.realtimeDataUpdatedAt, maxAgeSec))) {
        try {
            loaded = await loadStopoversForTrain(dateStr, trainKey, updatedNorm, language, true);
        } catch (e) {
            console.warn('Automatisches Nachladen fehlgeschlagen, nutze vorhandene Daten:', e);
        }
    }

    const finalNorm = normalizeStoredTrain(getDayMap(dateStr)[trainKey] || updatedNorm);
    const stops = loaded.stopovers || [];
    const firstStop = stops.length > 0 ? stops[0] : null;
    const lastStop = stops.length > 0 ? stops[stops.length - 1] : null;

    const originName = firstStop?.name || finalNorm.start.bahnhof || '?';
    const depTime = firstStop?.depTime || firstStop?.realDepTime || firstStop?.plannedDepTime || finalNorm.start.zeit || '--:--';
    const depPlatform = firstStop?.platform || '';

    const destName = lastStop?.name || finalNorm.ziel.bahnhof || '?';
    const destId = lastStop?.stopId || finalNorm.ziel.bahnhofId || resolveStopId(null, destName, lastStop?.pl100 || finalNorm.ziel.rl100);
    const arrIso = lastStop?.arrIso || finalNorm.ziel.iso || '';
    const arrTime = lastStop?.arrTime || lastStop?.realArrTime || lastStop?.plannedArrTime || finalNorm.ziel.zeit || '--:--';
    const arrPlatform = lastStop?.platform || '';

    return {
        key: trainKey,
        dateStr,
        suche: finalNorm.suche,
        zustieg: finalNorm.zustieg,
        abstieg: finalNorm.abstieg,
        zeitstempel: finalNorm.zeitstempel,
        zugNr: finalNorm.verbindung.zugNr,
        fahrtNr: finalNorm.verbindung.fahrtNr,
        linie: finalNorm.verbindung.linie || finalNorm.verbindung.zugNr,
        istSev: Boolean(finalNorm.verbindung.istSev),
        realtimeDataUpdatedAt: loaded.realtimeDataUpdatedAt,
        remarks: loaded.remarks || finalNorm.verbindung.hinweise || [],
        stopovers: stops,
        origin: {
            name: originName,
            depTime,
            platform: depPlatform
        },
        destination: {
            stopId: destId,
            name: destName,
            arrIso,
            arrTime,
            platform: arrPlatform
        }
    };
}