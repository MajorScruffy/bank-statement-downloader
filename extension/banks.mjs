/**
 * Supported banks and the pages where a user can sign in.
 *
 * The popup needs this list before a bank page is open, so the links live here
 * instead of in the bank modules (which are only injected into bank pages).
 *
 * @typedef {Readonly<{ bankId: string, name: string, loginUrl: string }>} BankLink
 */

/**
 * @type {readonly BankLink[]}
 */
export const BANKS = Object.freeze([
    Object.freeze({ bankId: 'american_express', name: 'American Express', loginUrl: 'https://www.americanexpress.com/en-us/account/login' }),
    Object.freeze({ bankId: 'bank_of_america', name: 'Bank of America', loginUrl: 'https://www.bankofamerica.com/' }),
    Object.freeze({ bankId: 'bmo', name: 'BMO', loginUrl: 'https://www1.bmo.com/' }),
    Object.freeze({ bankId: 'chase', name: 'Chase', loginUrl: 'https://www.chase.com/' }),
    Object.freeze({ bankId: 'chime', name: 'Chime', loginUrl: 'https://app.chime.com/login/' }),
    Object.freeze({ bankId: 'citi', name: 'Citi', loginUrl: 'https://www.citi.com/' }),
    Object.freeze({ bankId: 'discover', name: 'Discover', loginUrl: 'https://www.discover.com/' }),
    Object.freeze({ bankId: 'disnat', name: 'Disnat', loginUrl: 'https://tmw.secure.vmd.ca/s9web/' }),
    Object.freeze({ bankId: 'eq_bank', name: 'EQ Bank', loginUrl: 'https://secure.eqbank.ca/login' }),
    Object.freeze({ bankId: 'fidelity', name: 'Fidelity', loginUrl: 'https://www.fidelity.com/' }),
    Object.freeze({ bankId: 'first_tech_fcu', name: 'First Tech Federal Credit Union', loginUrl: 'https://www.firsttechfed.com/' }),
    Object.freeze({ bankId: 'hsbc_us', name: 'HSBC US', loginUrl: 'https://www.us.hsbc.com/' }),
    Object.freeze({ bankId: 'mbna_ca', name: 'MBNA Canada', loginUrl: 'https://www.mbna.ca/' }),
    Object.freeze({ bankId: 'paypal', name: 'PayPal', loginUrl: 'https://www.paypal.com/signin' }),
    Object.freeze({ bankId: 'questrade', name: 'Questrade', loginUrl: 'https://login.questrade.com/account/login' }),
    Object.freeze({ bankId: 'simplii', name: 'Simplii Financial', loginUrl: 'https://online.simplii.com/ebm-resources/public/client/web/index.html' }),
    Object.freeze({ bankId: 'sofi', name: 'SoFi', loginUrl: 'https://login.sofi.com/' }),
    Object.freeze({ bankId: 'tangerine', name: 'Tangerine', loginUrl: 'https://www.tangerine.ca/app/#/login' }),
    Object.freeze({ bankId: 'td_bank', name: 'TD Bank (EasyWeb)', loginUrl: 'https://easyweb.td.com/' }),
    Object.freeze({ bankId: 'td_broker', name: 'TD Direct Investing (WebBroker)', loginUrl: 'https://webbroker.td.com/' }),
    Object.freeze({ bankId: 'us_bank', name: 'US Bank', loginUrl: 'https://www.usbank.com/' }),
    Object.freeze({ bankId: 'wealthsimple', name: 'Wealthsimple', loginUrl: 'https://my.wealthsimple.com/app/login' }),
    Object.freeze({ bankId: 'wise', name: 'Wise', loginUrl: 'https://wise.com/login' }),
]);

/** @type {Map<string, BankLink>} */
const byId = new Map(BANKS.map(bank => [bank.bankId, bank]));

/**
 * @param {string | undefined} bankId
 * @returns {BankLink | undefined}
 */
export function getBankLink(bankId) {
    return bankId ? byId.get(bankId) : undefined;
}

/**
 * Resolve the sign-in URL for an auth error. Every bank uses this same lookup,
 * so the picker and the signed-out prompt cannot drift apart.
 * @param {string | undefined} bankId
 * @param {string | undefined} [providedUrl]
 * @returns {string | undefined}
 */
export function getSignInUrl(bankId, providedUrl) {
    return providedUrl ?? getBankLink(bankId)?.loginUrl;
}
