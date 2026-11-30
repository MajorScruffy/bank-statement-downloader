/**
 * Error raised when a bank page cannot provide an authenticated session.
 *
 * The extension uses the structured bank id to resolve the shared sign-in URL
 * and show a prompt instead of exposing an internal error string. Bank modules
 * stay responsible for their own session details; this module only carries the
 * error across messaging.
 */
export class AuthRequiredError extends Error {
    /**
     * @param {string} message
     * @param {{ bankId?: string, loginUrl?: string }} [details]
     */
    constructor(message, details = {}) {
        super(message);
        this.name = 'AuthRequiredError';
        /** @type {'AUTH_REQUIRED'} */
        this.code = 'AUTH_REQUIRED';
        /** @type {string | undefined} */
        this.bankId = details.bankId;
        /** @type {string | undefined} */
        this.loginUrl = details.loginUrl;
    }
}
