export const SETTINGS_URL = 'include/parameter/settings.json';

export const DEFAULT_SETTINGS = Object.freeze({
    cache: Object.freeze({
        maxRealtimeAgeSec: 180,
        maxStorageDays: 30
    }),
    api: Object.freeze({
        timeoutMs: 10000,
        defaultDurationMin: 90,
        defaultResults: 40,
        tripSearchDurationMin: 45,
        tripSearchResults: 30
    }),
    connections: Object.freeze({
        duration: 90,
        results: 40,
        maxVisibleConnections: 20,
        preloadTopConnections: 3,
        windowMinutes: 30,
        maxDisplayConnections: 3,
        filters: Object.freeze({
            fernverkehr: true,
            nahverkehr: true,
            oepnv: false
        })
    }),
    trips: Object.freeze({
        maxVisibleResults: 25
    }),
    delay: Object.freeze({
        greenMax: 3,
        yellowMax: 9
    }),
    transfer: Object.freeze({
        criticalMax: 3,
        reachableMax: 9
    })
});

let cachedSettings = null;
let pendingSettingsPromise = null;

function stripComments(obj) {
    if (!obj || typeof obj !== 'object') return {};
    const clean = {};
    for (const [key, val] of Object.entries(obj)) {
        if (key.startsWith('_')) continue;
        clean[key] = val;
    }
    return clean;
}

function mergeSettings(raw) {
    const src = stripComments(raw);
    const rawConn = stripComments(src.connections);
    const rawFilters = stripComments(rawConn.filters);

    return {
        cache: {
            ...DEFAULT_SETTINGS.cache,
            ...stripComments(src.cache)
        },
        api: {
            ...DEFAULT_SETTINGS.api,
            ...stripComments(src.api)
        },
        connections: {
            ...DEFAULT_SETTINGS.connections,
            ...rawConn,
            filters: {
                ...DEFAULT_SETTINGS.connections.filters,
                ...rawFilters
            }
        },
        trips: {
            ...DEFAULT_SETTINGS.trips,
            ...stripComments(src.trips)
        },
        delay: {
            ...DEFAULT_SETTINGS.delay,
            ...stripComments(src.delay)
        },
        transfer: {
            ...DEFAULT_SETTINGS.transfer,
            ...stripComments(src.transfer)
        }
    };
}

export async function loadSettings(url = SETTINGS_URL) {
    if (cachedSettings) return cachedSettings;
    if (pendingSettingsPromise) return pendingSettingsPromise;

    pendingSettingsPromise = (async () => {
        try {
            const res = await fetch(url, { cache: 'no-store' });
            if (!res.ok) {
                cachedSettings = mergeSettings(null);
                return cachedSettings;
            }
            const data = await res.json();
            cachedSettings = mergeSettings(data);
            return cachedSettings;
        } catch (err) {
            console.warn('Konnte settings.json nicht laden, nutze Standardwerte:', err);
            cachedSettings = mergeSettings(null);
            return cachedSettings;
        } finally {
            pendingSettingsPromise = null;
        }
    })();

    return pendingSettingsPromise;
}

export function getSettings() {
    return cachedSettings || mergeSettings(null);
}