import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
    createCacheStore,
    createInFlight,
    createUrlPolicy,
    hashSessionId,
    restoreSessionIds,
    sanitizeForCache,
} from '../extension/background-utils.mjs';

const manifest = {
    content_scripts: [
        { matches: ['*://*.bmo.com/*', '*://*.discover.com/*'] },
    ],
    host_permissions: [
        '*://*.s3.amazonaws.com/*',
    ],
};

describe('background URL policy', () => {
    const policy = createUrlPolicy(manifest);

    it('accepts supported bank pages by hostname', () => {
        assert.equal(policy.isSupportedUrl('https://www1.bmo.com/banking/digital/accounts'), true);
        assert.equal(policy.isSupportedUrl('https://card.discover.com/statements'), true);
        assert.equal(policy.isSupportedUrl('https://evil-bmo.com.example.com/'), false);
        assert.equal(policy.isSupportedUrl('http://www1.bmo.com/'), false);
    });

    it('allows only manifest-covered HTTPS fetch destinations', () => {
        assert.equal(policy.isAllowedFetchUrl('https://card.discover.com/api/statements'), true);
        assert.equal(policy.isAllowedFetchUrl('https://bucket.s3.amazonaws.com/statement.pdf'), true);
        assert.equal(policy.isAllowedFetchUrl('https://evil.example.com/'), false);
        assert.equal(policy.isAllowedFetchUrl('http://card.discover.com/'), false);
    });

    it('accepts fetch senders only from supported bank pages in this extension', () => {
        assert.equal(policy.isTrustedContentScriptSender(
            { id: 'extension-id', url: 'https://www1.bmo.com/' },
            'extension-id'
        ), true);
        assert.equal(policy.isTrustedContentScriptSender(
            { id: 'other-extension', url: 'https://www1.bmo.com/' },
            'extension-id'
        ), false);
        assert.equal(policy.isTrustedContentScriptSender(
            { id: 'extension-id', url: 'https://evil.example.com/' },
            'extension-id'
        ), false);
    });
});

describe('session-safe caching', () => {
    it('hashes session tokens into cache key material', async () => {
        const hash = await hashSessionId('synthetic-session-token');
        assert.equal(hash.length, 16);
        assert.equal(hash, await hashSessionId('synthetic-session-token'));
        assert.equal(hash.includes('synthetic'), false);
        assert.notEqual(hash, await hashSessionId('another-token'));
    });

    it('removes and restores nested session tokens', () => {
        const accounts = [{
            profile: { sessionId: 'secret-token', profileId: 'profile-1', profileName: 'Test' },
            accountId: 'BA:0',
        }];
        const statements = [{
            statementId: 'statement-1',
            account: accounts[0],
        }];

        const cleanAccounts = sanitizeForCache(accounts);
        const cleanStatements = sanitizeForCache(statements);

        assert.equal(JSON.stringify(cleanAccounts).includes('secret-token'), false);
        assert.equal(JSON.stringify(cleanStatements).includes('secret-token'), false);
        assert.equal(cleanAccounts[0].profile.sessionId, '');
        assert.equal(cleanStatements[0].account.profile.sessionId, '');

        assert.equal(restoreSessionIds(cleanAccounts, 'fresh-token')[0].profile.sessionId, 'fresh-token');
        assert.equal(
            restoreSessionIds(cleanStatements, 'fresh-token')[0].account.profile.sessionId,
            'fresh-token'
        );
        assert.equal(accounts[0].profile.sessionId, 'secret-token');
    });

    it('stores sanitized data and expires old entries', async () => {
        /** @type {Map<string, { data: unknown, timestamp: number }>} */
        const backing = new Map();
        const storage = {
            async get(key) {
                return backing.has(key) ? { [key]: backing.get(key) } : {};
            },
            async set(items) {
                for (const [key, value] of Object.entries(items)) {
                    backing.set(key, /** @type {any} */ (value));
                }
            },
            async remove(key) {
                backing.delete(key);
            },
            async clear() {
                backing.clear();
            },
        };
        const cache = createCacheStore(storage);
        const payload = [{ profile: { sessionId: 'do-not-persist' } }];

        await cache.set('cached_test', payload);
        assert.equal(JSON.stringify(backing.get('cached_test')).includes('do-not-persist'), false);
        assert.deepEqual(await cache.get('cached_test'), [{ profile: { sessionId: '' } }]);

        const entry = backing.get('cached_test');
        if (entry) entry.timestamp = Date.now() - 16 * 60 * 1000;
        assert.equal(await cache.get('cached_test'), null);
        assert.equal(backing.has('cached_test'), false);
    });
});

describe('in-flight deduplication', () => {
    it('shares one promise for concurrent work and clears it afterwards', async () => {
        const flight = createInFlight();
        /** @type {(value: string) => void} */
        let resolveFirst = () => {};
        const first = flight.run('key', () => new Promise(resolve => {
            resolveFirst = resolve;
        }));
        const second = flight.run('key', async () => 'second call');

        assert.equal(second, first);
        assert.equal(flight.has('key'), true);

        await new Promise(resolve => setTimeout(resolve, 0));
        resolveFirst('first call');
        assert.equal(await first, 'first call');

        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(flight.has('key'), false);
    });

    it('clears failed work as well', async () => {
        const flight = createInFlight();
        await assert.rejects(flight.run('key', async () => {
            throw new Error('failed');
        }), /failed/);

        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(flight.has('key'), false);
    });
});
