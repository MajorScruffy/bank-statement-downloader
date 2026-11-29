/**
 * Presentational layer for the popup. It has no side effects and knows nothing
 * about messaging: it turns a PopupState into DOM nodes.
 *
 * @typedef {import('./popup.type').PopupState} PopupState
 * @typedef {import('./popup.type').BulkView} BulkView
 */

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
 * @returns {HTMLElement}
 */
function renderLoading() {
    return el('div', { className: 'status-card' }, [
        el('span', { className: 'status-spinner', attrs: { 'aria-hidden': 'true' } }),
        el('span', { text: 'Preparing your bank page…' }),
    ]);
}

/**
 * @param {string} message
 * @param {string} [detail]
 * @returns {HTMLElement}
 */
function renderErrorPanel(message, detail) {
    const body = el('p', { className: 'panel-text', text: message });

    if (!detail) {
        return el('section', { className: 'panel panel-error' }, [body]);
    }

    const summary = el('summary', { text: 'Technical details' });
    const code = el('code', { text: detail });
    const details = el('details', { className: 'panel-details' }, [summary, code]);
    return el('section', { className: 'panel panel-error' }, [body, details]);
}

/**
 * @param {PopupState} state
 * @returns {HTMLElement}
 */
function renderAuthPanel(state) {
    const auth = state.auth || { bankName: state.bankName };
    const children = [
        el('h2', { className: 'panel-title', text: `Sign in to ${auth.bankName}` }),
        el('p', {
            className: 'panel-text',
            text: auth.message || `Open ${auth.bankName} online banking, sign in, then reopen this popup.`,
        }),
    ];

    if (auth.loginUrl) {
        children.push(el('button', {
            className: 'button button-primary',
            text: `Open ${auth.bankName} online banking`,
            attrs: { type: 'button' },
            dataset: { action: 'sign-in' },
        }));
    }

    return el('section', { className: 'panel' }, children);
}

/**
 * @param {PopupState} state
 * @returns {HTMLElement}
 */
function renderReloadPanel(state) {
    return el('section', { className: 'panel' }, [
        el('h2', { className: 'panel-title', text: 'Reload this bank page' }),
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
    ]);
}

/**
 * @param {BulkView} bulk
 * @param {string} bankName
 * @returns {HTMLElement}
 */
function renderBulkCard(bulk, bankName) {
    const children = [];

    if (bulk.status === 'downloading') {
        const percent = bulk.total > 0 ? Math.round((bulk.current / bulk.total) * 100) : 0;
        children.push(
            el('h2', { className: 'status-title', text: 'Downloading documents' }),
            el('p', {
                className: 'status-text',
                text: bulk.message || `${Math.max(0, bulk.current - bulk.failed)} of ${bulk.total} saved.`,
            }),
            el('div', { className: 'progress-track' }, [
                el('span', {
                    className: 'progress-fill',
                    attrs: { style: `width:${Math.min(100, Math.max(0, percent))}%` },
                }),
            ])
        );
    } else if (bulk.status === 'done') {
        children.push(
            el('h2', { className: 'status-title', text: 'All done' }),
            el('p', {
                className: 'status-text',
                text: `Saved ${Math.max(0, bulk.total - bulk.failed)} files under Early/${bankName}/.`,
            })
        );
    } else if (bulk.status === 'error') {
        children.push(
            el('h2', { className: 'status-title', text: 'Download stopped' }),
            el('p', { className: 'status-text', text: bulk.message || 'No files were saved.' })
        );
    } else {
        children.push(
            el('h2', { className: 'status-title', text: 'Ready to download' }),
            el('p', {
                className: 'status-text',
                text: 'Statements and account documents will be saved under your Downloads folder.',
            }),
            el('p', { className: 'status-hint', text: `Early/${bankName}/` })
        );
    }

    return el('section', { className: 'status-card' }, children);
}

/**
 * Replace the app root with the current view state.
 * @param {HTMLElement} root
 * @param {PopupState} state
 */
export function renderPopup(root, state) {
    /** @type {HTMLElement} */
    let content;
    switch (state.screen) {
        case 'loading':
            content = renderLoading();
            break;
        case 'auth':
            content = renderAuthPanel(state);
            break;
        case 'reload':
            content = renderReloadPanel(state);
            break;
        case 'error':
            content = renderErrorPanel(
                state.error?.message || "Couldn't load your bank.",
                state.error?.detail
            );
            break;
        case 'ready':
        default:
            content = renderBulkCard(state.bulk, state.bankName);
            break;
    }

    root.replaceChildren(content);
}

/**
 * @param {HTMLButtonElement | null} button
 * @param {BulkView} bulk
 */
export function setBulkButton(button, bulk) {
    if (!button) return;

    button.disabled = bulk.status === 'downloading';
    button.classList.toggle('is-busy', bulk.status === 'downloading');
    button.setAttribute('aria-busy', String(bulk.status === 'downloading'));

    if (bulk.status === 'downloading') {
        button.textContent = bulk.total > 0
            ? `${bulk.current}/${bulk.total}`
            : 'Preparing…';
    } else if (bulk.status === 'done') {
        button.textContent = `Saved ${Math.max(0, bulk.total - bulk.failed)}`;
    } else if (bulk.status === 'error') {
        button.textContent = 'Try again';
    } else {
        button.textContent = 'Download all';
    }
}
