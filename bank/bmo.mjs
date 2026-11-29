import { AuthRequiredError } from '../shared/errors.mjs';

/** @type {string} */
export const bankId = 'bmo';

/** @type {string} */
export const bankName = 'BMO';

/** @type {string} */
const LOGIN_URL = 'https://www1.bmo.com/';

/**
 * Build an authentication error that includes the BMO sign-in URL.
 * @param {string} message
 * @returns {AuthRequiredError}
 */
function authRequired(message) {
    return new AuthRequiredError(message, { bankId, loginUrl: LOGIN_URL });
}

function sessionContext() {
    let userId;
    try {
        userId = JSON.parse(localStorage.getItem('dpopUserId') || 'null');
    } catch {
        throw authRequired('Invalid BMO session configuration. Reload the bank page and sign in.');
    }
    if (typeof userId !== 'string' || !userId) {
        throw authRequired('Sign in to BMO online banking to load accounts.');
    }
    return { userId, sessionId: getSessionId() };
}

/** @returns {Promise<string>} */
function getAccessToken() {
    return new Promise((resolve, reject) => {
        const responseEvent = 'TRANSMIT_CLIENT_ACCESS_TOKEN_RESPONSE';
        const timer = setTimeout(() => {
            window.removeEventListener(responseEvent, receive);
            reject(authRequired('BMO token request timed out. Reload the bank page and sign in.'));
        }, 5000);
        /** @param {Event} event */
        function receive(event) {
            const detail = /** @type {CustomEvent} */ (event).detail;
            if (detail?.action !== 'response') return;
            clearTimeout(timer);
            window.removeEventListener(responseEvent, receive);
            if (typeof detail.accessToken !== 'string' || !detail.accessToken) {
                reject(authRequired('BMO access token is unavailable. Reload the bank page and sign in.'));
            } else {
                resolve(detail.accessToken);
            }
        }
        window.addEventListener(responseEvent, receive);
        try {
            window.dispatchEvent(new Event('TRANSMIT_CLIENT_ACCESS_TOKEN_REQUEST'));
        } catch {
            clearTimeout(timer);
            window.removeEventListener(responseEvent, receive);
            reject(authRequired('Could not request the BMO page access token. Reload the bank page and sign in.'));
        }
    });
}

/**
 * @param {string} userId
 * @returns {Promise<{jwk: JsonWebKey, privateKey: CryptoKey}>}
 */
async function getSigningKey(userId) {
    const db = await new Promise(/** @param {(db: IDBDatabase) => void} resolve */ (resolve, reject) => {
        const request = indexedDB.open('biometric-plugin');
        let abandoned = false;
        const timer = setTimeout(() => fail('BMO signing-key database lookup timed out. Reload the bank page.'), 5000);
        /** @param {string} message */
        function fail(message) {
            abandoned = true;
            clearTimeout(timer);
            reject(authRequired(message));
        }
        request.onupgradeneeded = () => request.transaction?.abort();
        request.onblocked = () => fail('BMO signing-key database is blocked. Reload the bank page.');
        request.onerror = () => fail('BMO signing-key database is unavailable.');
        request.onsuccess = () => {
            clearTimeout(timer);
            if (abandoned) {
                request.result.close();
            } else {
                resolve(request.result);
            }
        };
    });
    try {
        if (!db.objectStoreNames.contains('dpop-keys')) {
            throw authRequired('BMO signing-key store is unavailable. Reload the bank page and sign in.');
        }
        const key = await new Promise((resolve, reject) => {
            const transaction = db.transaction('dpop-keys', 'readonly');
            const request = transaction.objectStore('dpop-keys').get(userId);
            const timer = setTimeout(() => {
                reject(authRequired('BMO signing-key read timed out. Reload the bank page and sign in.'));
                if (request.readyState === 'pending') transaction.abort();
            }, 5000);
            request.onerror = () => {
                clearTimeout(timer);
                reject(authRequired('Could not read the BMO signing key. Reload the bank page and sign in.'));
            };
            request.onsuccess = () => {
                clearTimeout(timer);
                resolve(request.result);
            };
        });
        if (!key?.jwk || !(key.privateKey instanceof CryptoKey) ||
            key.privateKey.algorithm.name !== 'RSA-PSS' || !key.privateKey.usages.includes('sign')) {
            throw authRequired('BMO signing key is unavailable or unsupported. Reload the bank page and sign in.');
        }
        return key;
    } finally {
        db.close();
    }
}

/** @param {Uint8Array} bytes */
function base64url(bytes) {
    return btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(''))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * @param {string} target
 * @param {string} method
 * @param {{jwk: JsonWebKey, privateKey: CryptoKey}} key
 * @param {string} [accessToken]
 */
async function createProof(target, method, key, accessToken) {
    /** @type {Record<string, string | number>} */
    const payload = { htu: target, htm: method, jti: crypto.randomUUID(), iat: Math.floor(Date.now() / 1000) };
    if (accessToken) {
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(accessToken));
        payload.ath = base64url(new Uint8Array(hash));
    }
    const header = { typ: 'dpop+jwt', alg: 'PS256', jwk: key.jwk };
    const unsigned = `${base64url(new TextEncoder().encode(JSON.stringify(header)))}.${base64url(new TextEncoder().encode(JSON.stringify(payload)))}`;
    const signature = await crypto.subtle.sign(
        { name: 'RSA-PSS', saltLength: 32 }, key.privateKey, new TextEncoder().encode(unsigned),
    );
    return `${unsigned}.${base64url(new Uint8Array(signature))}`;
}

async function getAuthentication() {
    const context = sessionContext();
    const accessToken = await getAccessToken();
    const key = await getSigningKey(context.userId);
    return { context, accessToken, key };
}

/**
 * @param {string} url
 * @param {RequestInit} options
 * @returns {Promise<any>}
 */
async function authenticatedJson(url, options) {
    const auth = await getAuthentication();
    const headers = new Headers(options.headers);
    headers.set('Authorization', `dpop ${auth.accessToken}`);
    headers.set('DPoP', await createProof(new URL(url).pathname, options.method || 'GET', auth.key, auth.accessToken));
    const current = sessionContext();
    if (auth.context.userId !== current.userId || auth.context.sessionId !== current.sessionId) {
        throw authRequired('BMO session changed during authentication. Reload the bank page and sign in.');
    }
    const response = await fetch(url, { ...options, headers, credentials: 'include' });
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            throw authRequired('BMO session expired. Sign in again and retry.');
        }
        throw new Error(`BMO API request failed: HTTP ${response.status}.`);
    }
    return response.json();
}

/**
 * Helper function to get a cookie value by name
 * @param {string} name - Cookie name
 * @returns {string | null}
 */
function getCookie(name) {
    const cookies = document.cookie.split(';');
    for (const cookie of cookies) {
        const [key, ...parts] = cookie.trim().split('=');
        if (key === name) {
            return decodeURIComponent(parts.join('='));
        }
    }
    return null;
}

/**
 * Helper function to generate a random request ID
 * @returns {string}
 */
function generateRequestId() {
    const randomHex = Math.random().toString(16).substring(2, 18);
    return `REQ_${randomHex}`;
}

/**
 * Helper function to get the current timestamp in ISO format
 * @returns {string}
 */
function getTimestamp() {
    return new Date().toISOString().substring(0, 23);
}

/**
 * Helper function to create the standard HdrRq object for BMO API requests
 * @returns {Object}
 */
function createHeaderRequest() {
    const mfaDeviceToken = getCookie('PMData');
    const userAgent = navigator.userAgent;

    return {
        ver: '1.0',
        channelType: 'OLB',
        appName: 'OLB',
        hostName: 'BDBN-HostName',
        clientDate: getTimestamp(),
        rqUID: generateRequestId(),
        clientSessionID: 'session-id',
        userAgent: userAgent,
        clientIP: '127.0.0.1',
        mfaDeviceToken: mfaDeviceToken || '',
    };
}

/**
 * Helper function to make API requests with proper headers
 * @param {string} url - API endpoint URL
 * @param {Object} body - Request body
 * @returns {Promise<any>}
 */
async function apiRequest(url, body) {
    const xsrfToken = getCookie('XSRF-TOKEN');

    return authenticatedJson(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json, text/plain, */*',
            'X-XSRF-TOKEN': xsrfToken || '',
            'X-ChannelType': 'OLB',
            'X-Request-ID': Object.values(body)[0].HdrRq.rqUID,
            'X-UI-Session-ID': '0.0.1',
            'X-App-Version': 'session-id',
            'X-App-Current-Path': '/banking/digital/accounts',
            'X-Original-Request-Time': new Date().toUTCString(),
        },
        body: JSON.stringify(body),
    });

}

/**
 * Retrieves the current session ID from cookies
 * @returns {string} The XSRF-TOKEN cookie value
 */
export function getSessionId() {
    // BMO uses XSRF-TOKEN as the primary session identifier
    const xsrfToken = getCookie('XSRF-TOKEN');
    if (!xsrfToken) {
        throw authRequired('Sign in to BMO online banking to load accounts.');
    }
    return xsrfToken;
}

/**
 * Helper function to call getMySummary API
 * @returns {Promise<any>}
 */
async function getMySummary() {
    const requestBody = {
        MySummaryRq: {
            HdrRq: createHeaderRequest(),
            BodyRq: {
                refreshProfile: 'N',
            },
        },
    };

    const response = await apiRequest(
        'https://www1.bmo.com/api/cdb/customer-product-and-service-directory/mysummary/getMySummary',
        requestBody
    );

    if (response.GetMySummaryRs?.HdrRs?.callStatus !== 'Success') {
        throw new Error('Failed to get summary: ' + (response.GetMySummaryRs?.HdrRs?.callStatus || 'Unknown error'));
    }

    return response.GetMySummaryRs.BodyRs;
}

/**
 * Retrieves the current profile information
 * @param {string} sessionId - The session ID
 * @returns {Promise<import('./bank.types.ts').Profile>}
 */
export async function getProfile(sessionId) {
    const bodyRs = await getMySummary();

    const credential = bodyRs.credential || '';
    const firstName = bodyRs.firstName || '';
    const lastName = bodyRs.lastName || '';
    const customerName = bodyRs.customerName || `${firstName} ${lastName}`.trim();

    return {
        sessionId,
        profileId: credential,
        profileName: customerName,
    };
}

/**
 * Normalize a BMO account URL to its Statements tab.
 * @param {string} href
 * @returns {string}
 */
function withStatementsTab(href) {
    const url = new URL(href, 'https://www1.bmo.com');
    if (url.hostname.endsWith('bmo.com')) {
        url.searchParams.set('tab', 'manage-statements');
    }
    url.hash = '';
    return url.toString();
}

/**
 * Find the bank page that shows statements for an account. BMO does not expose
 * the account-details URL in the summary response, so prefer the current page
 * when already on it, then any matching link on the accounts page.
 * @param {string} accountName
 * @param {string} accountMask
 * @returns {string}
 */
function statementUrlFor(accountName, accountMask) {
    try {
        const currentHref = typeof window !== 'undefined' && window.location
            ? window.location.href
            : '';
        if (currentHref.includes('/account-details/')) {
            return withStatementsTab(currentHref);
        }

        if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
            const links = Array.from(document.querySelectorAll('a[href*="/account-details/"]'));
            const digits = accountMask.replace(/\D/g, '').slice(-4);
            const normalizedName = accountName.toLowerCase();

            for (const candidate of links) {
                const anchor = /** @type {{ href?: string, textContent?: string | null }} */ (candidate);
                if (typeof anchor.href !== 'string') continue;

                const text = (anchor.textContent || '').toLowerCase();
                if ((digits && text.includes(digits)) || (normalizedName && text.includes(normalizedName))) {
                    return withStatementsTab(anchor.href);
                }
            }
        }
    } catch {
        // Fall through to the accounts landing page.
    }

    return 'https://www1.bmo.com/banking/digital/accounts';
}

/**
 * @param {import('./bank.types.ts').Profile} profile - The user profile
 * @returns {Promise<import('./bank.types.ts').Account[]>}
 */
export async function getAccounts(profile) {
    const bodyRs = await getMySummary();

    const accounts = [];
    const categories = bodyRs.categories || [];

    for (const category of categories) {
        const products = category.products || [];
        for (const product of products) {
            // Only include accounts that support eStatements
            if (product.menuOptions?.includes('VIEW_ESTATEMENTS')) {
                const accountNumber = product.accountNumber || '';
                // Extract last 4 digits from account number (synthetic format: "0000 0001-234")
                // Remove all non-digit characters and get last 4 digits
                const accountMask = accountNumber.replace(/\D/g, '').slice(-4);

                accounts.push({
                    profile,
                    accountId: `${category.categoryName}:${product.accountIndex}`,
                    accountName: product.productName || product.ocifAccountName || 'Unknown Account',
                    accountMask: accountMask,
                    accountType: mapAccountType(product.productName || '', category.categoryName || ''),
                    statementAcctType: product.productType || category.categoryName,
                    statementUrl: statementUrlFor(
                        product.productName || product.ocifAccountName || 'Unknown Account',
                        accountMask
                    ),
                });
            }
        }
    }

    return accounts;
}

/**
 * @param {import('./bank.types.ts').Account} account
 * @returns {Promise<import('./bank.types.ts').Statement[]>}
 */
export async function getStatements(account) {
    // Parse accountId to get the category and index; BMO's own UI uses the
    // product's productType (for example "MC" for Mastercard) as acctType.
    const [categoryName, accountIndexStr] = account.accountId.split(':');
    const accountIndex = parseInt(accountIndexStr, 10);
    const acctType = account.statementAcctType || categoryName;

    // Step 1: Get encrypted data token
    const encryptedDataRequest = {
        EStatementsEncryptedDataRq: {
            HdrRq: createHeaderRequest(),
            BodyRq: {
                acctType,
                inquiryAccountIndex: accountIndex,
            },
        },
    };

    const encryptedDataResponse = await apiRequest(
        'https://www1.bmo.com/api/cdb/document-services/estatements/getEStatementsEncryptedData',
        encryptedDataRequest
    );

    const responseHeader = encryptedDataResponse.GetEStatementsEncryptedDataRs?.HdrRs;
    if (responseHeader?.callStatus !== 'Success') {
        /** @type {Record<string, unknown>} */
        const header = responseHeader || {};
        const ignoredKeys = new Set([
            'callStatus', 'hostName', 'serverDate', 'rqUID',
            'mfaDeviceToken', 'mfaDeviceTokenExpire',
        ]);
        const details = Object.entries(header)
            .filter(([key]) => !ignoredKeys.has(key))
            .map(([key, value]) => `${key}=${String(value)}`)
            .join(', ');
        const status = header.callStatus ? String(header.callStatus) : 'Unknown error';
        throw new Error(
            `Failed to get encrypted statement data for ${acctType}:${accountIndex}: ${status}` +
            (details ? ` (${details})` : '') +
            '. Check that eStatements are enabled for this account in BMO online banking.'
        );
    }

    // Note the typo in the API response: "ecryptedData" instead of "encryptedData"
    const encryptedData = encryptedDataResponse.GetEStatementsEncryptedDataRs.BodyRs.ecryptedData;
    if (!encryptedData) {
        throw new Error('No encrypted data returned from API');
    }

    // Step 2: Get statement list by decrypting the token
    const statementListUrl = `https://www1.bmo.com/api/cdb/document-services/WebContentManager/getEDocumentsJSONList?encrypted_data=${encodeURIComponent(encryptedData)}`;
    const statementData = await authenticatedJson(statementListUrl, {
        method: 'GET',
        headers: {
            'Accept': 'application/json, text/plain, */*',
        },
    });

    const eDocuments = statementData.eDocuments || [];

    return eDocuments.map((/** @type {any} */ doc) => ({
        account,
        statementId: JSON.stringify({ dummyParams: doc.dummyParams, token: doc.token }),
        statementDate: new Date(doc.date).toISOString(),
    }));
}

/**
 * @param {import('./bank.types.ts').Statement} statement
 * @returns {Promise<Blob>}
 */
export async function downloadStatement(statement) {
    // Parse the statementId to get dummyParams and token
    const { dummyParams, token } = JSON.parse(statement.statementId);

    const downloadUrl = `https://www1.bmo.com/api/cdb/document-services/WebContentManager/DownloadEStatementInPDFBOSServlet?dummyParams=${encodeURIComponent(dummyParams)}&token=${encodeURIComponent(token)}&econfirmation=false`;

    const response = await fetch(downloadUrl, {
        method: 'GET',
        headers: {
            'Accept': 'application/pdf',
        },
        credentials: 'include',
    });

    if (!response.ok) {
        throw new Error(`Failed to download statement: ${response.status} ${response.statusText}`);
    }

    const blob = await response.blob();
    if (blob.type.split(';')[0].trim().toLowerCase() !== 'application/pdf' ||
        await blob.slice(0, 5).text() !== '%PDF-') {
        throw new Error('BMO did not return a PDF statement.');
    }
    return blob;
}

/**
 * List documents from BMO's Profile & Settings > Account documents archive.
 * These are separate from the eStatements attached to individual accounts.
 * @returns {Promise<import('./bank.types.ts').BankDocument[]>}
 */
export async function getDocuments() {
    const requestBody = {
        ListEDocRq: {
            HdrRq: createHeaderRequest(),
            BodyRq: {},
        },
    };

    const response = await apiRequest(
        'https://www1.bmo.com/api/cdb/document-services/edoc/listEDoc',
        requestBody
    );
    const header = response.ListEDocRs?.HdrRs;
    if (header?.callStatus !== 'Success') {
        throw new Error(`Failed to get account documents: ${header?.callStatus || 'Unknown error'}`);
    }

    const list = response.ListEDocRs?.BodyRs?.eDocList || [];
    return list.map((/** @type {any} */ doc) => ({
        documentId: String(doc.documentIdForView || ''),
        documentName: String(doc.documentName || 'Document'),
        documentCategory: String(doc.documentCategory || 'Other'),
        documentDate: String(doc.createdDate || ''),
        accountNumber: typeof doc.accountNumber === 'string' ? doc.accountNumber : undefined,
    })).filter((/** @type {import('./bank.types.ts').BankDocument} */ doc) => doc.documentId);
}

/**
 * Download one document from BMO's account document archive.
 * @param {import('./bank.types.ts').BankDocument} document
 * @returns {Promise<Blob>}
 */
export async function downloadDocument(document) {
    if (!document.documentId) {
        throw new Error('BMO document id is missing.');
    }

    const requestBody = {
        ViewEDocContentRq: {
            HdrRq: createHeaderRequest(),
            BodyRq: {
                documentIdForView: document.documentId,
            },
        },
    };

    const response = await apiRequest(
        'https://www1.bmo.com/api/cdb/document-services/edoc/viewEDocContent',
        requestBody
    );
    const header = response.ViewEDocContentRs?.HdrRs;
    if (header?.callStatus !== 'Success') {
        throw new Error(`Failed to get document content: ${header?.callStatus || 'Unknown error'}`);
    }

    const pdfBinary = response.ViewEDocContentRs?.BodyRs?.pdfBinary;
    if (typeof pdfBinary !== 'string' || !pdfBinary) {
        throw new Error('BMO did not return document content.');
    }

    const binary = atob(pdfBinary);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
        bytes[index] = binary.charCodeAt(index);
    }

    const blob = new Blob([bytes], { type: 'application/pdf' });
    if (await blob.slice(0, 5).text() !== '%PDF-') {
        throw new Error('BMO did not return a PDF document.');
    }
    return blob;
}

/**
 * Maps BMO product name and category to standard AccountType
 * @param {string} productName - Product name from API (e.g., "Chequing", "Savings", "Credit Card")
 * @param {string} categoryName - Category code from API (e.g., "BA", "CC", "LM", "IN")
 * @returns {import('./bank.types').AccountType}
 */
function mapAccountType(productName, categoryName) {
    const lowerName = productName.toLowerCase();

    // Map based on category first
    if (categoryName === 'CC') {
        return 'CreditCard';
    }

    if (categoryName === 'LM') {
        // Loans & Mortgages - both map to Loan type
        return 'Loan';
    }

    if (categoryName === 'IN') {
        return 'Investment';
    }

    // Bank Accounts (BA) - determine from product name
    if (lowerName.includes('cheq') || lowerName.includes('check')) {
        return 'Checking';
    }
    if (lowerName.includes('sav')) {
        return 'Savings';
    }

    // Default to Checking for bank accounts
    return 'Checking';
}
