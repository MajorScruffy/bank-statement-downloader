/**
 * Popup controller. It owns application state and messaging; rendering lives in
 * popup-view.mjs and the bank integrations live in content scripts.
 *
 * @typedef {import('../bank/bank.types').BankDocument} BankDocument
 * @typedef {import('../bank/bank.types').Statement} Statement
 * @typedef {import('./extension.type').ErrorDetails} ErrorDetails
 * @typedef {import('./extension.type').BackgroundErrorResponse} BackgroundErrorResponse
 * @typedef {import('./popup.type').PopupState} PopupState
 * @typedef {import('./popup.type').BulkView} BulkView
 * @typedef {{ kind: 'statement', source: Statement, path: string } | { kind: 'document', source: BankDocument, path: string }} DownloadItem
 */

import { buildDocumentPath, buildStatementPath } from './filename.mjs';
import { getBankLink } from './banks.mjs';
import { createUrlPolicy } from './background-utils.mjs';
import { renderPopup } from './popup-view.mjs';

/** @type {PopupState} */
const state = {
    screen: 'loading',
    bulk: { status: 'idle', current: 0, total: 0, failed: 0 },
    bankName: 'your bank',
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
 * @param {import('./extension.type').MessageDataMap[A]['request']} data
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
    return getBankLink(bankId)?.name ?? (bankId ? bankId.toUpperCase() : 'your bank');
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isLoadError(error) {
    const details = /** @type {Error & ErrorDetails} */ (error);
    return details.code === 'AUTH_REQUIRED' || details.code === 'CONTENT_SCRIPT_MISSING';
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
function isUnsupportedPageError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return message.includes('Receiving end does not exist') ||
        message.includes('Could not establish connection');
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function friendlyLoadError(error) {
    if (isUnsupportedPageError(error)) {
        return 'This website is not supported. Choose a bank below to open its sign-in page.';
    }
    return "Couldn't load your bank. Refresh the bank page or sign in, then reopen this popup.";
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
                bankId: err.bankId,
                bankName: getBankDisplayName(err.bankId),
                message: err.message,
                loginUrl: err.loginUrl ?? getBankLink(err.bankId)?.loginUrl,
            },
        });
    } else if (isUnsupportedPageError(err)) {
        patch({ screen: 'choose-bank' });
    } else {
        patch({
            screen: 'error',
            error: { message: friendlyLoadError(err), detail: err.message },
        });
    }

    if (state.screen === 'error') {
        console.error('Popup load error:', error);
    }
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
                state.tabUrl = tab.url;
                return;
            }
        } catch {
            // Fall back to the active tab below.
        }
    }

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    state.tabId = tab?.id;
    state.tabUrl = tab?.url;
}

/**
 * Save a Blob through the downloads API. The background worker revokes the
 * object URL once the download finishes.
 * @param {Blob} blob
 * @param {string} path
 */
async function saveBlob(blob, path) {
    const blobUrl = URL.createObjectURL(blob);
    try {
        await sendMessageToBackground('saveFile', { blobUrl, path });
    } catch (error) {
        URL.revokeObjectURL(blobUrl);
        throw error;
    }
}

/**
 * @returns {Promise<Statement[]>}
 */
async function collectStatements() {
    const accounts = await sendMessageToBackground('getAccounts', {});
    /** @type {Statement[]} */
    const statements = [];

    for (const account of accounts) {
        try {
            statements.push(...await sendMessageToBackground('getStatements', { account }));
        } catch (error) {
            if (isLoadError(error)) throw error;
            console.warn('Could not load one account’s statements:', error);
        }
    }

    return statements;
}

/**
 * Reset the button after a completed run.
 */
function resetBulkLater() {
    setTimeout(() => {
        if (state.bulk.status === 'done' || state.bulk.status === 'error') {
            patch({ bulk: { status: 'idle', current: 0, total: 0, failed: 0 } });
        }
    }, 3000);
}

/**
 * Download every statement and account document available for this page.
 */
async function downloadAll() {
    if (state.bulk.status === 'downloading') return;

    patch({
        bulk: {
            status: 'downloading',
            current: 0,
            total: 0,
            failed: 0,
            message: 'Finding files…',
        },
    });

    try {
        const [statements, documents] = await Promise.all([
            collectStatements(),
            sendMessageToBackground('getDocuments', {}),
        ]);

        /** @type {DownloadItem[]} */
        const items = [];
        for (const statement of statements) {
            items.push({
                kind: 'statement',
                source: statement,
                path: buildStatementPath(statement, state.bankName),
            });
        }
        for (const document of documents) {
            items.push({
                kind: 'document',
                source: document,
                path: buildDocumentPath(document, state.bankName),
            });
        }

        if (items.length === 0) {
            patch({
                bulk: {
                    ...state.bulk,
                    status: 'error',
                    message: 'No statements or documents were found for this page.',
                },
            });
            resetBulkLater();
            return;
        }

        patch({
            bulk: { ...state.bulk, total: items.length, message: 'Downloading…' },
        });

        let failed = 0;
        for (const [index, item] of items.entries()) {
            try {
                const dataUrl = item.kind === 'statement'
                    ? await sendMessageToBackground('downloadStatement', { statement: item.source })
                    : await sendMessageToBackground('downloadDocument', { document: item.source });
                const blob = await (await fetch(dataUrl)).blob();
                await saveBlob(blob, item.path);
            } catch (error) {
                if (isLoadError(error)) throw error;
                failed++;
                console.error('File download failed:', error);
            }
            patch({ bulk: { ...state.bulk, current: index + 1, failed } });
        }

        patch({
            bulk: {
                ...state.bulk,
                status: failed > 0 ? 'error' : 'done',
                failed,
                message: failed > 0 ? `${failed} file${failed === 1 ? '' : 's'} could not be saved.` : undefined,
            },
        });
    } catch (error) {
        if (isLoadError(error)) handleLoadError(error);
        patch({
            bulk: {
                ...state.bulk,
                status: 'error',
                message: error instanceof Error ? error.message : String(error),
            },
        });
    } finally {
        resetBulkLater();
    }
}

/**
 * @param {MouseEvent} event
 */
function handleAppClick(event) {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('[data-action]');
    if (!(button instanceof HTMLElement)) return;

    switch (button.dataset.action) {
        case 'download-all':
            void downloadAll();
            break;

        case 'sign-in': {
            const loginUrl = state.auth?.loginUrl ?? getBankLink(state.auth?.bankId)?.loginUrl;
            if (loginUrl) void chrome.tabs.create({ url: loginUrl });
            break;
        }

        case 'open-bank': {
            const bank = getBankLink(button.dataset.bankId);
            if (bank) void chrome.tabs.create({ url: bank.loginUrl });
            break;
        }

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
 * Prepare the popup for the current bank tab.
 */
async function init() {
    patch({
        screen: 'loading',
        bulk: { status: 'idle', current: 0, total: 0, failed: 0 },
        error: undefined,
        auth: undefined,
        bankId: undefined,
        reloadTabId: undefined,
    });

    try {
        await resolveTargetTab();

        const urlPolicy = createUrlPolicy(chrome.runtime.getManifest());
        if (!urlPolicy.isSupportedUrl(state.tabUrl)) {
            patch({ screen: 'choose-bank' });
            return;
        }

        const [bankId, bankName] = await Promise.all([
            sendMessageToBackground('getBankId', {}),
            sendMessageToBackground('getBankName', {}),
        ]);

        // Check for a usable session up front so an unauthenticated page never
        // offers a Download all action that is guaranteed to fail.
        await sendMessageToBackground('checkLogin', {});
        patch({ screen: 'ready', bankId, bankName });
    } catch (error) {
        handleLoadError(error);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('click', handleAppClick);
    render();
    void init();
});
