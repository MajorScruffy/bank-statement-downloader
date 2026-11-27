/**
 * Popup controller. It owns application state and messaging; rendering lives in
 * popup-view.mjs and the bank integrations live in content scripts.
 *
 * @typedef {import('../bank/bank.types').Statement} Statement
 * @typedef {import('./extension.type').ErrorDetails} ErrorDetails
 * @typedef {import('./extension.type').BackgroundErrorResponse} BackgroundErrorResponse
 * @typedef {import('./popup.type').PopupState} PopupState
 * @typedef {import('./popup.type').DownloadView} DownloadView
 */

import { renderPopup, setRefreshBusy } from './popup-view.mjs';

/** @type {Record<string, string>} */
const BANK_NAMES = {
    bmo: 'BMO',
};

/** @type {PopupState} */
const state = {
    screen: 'loading',
    accounts: [],
    statements: {},
    downloads: {},
    bankName: 'your bank',
    profileName: '',
};

/**
 * Apply a partial state update and repaint.
 * @param {Partial<PopupState>} partial
 */
function patch(partial) {
    Object.assign(state, partial);
    render();
}

function render() {
    const root = document.getElementById('app');
    if (root instanceof HTMLElement) renderPopup(root, state);
}

/**
 * Send a tab-scoped message to the background worker.
 * @template {import('./extension.type').MessageAction} A
 * @param {A} action
 * @param {import('./extension.type').MessageDataMap[A]['request'] & { forceRefresh?: boolean }} data
 * @returns {Promise<import('./extension.type').MessageDataMap[A]['response']>}
 */
async function sendMessageToBackground(action, data) {
    const message = { action, ...data, tabId: state.tabId };
    const response = await chrome.runtime.sendMessage(message);

    if (!response.success) {
        throw errorFromBackgroundResponse(response);
    }

    return response.data;
}

/**
 * @param {BackgroundErrorResponse} response
 * @returns {Error & ErrorDetails}
 */
function errorFromBackgroundResponse(response) {
    const error = new Error(response.error || 'Unknown error from background script');
    const details = /** @type {Error & ErrorDetails} */ (error);
    details.code = response.code;
    details.bankId = response.bankId;
    details.loginUrl = response.loginUrl;
    details.tabId = response.tabId;
    return details;
}

/**
 * @param {string | undefined} bankId
 * @returns {string}
 */
function getBankDisplayName(bankId) {
    return bankId ? (BANK_NAMES[bankId] || bankId.toUpperCase()) : 'your bank';
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function friendlyLoadError(error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('Receiving end does not exist') || message.includes('Could not establish connection')) {
        return 'This website is not supported. Open a supported bank page, then reopen this popup.';
    }
    return "Couldn't load accounts. Refresh the bank page or sign in, then reopen this popup.";
}

/**
 * Show a load failure in the appropriate friendly panel.
 * @param {unknown} error
 */
function handleLoadError(error) {
    const err = /** @type {Error & ErrorDetails} */ (error);

    if (err.code === 'CONTENT_SCRIPT_MISSING') {
        patch({
            screen: 'reload',
            reloadTabId: typeof err.tabId === 'number' ? err.tabId : state.tabId,
        });
    } else if (err.code === 'AUTH_REQUIRED') {
        patch({
            screen: 'auth',
            auth: {
                bankName: getBankDisplayName(err.bankId),
                message: err.message,
                loginUrl: err.loginUrl,
            },
        });
    } else {
        patch({
            screen: 'error',
            error: { message: friendlyLoadError(err), detail: err.message },
        });
    }

    console.error('Popup load error:', error);
}

/**
 * @param {Blob} blob
 * @param {string} filename
 */
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
}

/**
 * @param {string} value
 * @returns {string}
 */
function safeFilePart(value) {
    return value.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'statement';
}

/**
 * @param {Statement} statement
 * @returns {string}
 */
function buildFilename(statement) {
    const profileName = statement.account.profile.profileName || state.profileName;
    const shortName = profileName.includes('@') ? profileName.split('@')[0] : profileName;
    return [
        statement.statementDate.split('T')[0],
        state.bankName,
        shortName,
        statement.account.accountName,
        statement.account.accountMask,
    ].map(safeFilePart).join('_') + '.pdf';
}

/**
 * @param {string} statementId
 * @param {DownloadView} view
 */
function setDownloadStatus(statementId, view) {
    patch({ downloads: { ...state.downloads, [statementId]: view } });
}

/**
 * @param {string} statementId
 */
function clearDownloadStatusLater(statementId) {
    setTimeout(() => {
        const current = state.downloads[statementId];
        if (!current || current.status === 'loading') return;

        const downloads = { ...state.downloads };
        delete downloads[statementId];
        patch({ downloads });
    }, 2200);
}

/**
 * Resolve the bank tab once per popup session. An explicit `tabId` query
 * parameter also lets the popup be opened as a tab for debugging and tests.
 */
async function resolveTargetTab() {
    const requested = Number(new URLSearchParams(window.location.search).get('tabId'));
    if (Number.isInteger(requested) && requested > 0) {
        try {
            const tab = await chrome.tabs.get(requested);
            if (tab.id) {
                state.tabId = tab.id;
                return;
            }
        } catch {
            // Fall back to the active tab below.
        }
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    state.tabId = tab?.id;
}

/**
 * Load statements for an expanded account, reusing the background cache and
 * any in-flight prefetch.
 * @param {string} accountId
 */
async function ensureStatements(accountId) {
    const account = state.accounts.find(candidate => candidate.accountId === accountId);
    if (!account) return;

    const existing = state.statements[accountId];
    if (existing?.status === 'loading' || existing?.status === 'ready') return;

    patch({
        statements: {
            ...state.statements,
            [accountId]: { status: 'loading', items: [] },
        },
    });

    try {
        const statements = await sendMessageToBackground('getStatements', { account });
        patch({
            statements: {
                ...state.statements,
                [accountId]: { status: 'ready', items: statements },
            },
        });
    } catch (error) {
        const err = /** @type {Error & ErrorDetails} */ (error);
        if (err.code === 'AUTH_REQUIRED' || err.code === 'CONTENT_SCRIPT_MISSING') {
            handleLoadError(err);
            return;
        }

        patch({
            statements: {
                ...state.statements,
                [accountId]: {
                    status: 'error',
                    items: [],
                    error: { message: "Couldn't load statements.", detail: err.message },
                },
            },
        });
        console.error('Statements error:', error);
    }
}

/**
 * @param {Statement} statement
 */
async function downloadStatement(statement) {
    const statementId = statement.statementId;
    if (state.downloads[statementId]?.status === 'loading') return;

    setDownloadStatus(statementId, { status: 'loading' });

    try {
        const base64Data = await sendMessageToBackground('downloadStatement', { statement });
        const response = await fetch(base64Data);
        const blob = await response.blob();
        triggerDownload(blob, buildFilename(statement));
        setDownloadStatus(statementId, { status: 'done' });
    } catch (error) {
        const err = /** @type {Error & ErrorDetails} */ (
            error instanceof Error ? error : new Error(String(error))
        );
        if (err.code === 'AUTH_REQUIRED') {
            handleLoadError(err);
            return;
        }
        setDownloadStatus(statementId, { status: 'error', message: err.message });
        console.error('Download error:', error);
    } finally {
        clearDownloadStatusLater(statementId);
    }
}

/**
 * @param {string} statementId
 * @returns {Statement | undefined}
 */
function findStatement(statementId) {
    for (const view of Object.values(state.statements)) {
        const match = view.items.find(statement => statement.statementId === statementId);
        if (match) return match;
    }
    return undefined;
}

/**
 * @param {MouseEvent} event
 */
function handleAppClick(event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('[data-action]');
    if (!(button instanceof HTMLElement)) return;

    switch (button.dataset.action) {
        case 'toggle-account': {
            const accountId = button.dataset.accountId;
            if (!accountId) return;

            const expandedAccountId = state.expandedAccountId === accountId ? undefined : accountId;
            patch({ expandedAccountId });
            if (expandedAccountId) void ensureStatements(accountId);
            break;
        }

        case 'download-statement': {
            const statementId = button.dataset.statementId;
            if (!statementId) return;
            const statement = findStatement(statementId);
            if (statement) void downloadStatement(statement);
            break;
        }

        case 'sign-in':
            if (state.auth?.loginUrl) void chrome.tabs.create({ url: state.auth.loginUrl });
            break;

        case 'reload-page':
            if (typeof state.reloadTabId === 'number') {
                void chrome.tabs.reload(state.reloadTabId);
            } else {
                void chrome.tabs.reload();
            }
            break;

        default:
            break;
    }
}

/**
 * @param {boolean} [forceRefresh]
 */
async function init(forceRefresh = false) {
    const refreshButton = /** @type {HTMLButtonElement | null} */ (document.getElementById('refresh-btn'));
    setRefreshBusy(refreshButton, true);

    patch({
        screen: 'loading',
        accounts: [],
        statements: {},
        downloads: {},
        expandedAccountId: undefined,
        error: undefined,
        auth: undefined,
        reloadTabId: undefined,
    });

    try {
        if (forceRefresh) await sendMessageToBackground('clearCache', {});
        await resolveTargetTab();

        const [accounts, bankName] = await Promise.all([
            sendMessageToBackground('getAccounts', { forceRefresh }),
            sendMessageToBackground('getBankName', {}),
        ]);

        patch({
            screen: 'ready',
            accounts,
            bankName,
            profileName: accounts[0]?.profile.profileName || '',
        });
    } catch (error) {
        handleLoadError(error);
    } finally {
        setRefreshBusy(refreshButton, false);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const app = document.getElementById('app');
    const refreshButton = /** @type {HTMLButtonElement | null} */ (document.getElementById('refresh-btn'));

    if (app) app.addEventListener('click', handleAppClick);
    if (refreshButton) {
        refreshButton.addEventListener('click', () => {
            void init(true);
        });
    }

    render();
    void init();
});
