/**
 * @typedef {import('../bank/bank.types').Account} Account
 * @typedef {import('../bank/bank.types').Statement} Statement
 * @typedef {import('./extension.type').MessageAction} MessageAction
 * @typedef {import('./extension.type').MessageDataMap} MessageDataMap
 * @typedef {import('./extension.type').ErrorDetails} ErrorDetails
 * @typedef {import('./extension.type').BackgroundErrorResponse} BackgroundErrorResponse
 */

/** @type {Record<string, string>} */
const BANK_NAMES = {
    bmo: 'BMO',
};

/**
 * Send a message to the background service worker
 * @template {MessageAction} A
 * @param {A} action - The action to perform
 * @param {MessageDataMap[A]['request'] & {forceRefresh?: boolean}} data - The request data
 * @returns {Promise<MessageDataMap[A]['response']>}
 */
async function sendMessageToBackground(action, data) {
    const message = { action, ...data };

    const response = await chrome.runtime.sendMessage(message);

    if (!response.success) {
        throw errorFromBackgroundResponse(response);
    }

    /** @type {MessageDataMap[A]['response']} */
    return response.data;
}

/**
 * Convert a background error response into an Error that keeps its details.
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
 * Format date for display
 * @param {string} isoDateString - ISO 8601 date string (YYYY-MM-DD)
 * @returns {string}
 */
function formatDate(isoDateString) {
    // Parse date components directly to avoid timezone issues
    const [year, month, day] = isoDateString.split('T')[0].split('-');
    const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
    return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    });
}

/**
 * Trigger browser download for a blob
 * @param {Blob} blob
 * @param {string} filename
 */
function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

/**
 * Render the UI with accounts and statements
 * @param {Account[]} accounts
 */
function renderAccounts(accounts) {
    const appDiv = document.getElementById('app');
    if (!appDiv) return;

    appDiv.replaceChildren();

    if (accounts.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'no-statements';
        empty.textContent = 'No accounts found';
        appDiv.appendChild(empty);
        return;
    }

    accounts.forEach(account => {
        const accountDiv = document.createElement('div');
        accountDiv.className = 'account';
        accountDiv.dataset.accountId = account.accountId;

        const header = document.createElement('div');
        header.className = 'account-header';

        const accountInfo = document.createElement('div');
        const accountName = document.createElement('span');
        accountName.className = 'account-name';
        accountName.textContent = account.accountName;
        const accountMask = document.createElement('span');
        accountMask.className = 'account-mask';
        accountMask.textContent = `••${account.accountMask}`;
        accountInfo.append(accountName, accountMask);

        const expandIcon = document.createElement('span');
        expandIcon.className = 'expand-icon';
        expandIcon.textContent = '▶';
        header.append(accountInfo, expandIcon);

        const statementsDiv = document.createElement('div');
        statementsDiv.className = 'statements';
        const loading = document.createElement('div');
        loading.className = 'loading';
        loading.style.padding = '12px';
        loading.textContent = 'Loading statements...';
        statementsDiv.appendChild(loading);

        accountDiv.append(header, statementsDiv);
        appDiv.appendChild(accountDiv);

        // Toggle expand/collapse
        header.addEventListener('click', async () => {
            const isExpanded = accountDiv.classList.contains('expanded');

            if (!isExpanded) {
                accountDiv.classList.add('expanded');

                // Load statements if not already loaded
                if (!accountDiv.dataset.statementsLoaded) {
                    try {
                        const statements = await sendMessageToBackground('getStatements', { account });
                        renderStatements(statementsDiv, account, statements);
                        accountDiv.dataset.statementsLoaded = 'true';
                    } catch (error) {
                        const err = /** @type {Error} */ (error);
                        showErrorIn(statementsDiv, `Failed to load statements: ${err.message}`);
                        console.error('Statements error:', error);
                    }
                }
            } else {
                accountDiv.classList.remove('expanded');
            }
        });
    });
}

/**
 * Render statements for an account
 * @param {HTMLElement} container
 * @param {Account} account
 * @param {Statement[]} statements
 */
function renderStatements(container, account, statements) {
    if (statements.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'no-statements';
        empty.textContent = 'No statements available';
        container.replaceChildren(empty);
        return;
    }

    container.replaceChildren();

    // Create error message div (initially hidden)
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error';
    errorDiv.style.display = 'none';
    errorDiv.style.marginBottom = '8px';
    container.appendChild(errorDiv);

    statements.forEach(statement => {
        const statementDiv = document.createElement('div');
        statementDiv.className = 'statement-item';

        const statementDate = document.createElement('span');
        statementDate.className = 'statement-date';
        statementDate.textContent = formatDate(statement.statementDate);
        const statusSpan = document.createElement('span');
        statusSpan.className = 'statement-status';
        statementDiv.append(statementDate, statusSpan);

        statementDiv.addEventListener('click', async () => {
            if (statementDiv.classList.contains('downloading')) {
                return;
            }

            statementDiv.classList.add('downloading');
            statusSpan.textContent = 'Downloading...';

            try {
                const base64Data = await sendMessageToBackground('downloadStatement', { statement });
                // Convert base64 back to blob
                const response = await fetch(base64Data);
                const blob = await response.blob();

                const bankName = await sendMessageToBackground('getBankName', {});
                const profileName = account.profile.profileName.includes('@')
                    ? account.profile.profileName.split('@')[0]
                    : account.profile.profileName;
                const filename = `${statement.statementDate.split('T')[0]}_${bankName}_${profileName}_${account.accountName}_${account.accountMask}.pdf`;
                triggerDownload(blob, filename);
                statusSpan.textContent = '✓ Downloaded';
                setTimeout(() => {
                    statementDiv.classList.remove('downloading');
                    statusSpan.textContent = '';
                }, 2000)
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : String(error);

                // Show error at the top of the statements list
                errorDiv.textContent = errorMessage;
                errorDiv.style.display = 'block';

                // Update status to failed
                statusSpan.textContent = '✗ Failed';
                statementDiv.classList.remove('downloading');

                // Clear status after a delay
                setTimeout(() => {
                    statusSpan.textContent = '';
                }, 2000);

                console.error('Download error:', error);
            }
        });

        container.appendChild(statementDiv);
    });
}

/**
 * Replace a container's content with a plain-text error message.
 * @param {HTMLElement} container
 * @param {string} message
 */
function showErrorIn(container, message) {
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error';
    errorDiv.textContent = message;
    container.replaceChildren(errorDiv);
}

/**
 * Show a friendly load error.
 * @param {string} message
 * @param {string} [detail]
 */
function showError(message, detail) {
    const appDiv = document.getElementById('app');
    if (!appDiv) return;

    const panel = document.createElement('div');
    panel.className = 'auth-required';

    const body = document.createElement('p');
    body.textContent = message;
    panel.appendChild(body);

    if (detail) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        summary.textContent = 'Technical details';
        const code = document.createElement('code');
        code.textContent = detail;
        details.append(summary, code);
        panel.appendChild(details);
    }

    appDiv.replaceChildren(panel);
}

/**
 * Offer to reload a supported bank tab whose content script is not injected.
 * @param {number | undefined} tabId
 */
function showReloadPage(tabId) {
    const appDiv = document.getElementById('app');
    if (!appDiv) return;

    const panel = document.createElement('div');
    panel.className = 'auth-required';

    const title = document.createElement('h2');
    title.textContent = 'Reload this bank page';

    const body = document.createElement('p');
    body.textContent = 'The extension was updated or this page loaded before it was ready. Reload the page, then reopen this popup.';

    const actions = document.createElement('div');
    actions.className = 'auth-actions';

    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.className = 'primary-btn';
    reloadBtn.textContent = 'Reload page';
    reloadBtn.addEventListener('click', () => {
        if (typeof tabId === 'number') {
            chrome.tabs.reload(tabId);
        } else {
            chrome.tabs.reload();
        }
    });
    actions.appendChild(reloadBtn);

    panel.append(title, body, actions);
    appDiv.replaceChildren(panel);
}

/**
 * Get a display name from a bank identifier.
 * @param {string | undefined} bankId
 * @returns {string}
 */
function getBankDisplayName(bankId) {
    return bankId ? (BANK_NAMES[bankId] || bankId.toUpperCase()) : 'your bank';
}

/**
 * Show a sign-in prompt for a bank that needs an authenticated session.
 * @param {string | undefined} bankId
 * @param {string} message
 * @param {string | undefined} loginUrl
 */
function showAuthRequired(bankId, message, loginUrl) {
    const appDiv = document.getElementById('app');
    if (!appDiv) return;

    const bankName = getBankDisplayName(bankId);
    const panel = document.createElement('div');
    panel.className = 'auth-required';

    const title = document.createElement('h2');
    title.textContent = `Sign in to ${bankName}`;

    const body = document.createElement('p');
    body.textContent = message || `Open ${bankName} online banking, sign in, then reopen this popup.`;
    panel.append(title, body);

    if (loginUrl) {
        const actions = document.createElement('div');
        actions.className = 'auth-actions';

        const signInBtn = document.createElement('button');
        signInBtn.type = 'button';
        signInBtn.className = 'primary-btn';
        signInBtn.textContent = `Open ${bankName} online banking`;
        signInBtn.addEventListener('click', () => {
            chrome.tabs.create({ url: loginUrl });
        });
        actions.appendChild(signInBtn);

        panel.appendChild(actions);
    }

    appDiv.replaceChildren(panel);
}

/**
 * Get user-friendly error message
 * @param {Error} error
 * @returns {string}
 */
function getErrorMessage(error) {
    const message = error.message;

    // Check for content script not loaded (unsupported website or page needs refresh)
    if (message.includes('Receiving end does not exist') || message.includes('Could not establish connection')) {
        return 'This website is not supported. Please navigate to a supported bank website.';
    }

    // Keep internal error details in the console instead of showing them in the popup.
    return "Couldn't load accounts. Refresh the bank page or sign in, then reopen this popup.";
}

/**
 * Initialize the popup
 * @param {boolean} [forceRefresh=false]
 */
async function init(forceRefresh = false) {
    const refreshBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('refresh-btn'));

    try {
        if (refreshBtn) {
            refreshBtn.classList.add('refreshing');
            refreshBtn.disabled = true;
        }

        if (forceRefresh) {
            await sendMessageToBackground('clearCache', {});
        }

        const accounts = await sendMessageToBackground('getAccounts', { forceRefresh });
        renderAccounts(accounts);
    } catch (error) {
        const err = /** @type {Error & ErrorDetails} */ (error);
        if (err.code === 'CONTENT_SCRIPT_MISSING') {
            showReloadPage(err.tabId);
        } else if (err.code === 'AUTH_REQUIRED') {
            showAuthRequired(err.bankId, err.message, err.loginUrl);
        } else {
            showError(getErrorMessage(err), err.message);
        }
        console.error('Init error:', error);
    } finally {
        if (refreshBtn) {
            refreshBtn.classList.remove('refreshing');
            refreshBtn.disabled = false;
        }
    }
}

// Setup refresh button and initialize
document.addEventListener('DOMContentLoaded', () => {
    const refreshBtn = /** @type {HTMLButtonElement | null} */ (document.getElementById('refresh-btn'));
    if (refreshBtn) {
        refreshBtn.addEventListener('click', () => {
            init(true);
        });
    }

    // Start when popup opens
    init();
});
