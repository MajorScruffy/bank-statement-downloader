import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { buildStatementPath, buildDocumentPath } from '../extension/filename.mjs';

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

describe('buildDocumentPath', () => {
    it('groups account documents under a Documents folder', () => {
        const path = buildDocumentPath({
            documentId: 'synthetic-id',
            documentName: 'Tax Documents',
            documentCategory: 'Profile',
            documentDate: '2025-03-01T12:00:00.000-05:00',
            accountNumber: ' Profile',
        }, 'BMO');

        assert.equal(path, 'Early/BMO/Documents/2025-03-Profile-Tax_Documents.pdf');
    });

    it('uses only the trailing account digits', () => {
        const path = buildDocumentPath({
            documentId: 'synthetic-id',
            documentName: 'Account Application Form',
            documentCategory: 'Bank Accounts',
            documentDate: '2024-12-09T16:12:32.884-05:00',
            accountNumber: '0000000000009318',
        }, 'BMO');

        assert.equal(path, 'Early/BMO/Documents/2024-12-Bank_Accounts-Account_Application_Form-9318.pdf');
    });

    it('falls back for an undated document with no title', () => {
        const path = buildDocumentPath({
            documentId: 'synthetic-id',
            documentName: '',
            documentCategory: '',
            documentDate: '',
        }, 'BMO');

        assert.equal(path, 'Early/BMO/Documents/undated.pdf');
    });
});
