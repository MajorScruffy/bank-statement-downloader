/**
 * Presentational layer for the popup. It has no side effects and knows nothing
 * about messaging: it turns a PopupState into DOM nodes.
 *
 * @typedef {import('./popup.type').PopupState} PopupState
 * @typedef {import('./popup.type').BulkView} BulkView
 * @typedef {import('../bank/bank.types').Account} Account
 * @typedef {import('../bank/bank.types').Statement} Statement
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
 * @param {string} isoDateString
 * @returns {string}
 */
export function formatDate(isoDateString) {
    const [year, month, day] = isoDateString.split('T')[0].split('-');
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    return date.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
    });
}

/**
 * @param {string | undefined} value
 * @returns {string | null}
 */
function safeExternalUrl(value) {
    if (!value) return null;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' ? url.toString() : null;
    } catch {
        return null;
    }
}

/**
 * @param {string} accountType
 * @returns {string}
 */
function formatAccountType(accountType) {
    return accountType
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/^./, character => character.toUpperCase());
}

/**
 * @param {string} accountType
 * @returns {string}
 */
function accountIcon(accountType) {
    /** @type {Record<string, string>} */
    const icons = {
        Checking: '$',
        Savings: '◎',
        CreditCard: '▭',
        Loan: '◷',
        Investment: '↗',
    };
    return icons[accountType] || formatAccountType(accountType).slice(0, 1);
}

/**
 * @param {number} width
 * @returns {HTMLElement}
 */
function skeletonLine(width) {
    return el('span', { className: 'skeleton-line', attrs: { style: `width:${width}%` } });
}

/**
 * @returns {HTMLElement}
 */
function skeletonAccount() {
    return el('div', { className: 'account-card skeleton-card' }, [
        el('div', { className: 'account-row' }, [
            el('span', { className: 'skeleton-avatar' }),
            el('span', { className: 'account-main' }, [
                skeletonLine(46),
                skeletonLine(28),
            ]),
        ]),
    ]);
}

/**
 * @returns {HTMLElement}
 */
function renderLoading() {
    const wrapper = el('div', { className: 'stack' });
    for (let index = 0; index < 3; index++) {
        wrapper.appendChild(skeletonAccount());
    }
    return wrapper;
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
 * @param {Statement} statement
 * @param {PopupState} state
 * @returns {HTMLElement}
 */
function renderStatementRow(statement, state) {
    const download = state.downloads[statement.statementId];
    /** @type {Record<string, string>} */
    const statusLabels = {
        loading: 'Downloading…',
        done: 'Saved',
        error: 'Failed',
    };
    const statusText = download
        ? statusLabels[download.status]
        : 'PDF';
    const statusClass = download ? `is-${download.status}` : '';

    return el('button', {
        className: 'statement-row',
        attrs: { type: 'button' },
        dataset: { action: 'download-statement', statementId: statement.statementId },
    }, [
        el('span', { className: 'statement-date', text: formatDate(statement.statementDate) }),
        el('span', { className: `statement-status ${statusClass}`, text: statusText }),
    ]);
}

/**
 * @param {Account} account
 * @param {PopupState} state
 * @param {string} label
 * @returns {HTMLElement}
 */
function renderStatementsHeader(account, state, label) {
    const children = [
        el('span', { className: 'statements-title', text: label }),
    ];

    const statementUrl = safeExternalUrl(account.statementUrl);
    if (statementUrl) {
        children.push(el('a', {
            className: 'bank-link',
            text: `Open on ${state.bankName}`,
            attrs: {
                href: statementUrl,
                target: '_blank',
                rel: 'noreferrer noopener',
            },
        }));
    }

    const bulk = state.bulk;
    const isThisAccount = bulk.currentAccountId === account.accountId;
    const downloadLabel = bulk.status === 'downloading' && isThisAccount
        ? `Downloading ${bulk.current}/${bulk.total}`
        : 'Download all';

    children.push(el('button', {
        className: 'button button-small',
        text: downloadLabel,
        attrs: {
            type: 'button',
            disabled: bulk.status === 'downloading' ? '' : undefined,
        },
        dataset: { action: 'download-account', accountId: account.accountId },
    }));

    return el('div', { className: 'statements-header' }, children);
}

/**
 * @param {Account} account
 * @param {PopupState} state
 * @param {string} panelId
 * @returns {HTMLElement}
 */
function renderStatements(account, state, panelId) {
    const view = state.statements[account.accountId] || { status: 'idle', items: [] };

    if (view.status === 'idle' || view.status === 'loading') {
        const skeleton = el('div', { className: 'statement-skeleton' });
        for (let index = 0; index < 4; index++) {
            skeleton.appendChild(skeletonLine(70 - index * 7));
        }
        return el('div', { className: 'statements-panel', attrs: { id: panelId } }, [
            renderStatementsHeader(account, state, 'Statements'),
            skeleton,
        ]);
    }

    if (view.status === 'error') {
        return el('div', { className: 'statements-panel', attrs: { id: panelId } }, [
            renderStatementsHeader(account, state, 'Statements'),
            renderErrorPanel(
                view.error?.message || "Couldn't load statements.",
                view.error?.detail
            ),
        ]);
    }

    const label = view.items.length === 1
        ? '1 statement'
        : `${view.items.length} statements`;
    const list = el('div', { className: 'statement-list' });
    for (const statement of view.items) {
        list.appendChild(renderStatementRow(statement, state));
    }

    return el('div', { className: 'statements-panel', attrs: { id: panelId } }, [
        renderStatementsHeader(account, state, label),
        view.items.length === 0
            ? el('p', { className: 'empty-text', text: 'No statements available' })
            : list,
    ]);
}

/**
 * @param {Account} account
 * @param {PopupState} state
 * @param {number} index
 * @returns {HTMLElement}
 */
function renderAccount(account, state, index) {
    const expanded = state.expandedAccountId === account.accountId;
    const panelId = `statements-${index}`;
    const view = state.statements[account.accountId];
    const typeLabel = formatAccountType(account.accountType);
    const countLabel = view?.status === 'ready'
        ? `${view.items.length} statement${view.items.length === 1 ? '' : 's'}`
        : typeLabel;

    const row = el('button', {
        className: 'account-row',
        attrs: {
            type: 'button',
            'aria-expanded': String(expanded),
            'aria-controls': panelId,
        },
        dataset: { action: 'toggle-account', accountId: account.accountId },
    }, [
        el('span', { className: 'account-icon', text: accountIcon(account.accountType) }),
        el('span', { className: 'account-main' }, [
            el('span', { className: 'account-name', text: account.accountName }),
            el('span', { className: 'account-meta', text: `${countLabel}  ••${account.accountMask}` }),
        ]),
        el('span', { className: 'chevron', attrs: { 'aria-hidden': 'true' }, text: '⌄' }),
    ]);

    const card = el('section', {
        className: `account-card${expanded ? ' is-expanded' : ''}`,
    }, [row]);

    if (expanded) card.appendChild(renderStatements(account, state, panelId));
    return card;
}

/**
 * @param {PopupState} state
 * @returns {HTMLElement | DocumentFragment}
 */
function renderReady(state) {
    if (state.accounts.length === 0) {
        return el('p', { className: 'empty-state', text: 'No accounts found for this bank session.' });
    }

    const wrapper = el('div', { className: 'stack' });
    state.accounts.forEach((account, index) => {
        wrapper.appendChild(renderAccount(account, state, index));
    });
    return wrapper;
}

/**
 * Replace the app root with the current view state.
 * @param {HTMLElement} root
 * @param {PopupState} state
 */
export function renderPopup(root, state) {
    const scrollTop = document.scrollingElement?.scrollTop ?? 0;

    /** @type {HTMLElement | DocumentFragment} */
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
                state.error?.message || "Couldn't load accounts.",
                state.error?.detail
            );
            break;
        case 'ready':
        default:
            content = renderReady(state);
            break;
    }

    root.replaceChildren(content);
    if (document.scrollingElement) document.scrollingElement.scrollTop = scrollTop;
}

/**
 * @param {HTMLButtonElement | null} button
 * @param {boolean} busy
 */
export function setRefreshBusy(button, busy) {
    if (!button) return;
    button.disabled = busy;
    button.classList.toggle('is-busy', busy);
    button.setAttribute('aria-busy', String(busy));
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
            ? `Downloading ${bulk.current}/${bulk.total}`
            : 'Preparing…';
    } else if (bulk.status === 'done') {
        button.textContent = `Saved ${bulk.total - bulk.failed}`;
    } else if (bulk.status === 'error') {
        button.textContent = 'Download failed';
    } else {
        button.textContent = 'Download all';
    }
}
