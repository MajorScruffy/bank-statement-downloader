/**
 * Presentational layer for the popup. It has no side effects and knows nothing
 * about messaging: it turns a PopupState into DOM nodes.
 *
 * Every screen has exactly one h1 in the header. Body content is rendered
 * directly under it, without a nested card or a second heading.
 *
 * @typedef {import('./popup.type').PopupState} PopupState
 * @typedef {import('./popup.type').BulkView} BulkView
 */

import { BANKS } from './banks.mjs';

/**
 * @param {string} tag
 * @param {Record<string, any>} [options]
 * @param {HTMLElement[]} [children]
 * @returns {HTMLElement}
 */
function el(tag, options = {}, children = []) {
    const node = document.createElement(tag);

    if (options.className) node.className = options.className;
    if (options.text !== undefined) node.textContent = String(options.text);

    if (options.attrs) {
        for (const [name, value] of Object.entries(options.attrs)) {
            if (value !== undefined && value !== null) node.setAttribute(name, String(value));
        }
    }

    if (options.dataset) {
        for (const [name, value] of Object.entries(options.dataset)) {
            if (value !== undefined && value !== null) node.dataset[name] = String(value);
        }
    }

    for (const child of children) {
        if (child) node.appendChild(child);
    }

    return node;
}

/**
 * @param {string} message
 * @returns {HTMLElement[]}
 */
function renderLoading(message) {
    return [
        el('div', { className: 'loading-line' }, [
            el('span', { className: 'status-spinner', attrs: { 'aria-hidden': 'true' } }),
            el('span', { text: message }),
        ]),
    ];
}

/**
 * @param {string} message
 * @param {string} [detail]
 * @returns {HTMLElement[]}
 */
function renderError(message, detail) {
    const nodes = [
        el('p', { className: 'panel-text panel-error-text', text: message }),
    ];

    if (detail) {
        nodes.push(el('details', { className: 'panel-details' }, [
            el('summary', { text: 'Technical details' }),
            el('code', { text: detail }),
        ]));
    }

    return nodes;
}

/**
 * @param {BulkView} bulk
 * @returns {string}
 */
function bulkButtonLabel(bulk) {
    if (bulk.status === 'downloading') {
        return bulk.total > 0 ? `${bulk.current}/${bulk.total}` : 'Preparing…';
    }
    if (bulk.status === 'done') return `Saved ${Math.max(0, bulk.total - bulk.failed)}`;
    if (bulk.status === 'error') return 'Try again';
    return 'Download all';
}

/**
 * The single heading belongs to the current screen. In particular, a bank
 * picker or a sign-in prompt must never offer a Download all action.
 * @param {PopupState} state
 * @returns {HTMLElement}
 */
function renderHeader(state) {
    /** @type {Record<PopupState['screen'], string>} */
    const titles = {
        loading: 'Checking this page…',
        'choose-bank': 'Choose a bank',
        ready: 'Bank documents',
        auth: 'Sign in needed',
        reload: 'Reload the bank page',
        error: 'Bank documents',
    };

    const children = [el('h1', { text: titles[state.screen] })];

    if (state.screen === 'ready') {
        const busy = state.bulk.status === 'downloading';
        children.push(el('button', {
            className: `button button-compact${busy ? ' is-busy' : ''}`,
            text: bulkButtonLabel(state.bulk),
            attrs: {
                type: 'button',
                disabled: busy ? '' : undefined,
                'aria-busy': String(busy),
            },
            dataset: { action: 'download-all' },
        }));
    }

    return el('header', { className: 'header' }, children);
}

/**
 * @returns {HTMLElement[]}
 */
function renderBankPicker() {
    const buttons = BANKS.map(bank => el('button', {
        className: 'button button-bank',
        text: bank.name,
        attrs: { type: 'button' },
        dataset: { action: 'open-bank', bankId: bank.bankId },
    }));

    return [
        el('p', {
            className: 'panel-text',
            text: 'Sign in on your bank’s website, then reopen this popup to download statements and documents.',
        }),
        el('div', { className: 'bank-list' }, buttons),
    ];
}

/**
 * @param {PopupState} state
 * @returns {HTMLElement[]}
 */
function renderAuth(state) {
    const auth = state.auth || { bankName: state.bankName };
    const nodes = [
        el('p', {
            className: 'panel-text',
            text: auth.message || `Open ${auth.bankName} online banking, sign in, then reopen this popup.`,
        }),
    ];

    if (auth.loginUrl) {
        nodes.push(el('button', {
            className: 'button button-primary',
            text: `Open ${auth.bankName} sign-in page`,
            attrs: { type: 'button' },
            dataset: { action: 'sign-in' },
        }));
    }

    return nodes;
}

/**
 * @returns {HTMLElement[]}
 */
function renderReload() {
    return [
        el('p', {
            className: 'panel-text',
            text: 'The extension was updated, or this page loaded before it was ready. Reload the page, then reopen this popup.',
        }),
        el('button', {
            className: 'button button-primary',
            text: 'Reload page',
            attrs: { type: 'button' },
            dataset: { action: 'reload-page' },
        }),
    ];
}

/**
 * @param {BulkView} bulk
 * @param {string} bankName
 * @returns {HTMLElement[]}
 */
function renderBulk(bulk, bankName) {
    /** @type {Record<BulkView['status'], string>} */
    const titles = {
        downloading: 'Downloading documents',
        done: 'All done',
        error: 'Download stopped',
        idle: 'Ready to download',
    };

    const nodes = [el('p', { className: 'status-title', text: titles[bulk.status] })];

    if (bulk.status === 'downloading') {
        nodes.push(
            el('p', {
                className: 'status-text',
                text: bulk.message || `${Math.max(0, bulk.current - bulk.failed)} of ${bulk.total} saved.`,
            }),
            el('div', { className: 'progress-track' }, [
                el('span', {
                    className: 'progress-fill',
                    attrs: {
                        style: `width:${Math.min(100, Math.max(0, bulk.total > 0 ? (bulk.current / bulk.total) * 100 : 0))}%`,
                    },
                }),
            ])
        );
    } else if (bulk.status === 'done') {
        nodes.push(el('p', {
            className: 'status-text',
            text: `Saved ${Math.max(0, bulk.total - bulk.failed)} files under Early/${bankName}/.`,
        }));
    } else if (bulk.status === 'error') {
        nodes.push(el('p', {
            className: 'status-text',
            text: bulk.message || 'No files were saved.',
        }));
    } else {
        nodes.push(
            el('p', {
                className: 'status-text',
                text: 'Statements and account documents will be saved under your Downloads folder.',
            }),
            el('p', { className: 'status-hint', text: `Early/${bankName}/` })
        );
    }

    return nodes;
}

/**
 * @param {PopupState} state
 * @returns {HTMLElement[]}
 */
function renderContent(state) {
    switch (state.screen) {
        case 'choose-bank':
            return renderBankPicker();
        case 'loading':
            return renderLoading('This may take a moment.');
        case 'auth':
            return renderAuth(state);
        case 'reload':
            return renderReload();
        case 'error':
            return renderError(
                state.error?.message || "Couldn't load your bank.",
                state.error?.detail
            );
        case 'ready':
        default:
            return renderBulk(state.bulk, state.bankName);
    }
}

/**
 * Replace the app root with the current view state.
 * @param {HTMLElement} root
 * @param {PopupState} state
 */
export function renderPopup(root, state) {
    root.replaceChildren(renderHeader(state), ...renderContent(state));
}
