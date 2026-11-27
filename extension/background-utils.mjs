/**
 * Shared helpers for the background service worker. Keeping these pure and
 * testable makes the message handler itself small and predictable.
 *
 * @typedef {import('./extension.type').RequestFetchMessage} RequestFetchMessage
 */

/** @typedef {{ content_scripts?: Array<{ matches?: string[] }>, host_permissions?: string[] }} ManifestShape */

export const CACHE_TTL = 15 * 60 * 1000;
export const PREFETCH_LIMIT = 3;

/**
 * Parse a URL without throwing.
 * @param {string} value
 * @returns {URL | null}
 */
function parseUrl(value) {
    try {
        return new URL(value);
    } catch {
        return null;
    }
}

/**
 * Match a Chrome match pattern against a URL. Paths are intentionally not
 * enforced: the extension only uses origin-level permissions.
 * @param {string} pattern
 * @param {URL} url
 * @returns {boolean}
 */
function matchesPattern(pattern, url) {
    const parts = /^([^:]+):\/\/([^/]+)(\/.*)?$/.exec(pattern);
    if (!parts) return false;

    const scheme = parts[1];
    const hostPattern = parts[2].toLowerCase();

    if (scheme !== '*' && scheme !== url.protocol.slice(0, -1)) {
        return false;
    }

    if (hostPattern === '*') return true;

    const host = url.hostname.toLowerCase();
    const suffix = hostPattern.replace(/^\*\./, '');
    return host === suffix || host.endsWith(`.${suffix}`);
}

/**
 * Build URL and sender policies from the installed manifest.
 * @param {ManifestShape} manifest
 */
export function createUrlPolicy(manifest) {
    /** @type {string[]} */
    const contentPatterns = (manifest.content_scripts || [])
        .flatMap(script => script.matches || []);
    /** @type {string[]} */
    const fetchPatterns = [
        ...contentPatterns,
        ...(manifest.host_permissions || []),
    ];

    return {
        /**
         * Whether a tab URL is one of the supported bank sites.
         * @param {string | undefined} value
         */
        isSupportedUrl(value) {
            if (!value) return false;
            const url = parseUrl(value);
            if (!url || url.protocol !== 'https:') return false;
            return contentPatterns.some(pattern => matchesPattern(pattern, url));
        },

        /**
         * Whether a background fetch target is allowed by the manifest.
         * @param {string} value
         */
        isAllowedFetchUrl(value) {
            const url = parseUrl(value);
            if (!url || url.protocol !== 'https:') return false;
            return fetchPatterns.some(pattern => matchesPattern(pattern, url));
        },

        /**
         * Only accept fetch requests from our own injected content scripts.
         * @param {chrome.runtime.MessageSender} sender
         * @param {string} extensionId
         */
        isTrustedContentScriptSender(sender, extensionId) {
            return sender.id === extensionId &&
                typeof sender.url === 'string' &&
                this.isSupportedUrl(sender.url);
        },
    };
}

/**
 * Hash a session token for use as a cache key. The token itself must never be
 * persisted, even temporarily.
 * @param {string} sessionId
 * @returns {Promise<string>}
 */
export async function hashSessionId(sessionId) {
    const bytes = new TextEncoder().encode(sessionId);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0'))
        .join('')
        .slice(0, 16);
}

/**
 * Walk an object graph, visiting every plain object or array.
 * @param {unknown} value
 * @param {(node: Record<string, unknown>) => void} visit
 */
function walk(value, visit) {
    if (Array.isArray(value)) {
        value.forEach(item => walk(item, visit));
        return;
    }

    if (value && typeof value === 'object') {
        const node = /** @type {Record<string, unknown>} */ (value);
        visit(node);
        Object.values(node).forEach(item => walk(item, visit));
    }
}

/**
 * Remove session tokens from data before writing it to session storage.
 * @template T
 * @param {T} data
 * @returns {T}
 */
export function sanitizeForCache(data) {
    const clone = structuredClone(data);
    walk(clone, node => {
        const profile = node.profile;
        if (profile && typeof profile === 'object' && 'sessionId' in profile) {
            /** @type {{ sessionId?: string }} */ (profile).sessionId = '';
        }
    });
    return clone;
}

/**
 * Restore a live session token into cached accounts and statements.
 * @template T
 * @param {T} data
 * @param {string} sessionId
 * @returns {T}
 */
export function restoreSessionIds(data, sessionId) {
    walk(data, node => {
        const profile = node.profile;
        if (profile && typeof profile === 'object' && 'sessionId' in profile) {
            /** @type {{ sessionId?: string }} */ (profile).sessionId = sessionId;
        }
    });
    return data;
}

/**
 * Coalesce concurrent work for the same cache key.
 * @returns {{ has(key: string): boolean, run: <T>(key: string, task: () => Promise<T>) => Promise<T> }}
 */
export function createInFlight() {
    /** @type {Map<string, Promise<unknown>>} */
    const pending = new Map();

    return {
        has(key) {
            return pending.has(key);
        },

        run(key, task) {
            const existing = pending.get(key);
            if (existing) {
                return /** @type {Promise<any>} */ (existing);
            }

            const promise = Promise.resolve().then(task);
            pending.set(key, promise);

            const cleanup = () => {
                if (pending.get(key) === promise) pending.delete(key);
            };
            promise.then(cleanup, cleanup);

            return promise;
        },
    };
}

/**
 * Thin wrapper around session storage with TTL support.
 * @param {{
 *   get: (key: string) => Promise<Record<string, unknown>>,
 *   set: (items: Record<string, unknown>) => Promise<void>,
 *   remove: (key: string) => Promise<void>,
 *   clear: () => Promise<void>
 * }} [storage]
 */
export function createCacheStore(storage = chrome.storage.session) {
    return {
        /**
         * @template T
         * @param {string} key
         * @returns {Promise<T | null>}
         */
        async get(key) {
            try {
                const result = await storage.get(key);
                const cached = /** @type {{ data: T, timestamp: number } | undefined} */ (result[key]);
                if (!cached) return null;

                if (Date.now() - cached.timestamp > CACHE_TTL) {
                    await storage.remove(key);
                    return null;
                }

                return cached.data;
            } catch (error) {
                console.error('Cache read error:', error);
                return null;
            }
        },

        /**
         * @template T
         * @param {string} key
         * @param {T} data
         * @returns {Promise<void>}
         */
        async set(key, data) {
            try {
                await storage.set({
                    [key]: { data: sanitizeForCache(data), timestamp: Date.now() },
                });
            } catch (error) {
                console.error('Cache write error:', error);
            }
        },

        /**
         * @returns {Promise<void>}
         */
        async clear() {
            await storage.clear();
        },
    };
}
