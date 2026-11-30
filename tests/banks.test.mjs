/**
 * Tests for the bank picker shown when the popup is opened outside a bank page.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { BANKS, getBankLink, getSignInUrl } from '../extension/banks.mjs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * @returns {Promise<Array<{ file: string, module: any }>>}
 */
async function loadBankModules() {
    const files = (await readdir(join(projectRoot, 'bank'))).filter(file => file.endsWith('.mjs'));
    return Promise.all(files.map(async file => ({
        file,
        module: await import(pathToFileURL(join(projectRoot, 'bank', file)).href),
    })));
}

describe('Bank picker links', () => {
    it('covers every supported bank with its display name and a secure sign-in URL', async () => {
        const links = new Map(BANKS.map(bank => [bank.bankId, bank]));
        const modules = await loadBankModules();

        assert.ok(modules.length > 0, 'Expected at least one bank module');
        assert.equal(links.size, modules.length, 'Expected one picker link per bank module');

        for (const { file, module } of modules) {
            const link = links.get(module.bankId);
            assert.ok(link, `${file}: no sign-in link for ${module.bankId}`);
            assert.equal(link.name, module.bankName, `${file}: picker name does not match bankName`);
            assert.ok(link.loginUrl.startsWith('https://'), `${file}: sign-in URL must use HTTPS`);
            assert.doesNotThrow(() => new URL(link.loginUrl), `${file}: invalid sign-in URL`);
        }
    });

    it('points each sign-in URL at a domain covered by the manifest', async () => {
        const manifest = JSON.parse(await readFile(join(projectRoot, 'manifest.json'), 'utf8'));
        /** @type {string[]} */
        const patterns = manifest.content_scripts.flatMap(/** @param {any} script */ script => script.matches || []);

        for (const bank of BANKS) {
            const host = new URL(bank.loginUrl).hostname;
            const covered = patterns.some(pattern => {
                const suffix = pattern.replace(/^\*\:\/\/\*\./, '').replace(/\/\*$/, '');
                return host === suffix || host.endsWith(`.${suffix}`);
            });
            assert.ok(covered, `${bank.bankId}: ${host} is not covered by a content-script pattern`);
        }
    });

    it('looks up a bank by id and ignores unknown ids', () => {
        assert.equal(getBankLink('bmo')?.name, 'BMO');
        assert.equal(getBankLink('unknown'), undefined);
        assert.equal(getBankLink(undefined), undefined);
    });

    it('resolves the same sign-in URL for the picker and signed-out prompt', () => {
        for (const bank of BANKS) {
            assert.equal(getSignInUrl(bank.bankId), bank.loginUrl);
        }

        assert.equal(getSignInUrl('bmo'), 'https://www1.bmo.com/');
        assert.equal(getSignInUrl('bmo', 'https://example.com/sign-in'), 'https://example.com/sign-in');
        assert.equal(getSignInUrl(undefined), undefined);
    });
});
