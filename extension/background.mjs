/**
 * Background service worker. It owns caching, request coalescing and the
 * boundary between popup messages and injected content scripts.
 *
 * @typedef {import('../bank/bank.types').Account} Account
 * @typedef {import('../bank/bank.types').Statement} Statement
 * @typedef {import('./extension.type').PopupMessage} PopupMessage
 * @typedef {import('./extension.type').BackgroundMessage} BackgroundMessage
 * @typedef {import('./extension.type').BackgroundResponse} BackgroundResponse
 * @typedef {import('./extension.type').MessageResponse} MessageResponse
 * @typedef {import('./extension.type').ErrorDetails} ErrorDetails
 * @typedef {import('./extension.type').MessageAction} MessageAction
 * @typedef {import('./extension.type').MessageDataMap} MessageDataMap
 * @typedef {import('./extension.type').RequestFetchMessage} RequestFetchMessage
 * @typedef {import('./extension.type').RequestFetchSuccessResponse} RequestFetchSuccessResponse
 * @typedef {import('./extension.type').RequestFetchErrorResponse} RequestFetchErrorResponse
 */

import {
    createCacheStore,
    createInFlight,
    createUrlPolicy,
    hashSessionId,
    PREFETCH_LIMIT,
    restoreSessionIds,
} from './background-utils.mjs';

const cache = createCacheStore();
const inFlight = createInFlight();
const urlPolicy = createUrlPolicy(chrome.runtime.getManifest());

/** @type {Map<number, string>} Blob URLs waiting for their download to finish. */
const blobUrls = new Map();

if (chrome.downloads?.onChanged) {
    chrome.downloads.onChanged.addListener(delta => {
        if (!delta.state || delta.state.current === 'in_progress') return;

        const blobUrl = blobUrls.get(delta.id);
        if (blobUrl) {
            URL.revokeObjectURL(blobUrl);
            blobUrls.delete(delta.id);
        }
    });
}

/**
 * Check whether an error means the tab has no injected content script.
 * @param {unknown} error
 * @returns {boolean}
 */
function isContentScriptMissingError(error) {
    if (!(error instanceof Error)) return false;
    return error.message.includes('Receiving end does not exist') ||
        error.message.includes('Could not establish connection');
}

/**
 * Require an explicit target tab instead of guessing the active tab.
 * @param {PopupMessage} message
 * @returns {number}
 */
function requireTabId(message) {
    if (typeof message.tabId !== 'number') {
        throw new Error('A target tab is required for this request');
    }
    return message.tabId;
}

/**
 * Send a message to the content script in a specific tab.
 * @template {MessageAction} A
 * @param {number} tabId
 * @param {A} action
 * @param {MessageDataMap[A]['request']} data
 * @returns {Promise<MessageDataMap[A]['response']>}
 */
async function sendMessageToContentScript(tabId, action, data) {
    const message = { action, ...data };

    /** @type {MessageResponse} */
    let response;
    try {
        response = await chrome.tabs.sendMessage(tabId, message);
    } catch (error) {
        if (isContentScriptMissingError(error)) {
            /** @type {chrome.tabs.Tab | undefined} */
            let tab;
            try {
                tab = await chrome.tabs.get(tabId);
            } catch {
                tab = undefined;
            }

            if (urlPolicy.isSupportedUrl(tab?.url)) {
                const reloadError = new Error('The extension needs to reload this bank page before it can read statements.');
                const details = /** @type {Error & ErrorDetails} */ (reloadError);
                details.code = 'CONTENT_SCRIPT_MISSING';
                details.tabId = tabId;
                throw details;
            }
        }
        throw error;
    }

    if (response.action === 'error') {
        throw errorFromContentResponse(response);
    }

    /** @type {MessageDataMap[A]['response']} */
    return response.data;
}

/**
 * Convert a content-script error response into an Error that keeps its details.
 * @param {import('./extension.type').ErrorResponse} response
 * @returns {Error & ErrorDetails}
 */
function errorFromContentResponse(response) {
    const error = new Error(response.error || 'Unknown error from content script');
    const details = /** @type {Error & ErrorDetails} */ (error);
    details.code = response.code;
    details.bankId = response.bankId;
    details.loginUrl = response.loginUrl;
    return details;
}

/**
 * @param {string} bankId
 * @param {string} sessionHash
 * @returns {string}
 */
function accountsCacheKey(bankId, sessionHash) {
    return `getAccounts_${bankId}_${sessionHash}`;
}

/**
 * @param {string} bankId
 * @param {string} sessionHash
 * @param {string} accountId
 * @returns {string}
 */
function statementsCacheKey(bankId, sessionHash, accountId) {
    return `getStatements_${bankId}_${sessionHash}_${accountId}`;
}

/**
 * Load accounts, using the 15-minute session cache and coalescing concurrent
 * requests. A fresh load kicks off statement prefetching in the background.
 * @param {number} tabId
 * @param {boolean} forceRefresh
 * @returns {Promise<Account[]>}
 */
async function loadAccounts(tabId, forceRefresh) {
    const bankId = await sendMessageToContentScript(tabId, 'getBankId', {});
    const sessionId = await sendMessageToContentScript(tabId, 'getSessionId', {});
    const sessionHash = await hashSessionId(sessionId);
    const key = accountsCacheKey(bankId, sessionHash);

    /** @type {Account[] | null} */
    let accounts = null;
    if (!forceRefresh) {
        const cached = await cache.get(`cached_${key}`);
        if (cached) accounts = restoreSessionIds(cached, sessionId);
    }

    if (!accounts) {
        accounts = await inFlight.run(key, async () => {
            const fresh = await sendMessageToContentScript(tabId, 'getAccounts', {});
            await cache.set(`cached_${key}`, fresh);
            return fresh;
        });

        void prefetchStatements(tabId, bankId, sessionId, sessionHash, accounts);
    }

    return accounts;
}

/**
 * Load one account's statements from cache or the content script, sharing any
 * in-flight prefetch for the same account.
 * @param {number} tabId
 * @param {string} bankId
 * @param {string} sessionId
 * @param {string} sessionHash
 * @param {Account} account
 * @param {boolean} [forceRefresh]
 * @returns {Promise<Statement[]>}
 */
async function loadStatements(tabId, bankId, sessionId, sessionHash, account, forceRefresh = false) {
    const key = statementsCacheKey(bankId, sessionHash, account.accountId);

    /** @type {Statement[] | null} */
    let statements = null;
    if (!forceRefresh) {
        const cached = await cache.get(`cached_${key}`);
        if (cached) statements = restoreSessionIds(cached, sessionId);
    }

    if (!statements) {
        statements = await inFlight.run(key, async () => {
            const fresh = await sendMessageToContentScript(tabId, 'getStatements', { account });
            await cache.set(`cached_${key}`, fresh);
            return fresh;
        });
    }

    return statements;
}

/**
 * Warm the statement cache after a fresh account load. Failures are ignored:
 * an account without eStatements should not break the popup.
 * @param {number} tabId
 * @param {string} bankId
 * @param {string} sessionId
 * @param {string} sessionHash
 * @param {Account[]} accounts
 * @returns {Promise<void>}
 */
async function prefetchStatements(tabId, bankId, sessionId, sessionHash, accounts) {
    const queue = [...accounts];
    const workers = Array.from(
        { length: Math.min(PREFETCH_LIMIT, queue.length) },
        async () => {
            while (queue.length > 0) {
                const account = /** @type {Account | undefined} */ (queue.shift());
                if (!account) return;

                const key = statementsCacheKey(bankId, sessionHash, account.accountId);
                if (inFlight.has(key)) continue;

                try {
                    await loadStatements(tabId, bankId, sessionId, sessionHash, account);
                } catch (error) {
                    console.warn('Statement prefetch failed:', error);
                }
            }
        }
    );

    await Promise.all(workers);
}

/**
 * Handle fetch requests from content scripts that need to bypass CORS.
 * @param {RequestFetchMessage} fetchMessage
 * @returns {Promise<RequestFetchSuccessResponse>}
 */
async function handleFetchRequest(fetchMessage) {
    const response = await fetch(fetchMessage.url, fetchMessage.options);
    /** @type {Record<string, string>} */
    const headers = {};
    response.headers.forEach((value, key) => {
        headers[key] = value;
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let body;
    if (contentType.includes('pdf') || contentType.includes('octet-stream')) {
        const blob = await response.blob();
        const reader = new FileReader();
        await new Promise((resolve) => {
            reader.onloadend = () => resolve(undefined);
            reader.readAsDataURL(blob);
        });
        body = /** @type {string} */ (reader.result);
    } else {
        body = await response.text();
    }

    return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        headers,
        body,
    };
}

/**
 * Handle messages from the popup and from content scripts.
 * @param {BackgroundMessage} message
 * @param {chrome.runtime.MessageSender} sender
 * @param {(response: BackgroundResponse) => void} sendResponse
 * @returns {boolean}
 */
function handleMessage(message, sender, sendResponse) {
    (async () => {
        try {
            if (message.action === 'requestFetch') {
                try {
                    if (!urlPolicy.isTrustedContentScriptSender(sender, chrome.runtime.id)) {
                        throw new Error('Fetch requests must come from a supported bank page');
                    }
                    if (!urlPolicy.isAllowedFetchUrl(message.url)) {
                        throw new Error('Fetch destination is not allowed by the extension manifest');
                    }

                    sendResponse(await handleFetchRequest(message));
                } catch (error) {
                    /** @type {RequestFetchErrorResponse} */
                    const errorResponse = {
                        error: error instanceof Error ? error.message : String(error),
                    };
                    sendResponse(errorResponse);
                }
                return;
            }

            if (message.action === 'clearCache') {
                await cache.clear();
                sendResponse({ success: true, data: null });
                return;
            }

            const tabId = requireTabId(message);

            switch (message.action) {
                case 'getBankId': {
                    const bankId = await sendMessageToContentScript(tabId, 'getBankId', {});
                    sendResponse({ success: true, data: bankId });
                    break;
                }

                case 'getBankName': {
                    const bankName = await sendMessageToContentScript(tabId, 'getBankName', {});
                    sendResponse({ success: true, data: bankName });
                    break;
                }

                case 'getSessionId': {
                    const sessionId = await sendMessageToContentScript(tabId, 'getSessionId', {});
                    sendResponse({ success: true, data: sessionId });
                    break;
                }

                case 'checkLogin': {
                    await sendMessageToContentScript(tabId, 'checkLogin', {});
                    sendResponse({ success: true, data: null });
                    break;
                }

                case 'getAccounts': {
                    const accounts = await loadAccounts(tabId, message.forceRefresh === true);
                    sendResponse({ success: true, data: accounts });
                    break;
                }

                case 'getStatements': {
                    if (!message.account) {
                        throw new Error('Account is required for getStatements');
                    }

                    const bankId = await sendMessageToContentScript(tabId, 'getBankId', {});
                    const sessionId = await sendMessageToContentScript(tabId, 'getSessionId', {});
                    const sessionHash = await hashSessionId(sessionId);
                    const statements = await loadStatements(
                        tabId,
                        bankId,
                        sessionId,
                        sessionHash,
                        message.account,
                        message.forceRefresh === true
                    );
                    sendResponse({ success: true, data: statements });
                    break;
                }

                case 'downloadStatement': {
                    if (!message.statement) {
                        throw new Error('Statement is required for downloadStatement');
                    }

                    const base64Data = await sendMessageToContentScript(
                        tabId,
                        'downloadStatement',
                        { statement: message.statement }
                    );
                    sendResponse({ success: true, data: base64Data });
                    break;
                }

                case 'getDocuments': {
                    const documents = await sendMessageToContentScript(tabId, 'getDocuments', {});
                    sendResponse({ success: true, data: documents });
                    break;
                }

                case 'downloadDocument': {
                    if (!message.document) {
                        throw new Error('Document is required for downloadDocument');
                    }

                    const base64Data = await sendMessageToContentScript(
                        tabId,
                        'downloadDocument',
                        { document: message.document }
                    );
                    sendResponse({ success: true, data: base64Data });
                    break;
                }

                case 'saveFile': {
                    if (!message.blobUrl.startsWith('blob:')) {
                        throw new Error('A blob URL is required for saveFile');
                    }
                    if (!message.path || message.path.includes('..') || message.path.startsWith('/')) {
                        throw new Error('A relative download path is required for saveFile');
                    }

                    /** @type {number} */
                    let downloadId;
                    try {
                        downloadId = await chrome.downloads.download({
                            url: message.blobUrl,
                            filename: message.path,
                            conflictAction: 'uniquify',
                            saveAs: false,
                        });
                    } catch (error) {
                        URL.revokeObjectURL(message.blobUrl);
                        throw error;
                    }

                    blobUrls.set(downloadId, message.blobUrl);
                    sendResponse({ success: true, data: downloadId });
                    break;
                }

                default: {
                    const unknownAction = /** @type {any} */ (message).action;
                    throw new Error(`Unknown action: ${unknownAction}`);
                }
            }
        } catch (error) {
            const err = /** @type {Error & ErrorDetails} */ (error);
            sendResponse({
                success: false,
                error: err.message,
                code: err.code,
                bankId: err.bankId,
                loginUrl: err.loginUrl,
                tabId: err.tabId,
            });
        }
    })();

    return true;
}

chrome.runtime.onMessage.addListener(handleMessage);

/**
 * Update the extension icon based on whether the tab is a supported bank page.
 * @param {number} tabId
 * @param {string | undefined} url
 */
async function updateIcon(tabId, url) {
    const iconPath = urlPolicy.isSupportedUrl(url)
        ? chrome.runtime.getURL('extension/icon.png')
        : chrome.runtime.getURL('extension/icon-disabled.png');
    await chrome.action.setIcon({ tabId, path: iconPath });
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.url || changeInfo.status === 'complete') {
        updateIcon(tabId, tab.url);
    }
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    const tab = await chrome.tabs.get(activeInfo.tabId);
    updateIcon(activeInfo.tabId, tab.url);
});

chrome.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
        if (tab.id) {
            updateIcon(tab.id, tab.url);
        }
    }
});
