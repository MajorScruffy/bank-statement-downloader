import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildStatementPath } from '../extension/filename.mjs';

const account = {
    accountId: 'CC:0',
    accountName: 'Mastercard',
    accountMask: '2138',
};

describe('buildStatementPath', () => {
    it('uses bank, account, year and month under the Early folder', () => {
        const path = buildStatementPath({
            account,
            statementId: '2026-11-24',
            statementDate: '2026-11-24T00:00:00.000Z',
        }, 'BMO');

        assert.equal(path, 'Early/BMO/Mastercard-2138/2026-11.pdf');
    });

    it('sanitizes unsafe path characters', () => {
        const path = buildStatementPath({
            account: { ...account, accountName: 'Chequing: CAD', accountMask: '12/34' },
            statementId: '2025-01-31',
            statementDate: '2025-01-31',
        }, 'Bank/CA');

        assert.equal(path, 'Early/Bank_CA/Chequing_CAD-12_34/2025-01.pdf');
    });

    it('falls back when the statement date is missing', () => {
        const path = buildStatementPath({
            account,
            statementId: 'unknown',
            statementDate: '',
        }, 'BMO');

        assert.equal(path, 'Early/BMO/Mastercard-2138/statement.pdf');
    });
});
