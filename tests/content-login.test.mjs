/**
 * Tests for the shared signed-in check used by every bank module.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AuthRequiredError } from '../shared/errors.mjs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

// The content script is injected as a classic script in some browsers, so it
// cannot export helpers itself. Test a transformed copy that omits only the
// runtime listener registration and exports the pure login checks.
const source = await readFile(join(projectRoot, 'extension', 'content.mjs'), 'utf8');
const listener = 'chrome.runtime.onMessage.addListener(handleMessage);';
assert.ok(source.includes(listener), 'Expected the content script listener to be present');
const testableSource = `${source.replace(listener, '')}\nexport { checkLogin, isAuthError };\n`;
const { checkLogin, isAuthError } = await import(
    `data:text/javascript;base64,${Buffer.from(testableSource).toString('base64')}`
);

function makeBank(overrides = {}) {
    return {
        bankId: 'test_bank',
        bankName: 'Test Bank',
        getSessionId: () => 'session-id',
        getProfile: async () => ({}),
        ...overrides,
    };
}

function assertAuthRequired(promise) {
    return assert.rejects(
        promise,
        error => {
            assert.equal(error.name, 'AuthRequiredError');
            assert.equal(error.code, 'AUTH_REQUIRED');
            assert.equal(error.bankId, 'test_bank');
            assert.equal(error.message, 'Sign in to Test Bank to load your documents.');
            assert.equal(error.loginUrl, undefined);
            return true;
        },
    );
}

describe('Shared bank login check', () => {
    it('recognizes structured and plain sign-in errors', () => {
        assert.equal(isAuthError(new AuthRequiredError('Nope', { bankId: 'bmo' })), true);
        assert.equal(
            isAuthError(new Error('No authorization token found. Please ensure you are logged in to Wealthsimple.')),
            true,
        );
        assert.equal(isAuthError(new Error('Session ID is required')), true);
        assert.equal(isAuthError(new Error('Failed to fetch')), false);
    });

    it('asks the bank module for its session', async () => {
        let profileSessionId;
        const bank = makeBank({
            getProfile: async sessionId => {
                profileSessionId = sessionId;
                return {};
            },
        });

        await checkLogin(bank);
        assert.equal(profileSessionId, 'session-id');
    });

    it('reports auth required when a bank module cannot read a session', async () => {
        const bank = makeBank({
            getSessionId: () => {
                throw new Error('No authorization token found. Please ensure you are logged in to Wealthsimple.');
            },
        });

        await assertAuthRequired(checkLogin(bank));
    });

    it('reports auth required for empty or placeholder session ids', async () => {
        const empty = makeBank({ getSessionId: () => '' });
        const placeholder = makeBank({ getSessionId: () => '   ' });

        await assertAuthRequired(checkLogin(empty));
        await assertAuthRequired(checkLogin(placeholder));
    });

    it('verifies the profile so a stale cookie is not treated as a login', async () => {
        const bank = makeBank({
            getSessionId: () => 'stale-xsrf-token',
            getProfile: async () => {
                throw new AuthRequiredError('Sign in to Test Bank online banking.', { bankId: 'test_bank' });
            },
        });

        await assertAuthRequired(checkLogin(bank));
    });

    it('reports auth required for an unauthorized profile response', async () => {
        const bank = makeBank({
            getProfile: async () => {
                throw new Error('Failed to retrieve profile: HTTP 401');
            },
        });

        await assertAuthRequired(checkLogin(bank));
    });

    it('keeps unrelated profile failures visible as errors', async () => {
        const bank = makeBank({
            getProfile: async () => {
                throw new Error('Failed to fetch');
            },
        });

        await assert.rejects(checkLogin(bank), /Failed to fetch/);
    });
});
