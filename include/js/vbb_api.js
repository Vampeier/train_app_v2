import { loadSettings, getSettings } from './settings.js';
import { buildDynamicIsoTimestamp } from './date_utils.js';

export const VBB_BASE_URL = 'https://v6.vbb.transport.rest';

async function fetchJsonWithTimeout(url, timeoutMs) {
    await loadSettings();
    const effectiveTimeout = Number.isFinite(Number(timeoutMs))
        ? Number(timeoutMs)
        : getSettings().api.timeoutMs;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    try {
        const res = await fetch(url, {
            signal: controller.signal,
            headers: { 'Accept': 'application/json' }
        });

        if (!res.ok) {
            if (res.status === 502 || res.status === 503 || res.status === 504) {
                throw new Error(`VBB-API vorübergehend nicht erreichbar (HTTP ${res.status})`);
            }
            if (res.status === 429) {
                throw new Error('Zu viele Anfragen an die VBB-API (HTTP 429 Rate-Limit)');
            }
            throw new Error(`HTTP ${res.status} (${res.statusText || 'Fehler'})`);
        }

        return await res.json();
    } catch (err) {
        if (err?.name === 'AbortError') {
            throw new Error(`Zeitüberschreitung (${Math.round(effectiveTimeout / 1000)} Sek.) bei VBB-API`);
        }
        if (err instanceof TypeError && /fetch/i.test(String(err.message || ''))) {
            throw new Error('Netzwerk- oder CORS-Fehler bei VBB-API');
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

export function buildTripsUrl(params = {}) {
    const url = new URL(`${VBB_BASE_URL}/trips`);
    const sp = url.searchParams;

    if (params.query) sp.set('query', params.query);
    if (params.lineName) sp.set('lineName', params.lineName);
    if (params.currentlyStoppingAt) sp.set('currentlyStoppingAt', params.currentlyStoppingAt);
    if (params.operatorNames) sp.set('operatorNames', params.operatorNames);
    if (params.when) sp.set('when', params.when);
    if (params.fromWhen) sp.set('fromWhen', params.fromWhen);
    if (params.untilWhen) sp.set('untilWhen', params.untilWhen);

    const flags = params.flags || {};
    for (const [k, v] of Object.entries(flags)) {
        if (v !== undefined && v !== null) sp.set(k, String(Boolean(v)));
    }

    const products = params.products || {};
    for (const [k, v] of Object.entries(products)) {
        if (v !== undefined && v !== null) sp.set(k, String(Boolean(v)));
    }

    sp.set('language', params.language || 'de');
    return url.toString();
}

export async function fetchTrips(params = {}) {
    const data = await fetchJsonWithTimeout(buildTripsUrl(params));
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.trips)) return data.trips;
    return [];
}

export async function fetchTripDetails(tripId, language = 'de', stopovers = true, remarks = true) {
    if (!tripId) throw new Error('Keine tripId übergeben');
    const url = new URL(`${VBB_BASE_URL}/trips/${encodeURIComponent(tripId)}`);
    url.searchParams.set('stopovers', String(Boolean(stopovers)));
    url.searchParams.set('remarks', String(Boolean(remarks)));
    url.searchParams.set('polyline', 'false');
    url.searchParams.set('language', language || 'de');

    const data = await fetchJsonWithTimeout(url.toString());
    return data?.trip || data;
}

export async function fetchStopDeparturesFrom(stopId, whenIso, options = {}) {
    if (!stopId) throw new Error('Keine Haltestellen-ID übergeben');
    const cfg = await loadSettings();
    const url = new URL(`${VBB_BASE_URL}/stops/${encodeURIComponent(stopId)}/departures`);
    const sp = url.searchParams;

    if (whenIso) sp.set('when', whenIso);
    sp.set('duration', String(options.duration ?? cfg.api.defaultDurationMin));
    sp.set('results', String(options.results ?? cfg.api.defaultResults));
    sp.set('stopovers', String(Boolean(options.stopovers ?? false)));
    sp.set('subStops', String(Boolean(options.subStops ?? false)));
    sp.set('entrances', String(Boolean(options.entrances ?? false)));
    sp.set('linesOfStops', String(Boolean(options.linesOfStops ?? false)));
    sp.set('remarks', String(Boolean(options.remarks ?? true)));
    sp.set('pretty', 'false');

    const products = options.products || {
        nationalExpress: true,
        national: true,
        regional: true,
        bus: true,
        suburban: true,
        subway: true,
        tram: true,
        ferry: true,
        express: true
    };
    for (const [k, v] of Object.entries(products)) {
        sp.set(k, String(Boolean(v)));
    }

    sp.set('language', options.language || 'de');

    const data = await fetchJsonWithTimeout(url.toString());
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.departures)) return data.departures;
    return [];
}

export async function fetchStopDepartures(stopId, dateStr, timeStr, language = 'de') {
    const cfg = await loadSettings();
    const cleanTime = /^\d{2}:\d{2}$/.test(String(timeStr || '')) ? `${timeStr}:00` : '00:00:00';
    const whenIso = buildDynamicIsoTimestamp(dateStr, cleanTime);
    return fetchStopDeparturesFrom(stopId, whenIso, {
        duration: cfg.api.tripSearchDurationMin,
        results: cfg.api.tripSearchResults,
        language
    });
}