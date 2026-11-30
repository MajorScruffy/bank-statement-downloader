/**
 * Content script that executes in the context of the bank's web page
 * This allows API calls to be made with the page's cookies and authentication
 * @typedef {import('./extension.type').ContentMessage} ContentMessage
 * @typedef {import('./extension.type').MessageResponse} MessageResponse
 * @typedef {import('./extension.type').ErrorDetails} ErrorDetails
 * @typedef {typeof import('../bank/bank.types')} BankModule
 */

/** @type {BankModule | null} */
let bankModule = null;

/**
 * Get the bank module based on the current page URL
 * Only imports the specific bank module needed
 * @returns {Promise<BankModule>}
 */
async function getBankModule() {
    if (bankModule) {
        return bankModule;
    }

    const hostname = window.location.hostname;

    if (hostname.includes('chase.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/chase.mjs'));
        if (!bankModule) throw new Error('Failed to load Chase module');
        return bankModule;
    }

    if (hostname.includes('americanexpress.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/american_express.mjs'));
        if (!bankModule) throw new Error('Failed to load American Express module');
        return bankModule;
    }

    if (hostname.includes('bmo.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/bmo.mjs'));
        if (!bankModule) throw new Error('Failed to load BMO module');
        return bankModule;
    }

    if (hostname.includes('bankofamerica.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/bank_of_america.mjs'));
        if (!bankModule) throw new Error('Failed to load Bank of America module');
        return bankModule;
    }

    if (hostname.includes('chime.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/chime.mjs'));
        if (!bankModule) throw new Error('Failed to load Chime module');
        return bankModule;
    }

    if (hostname.includes('citi.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/citi.mjs'));
        if (!bankModule) throw new Error('Failed to load Citi module');
        return bankModule;
    }

    if (hostname.includes('discover.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/discover.mjs'));
        if (!bankModule) throw new Error('Failed to load Discover module');
        return bankModule;
    }

    if (hostname.includes('eqbank.ca')) {
        bankModule = await import(chrome.runtime.getURL('bank/eq_bank.mjs'));
        if (!bankModule) throw new Error('Failed to load EQ Bank module');
        return bankModule;
    }

    if (hostname.includes('fidelity.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/fidelity.mjs'));
        if (!bankModule) throw new Error('Failed to load Fidelity module');
        return bankModule;
    }

    if (hostname.includes('firsttechfed.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/first_tech_fcu.mjs'));
        if (!bankModule) throw new Error('Failed to load First Tech FCU module');
        return bankModule;
    }

    if (hostname.includes('us.hsbc.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/hsbc_us.mjs'));
        if (!bankModule) throw new Error('Failed to load HSBC US module');
        return bankModule;
    }

    if (hostname.includes('mbna.ca')) {
        bankModule = await import(chrome.runtime.getURL('bank/mbna_ca.mjs'));
        if (!bankModule) throw new Error('Failed to load MBNA Canada module');
        return bankModule;
    }

    if (hostname.includes('paypal.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/paypal.mjs'));
        if (!bankModule) throw new Error('Failed to load PayPal module');
        return bankModule;
    }

    if (hostname.includes('questrade.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/questrade.mjs'));
        if (!bankModule) throw new Error('Failed to load Questrade module');
        return bankModule;
    }

    if (hostname.includes('simplii.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/simplii.mjs'));
        if (!bankModule) throw new Error('Failed to load Simplii module');
        return bankModule;
    }

    if (hostname.includes('sofi.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/sofi.mjs'));
        if (!bankModule) throw new Error('Failed to load SoFi module');
        return bankModule;
    }

    if (hostname.includes('tangerine.ca')) {
        bankModule = await import(chrome.runtime.getURL('bank/tangerine.mjs'));
        if (!bankModule) throw new Error('Failed to load Tangerine module');
        return bankModule;
    }

    if (hostname === 'webbroker.td.com') {
        bankModule = await import(chrome.runtime.getURL('bank/td_broker.mjs'));
        if (!bankModule) throw new Error('Failed to load TD WebBroker module');
        return bankModule;
    }

    if (hostname.includes('td.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/td_bank.mjs'));
        if (!bankModule) throw new Error('Failed to load TD Bank module');
        return bankModule;
    }

    if (hostname.includes('usbank.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/us_bank.mjs'));
        if (!bankModule) throw new Error('Failed to load US Bank module');
        return bankModule;
    }

    if (hostname.includes('vmd.ca')) {
        bankModule = await import(chrome.runtime.getURL('bank/disnat.mjs'));
        if (!bankModule) throw new Error('Failed to load Disnat module');
        return bankModule;
    }

    if (hostname.includes('wealthsimple.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/wealthsimple.mjs'));
        if (!bankModule) throw new Error('Failed to load Wealthsimple module');
        return bankModule;
    }

    if (hostname.includes('wise.com')) {
        bankModule = await import(chrome.runtime.getURL('bank/wise.mjs'));
        if (!bankModule) throw new Error('Failed to load Wise module');
        return bankModule;
    }

    throw new Error(`Unsupported bank: ${hostname}`);
}

/**
 * Build an authentication error that the popup can turn into a sign-in button.
 * The login URL is resolved by the popup from the bank id, so the content
 * script needs no static imports (it is loaded as a classic script in some
 * browsers).
 * @param {BankModule} bank
 * @param {string} [message]
 * @returns {Error & ErrorDetails}
 */
function authRequired(bank, message) {
    const error = /** @type {Error & ErrorDetails} */ (
        new Error(message || `Sign in to ${bank.bankName} to load your documents.`)
    );
    error.name = 'AuthRequiredError';
    error.code = 'AUTH_REQUIRED';
    error.bankId = bank.bankId;
    return error;
}

/**
 * Bank modules report missing sessions in their own words. Treat the common
 * "not signed in" messages as auth errors too, so the popup can offer the
 * bank's sign-in page instead of a generic failure.
 * @param {unknown} error
 * @returns {boolean}
 */
function looksLikeAuthError(error) {
    const message = error instanceof Error ? error.message : String(error);
    return /not logged in|logged in|log in|sign in|signed out|session(?: id)?(?: is)? (?:not found|not provided|not available|unavailable|expired|missing|invalid|required)|cookie not found|token not found|no authorization token|unauthori[sz]ed|\b401\b/i.test(message);
}

/**
 * Recognize both structured bank-module errors and plain errors whose message
 * says the session is missing or no longer authorized.
 * @param {unknown} error
 * @returns {boolean}
 */
function isAuthError(error) {
    const details = /** @type {Partial<ErrorDetails> | null} */ (error);
    return details?.code === 'AUTH_REQUIRED' || looksLikeAuthError(error);
}

/**
 * Normalize a bank-module error for the popup. Errors unrelated to sign-in
 * keep their original message so real failures remain visible.
 * @param {BankModule} bank
 * @param {unknown} error
 * @returns {Error & ErrorDetails}
 */
function normalizeAuthError(bank, error) {
    const err = error instanceof Error
        ? error
        : new Error(String(error));

    if (isAuthError(err)) return authRequired(bank, err.message);
    return /** @type {Error & ErrorDetails} */ (err);
}

/**
 * Verify that the current bank page has a usable session without loading any
 * documents. A session id alone is not enough: some banks expose a cookie or a
 * placeholder id even when signed out. Asking the bank for its profile applies
 * the same authenticated-session check to every integration.
 * @param {BankModule} bank
 * @returns {Promise<void>}
 */
async function checkLogin(bank) {
    /** @type {string} */
    let sessionId;
    try {
        sessionId = await bank.getSessionId();
    } catch {
        // A bank module can only fail to read a session when there is no
        // usable one, whatever wording it uses for the error.
        throw authRequired(bank);
    }
    if (typeof sessionId !== 'string' || sessionId.trim() === '') {
        throw authRequired(bank);
    }

    try {
        await bank.getProfile(sessionId);
    } catch (error) {
        if (isAuthError(error)) throw authRequired(bank);
        throw error;
    }
}

/**
 * Convert a Blob into a data URL for message passing.
 * @param {Blob} blob
 * @returns {Promise<string>}
 */
function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read the downloaded PDF.'));
        reader.readAsDataURL(blob);
    });
}

/**
 * Message handler for commands from the popup
 * @param {ContentMessage} message
 * @param {chrome.runtime.MessageSender} sender
 * @param {(response: MessageResponse) => void} sendResponse
 */
function handleMessage(message, sender, sendResponse) {
    (async () => {
        /** @type {BankModule | undefined} */
        let bank;
        try {
            bank = await getBankModule();

            switch (message.action) {
                case 'getBankId': {
                    sendResponse({ action: 'getBankId', data: bank.bankId });
                    break;
                }

                case 'getBankName': {
                    sendResponse({ action: 'getBankName', data: bank.bankName });
                    break;
                }

                case 'getSessionId': {
                    // EQ Bank returns a promise here; awaiting keeps the message
                    // payload a string for every bank module.
                    const sessionId = await bank.getSessionId();
                    sendResponse({ action: 'getSessionId', data: sessionId });
                    break;
                }

                case 'checkLogin': {
                    await checkLogin(bank);
                    sendResponse({ action: 'checkLogin', data: null });
                    break;
                }

                case 'getAccounts': {
                    const sessionId = await bank.getSessionId();
                    const profile = await bank.getProfile(sessionId);
                    const accounts = await bank.getAccounts(profile);
                    sendResponse({ action: 'getAccounts', data: accounts });
                    break;
                }

                case 'getStatements': {
                    if (!message.account) {
                        throw new Error('Account is required for getStatements');
                    }
                    const statements = await bank.getStatements(message.account);
                    sendResponse({ action: 'getStatements', data: statements });
                    break;
                }

                case 'downloadStatement': {
                    if (!message.statement) {
                        throw new Error('Statement is required for downloadStatement');
                    }
                    const blob = await bank.downloadStatement(message.statement);
                    sendResponse({
                        action: 'downloadStatement',
                        data: await blobToDataUrl(blob),
                    });
                    break;
                }

                case 'getDocuments': {
                    const getDocuments = bank.getDocuments;
                    const documents = typeof getDocuments === 'function'
                        ? await getDocuments.call(bank)
                        : [];
                    sendResponse({ action: 'getDocuments', data: documents });
                    break;
                }

                case 'downloadDocument': {
                    if (!message.document) {
                        throw new Error('Document is required for downloadDocument');
                    }
                    if (typeof bank.downloadDocument !== 'function') {
                        throw new Error('This bank does not support account documents.');
                    }
                    const blob = await bank.downloadDocument(message.document);
                    sendResponse({
                        action: 'downloadDocument',
                        data: await blobToDataUrl(blob),
                    });
                    break;
                }
            }
        } catch (error) {
            const err = bank ? normalizeAuthError(bank, error) : /** @type {Error & ErrorDetails} */ (error);
            sendResponse({
                action: 'error',
                error: err.message,
                code: err.code,
                bankId: err.bankId,
                loginUrl: err.loginUrl,
            });
        }
    })();

    // Return true to indicate we'll send a response asynchronously
    return true;
}

chrome.runtime.onMessage.addListener(handleMessage);