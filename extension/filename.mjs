/**
 * Pure helpers for stable, sortable download paths.
 *
 * Paths are relative to the browser's Downloads directory:
 *   Early/<Bank>/<Account>-<Mask>/YYYY-MM.pdf
 *   Early/<Bank>/Documents/YYYY-MM-<Category>-<Name>.pdf
 *
 * They intentionally contain no account holder name and no exact day.
 */

/** Top-level folder inside Downloads. */
const ROOT_FOLDER = 'Early';

/**
 * @param {string | undefined} value
 * @param {string} [fallback]
 * @returns {string}
 */
function safeFilePart(value, fallback = 'statement') {
    const cleaned = (value || '').replace(/[\\/:*?"<>|\s]+/g, '_').trim();
    if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
    return cleaned;
}

/**
 * @param {import('../bank/bank.types.ts').Statement} statement
 * @param {string} bankName
 * @returns {string}
 */
export function buildStatementPath(statement, bankName) {
    const datePart = (statement.statementDate || '').split('T')[0].slice(0, 7);
    const [year, month] = datePart.split('-');
    const period = /^\d{4}$/.test(year || '') && /^\d{2}$/.test(month || '')
        ? `${year}-${month}`
        : 'statement';

    const account = [
        statement.account.accountName,
        statement.account.accountMask,
    ].filter(Boolean).join('-');

    return [
        ROOT_FOLDER,
        safeFilePart(bankName),
        safeFilePart(account),
        `${period}.pdf`,
    ].join('/');
}

/**
 * @param {import('../bank/bank.types.ts').BankDocument} document
 * @param {string} bankName
 * @returns {string}
 */
export function buildDocumentPath(document, bankName) {
    const datePart = (document.documentDate || '').split('T')[0].slice(0, 7);
    const [year, month] = datePart.split('-');
    const period = /^\d{4}$/.test(year || '') && /^\d{2}$/.test(month || '')
        ? `${year}-${month}`
        : 'undated';

    const accountDigits = (document.accountNumber || '').replace(/\D/g, '').slice(-4);
    const name = [
        period,
        document.documentCategory,
        document.documentName,
        accountDigits,
    ].filter(Boolean).join('-');

    return [
        ROOT_FOLDER,
        safeFilePart(bankName),
        'Documents',
        `${safeFilePart(name, 'document')}.pdf`,
    ].join('/');
}
