/**
 * Tests for the content script's loading constraints.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('Content script loading', () => {
    it('has no static imports so it can run as a classic content script', async () => {
        const source = await readFile(join(projectRoot, 'extension', 'content.mjs'), 'utf8');
        assert.doesNotMatch(
            source,
            /^\s*import\s/m,
            'content.mjs must not use static import statements; browsers may inject it as a classic script'
        );
    });
});
