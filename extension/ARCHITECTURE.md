# Extension architecture

The extension is split into four small layers so the bank-specific code, browser
plumbing, application state and presentation can change independently.

## Layers

1. **Content scripts** (`content.mjs`, `bank/*.mjs`)
   Run in the authenticated bank page. They hold the only code that reads the
   page's session artifacts and calls bank APIs. Bank modules expose the shared
   contract from `bank/bank.types.ts`. BMO implements both eStatement download
   and the separate account-document archive; other banks continue to expose
   statements only.

2. **Background service worker** (`background.mjs`, `background-utils.mjs`)
   Owns cross-tab coordination and saving files:
   - Popup messages carry an explicit `tabId`; the worker never guesses the
     active tab.
   - PDFs are saved with `chrome.downloads.download()` under the user's Downloads
     folder: `Early/<Bank>/<Account>-<Mask>/YYYY-MM.pdf` for statements and
     `Early/<Bank>/Documents/YYYY-MM-<Category>-<Name>.pdf` for other documents.
     Blob URLs are created in the popup and revoked here when each download
     finishes, since MV3 service workers do not provide `createObjectURL`.
   - `chrome.storage.session` caches accounts and statements for 15 minutes.
     Session tokens are hashed for cache keys and stripped from cached payloads,
     then restored from the live content script on read.
   - Concurrent work for the same cache key is coalesced, and a fresh account
     load warms the statement cache with a bounded prefetch.
   - Cross-origin `requestFetch` calls are accepted only from content scripts on
     supported bank pages and only for destinations covered by the manifest.

3. **Popup controller** (`popup.mjs`)
   Holds a single `PopupState`, resolves the target tab, sends messages and
   handles user actions. It has no DOM-building logic. On a page that is not a
   supported bank site it shows the bank picker from `banks.mjs`; on a bank
   page it checks the session before showing the **Download all** action, so an
   unauthenticated page gets a sign-in button instead. The check is shared by
   every bank: a usable session id must also load the bank's profile. The
   sign-in URL always comes from the bank catalog in `banks.mjs`. Download all
   collects statements and documents, sequences every save, and tracks progress
   in `PopupState.bulk`.

4. **Popup view** (`popup-view.mjs`)
   Pure presentation: turns `PopupState` into DOM nodes using safe
   `createElement`/`textContent` calls. It performs no I/O, and owns the header
   so the Download all button exists only on the ready screen. For debugging,
   the popup can be opened as a tab with `?tabId=<bank tab id>`.

## Data flow

```text
popup.mjs --{action, tabId}--> background.mjs --{action}--> content.mjs --> bank API
     ^                              |                              |
     |                              v                              v
     +-------- PopupState <-- response / error <-- cache + dedupe <--+
```

Errors keep structured details (`AUTH_REQUIRED`, `CONTENT_SCRIPT_MISSING`,
`bankId`, `tabId`) across every hop so the view can show a friendly message
without losing technical information for diagnostics. The popup resolves the
sign-in URL from `bankId` using the bank catalog.

## Tests

`tests/background-utils.test.mjs` covers URL/sender policy, session-safe cache
serialization, TTL expiry and in-flight deduplication. Bank modules and their
message protocol remain covered by the existing per-bank tests.
