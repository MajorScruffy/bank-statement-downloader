/**
 * Pure helper for stable, sortable statement download paths.
 *
 * Paths are relative to the browser's Downloads directory:
 *   Early/<Bank>/<Account>/YYYY-MM.pdf
 *
 * They intentionally contain no account holder name and no exact statement day.
 */

/** Top-level folder inside Downloads. */
const ROOT_FOLDER = 'Early';

/**
 * @param {string | undefined} value
 * @returns {string}
 */
function safeFilePart(value) {
    const cleaned = (value || '').replace(/[\\/:*?"<>|\s]+/g, '_').trim();
    if (!cleaned || cleaned === '.' || cleaned === '..') return 'statement';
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
