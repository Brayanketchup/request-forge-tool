# Request Forge

Request Forge is a Manifest V3 Chrome extension for authorized development and QA. It pauses selected Fetch/XHR traffic through the Chrome DevTools Protocol, lets a developer edit request data or replace a response, and then resumes the browser.

Request Forge runs locally in Chrome and does not transmit captured traffic to a remote service.

## What v0.1 supports

- A persistent Chrome side panel
- Attach to and detach from the active tab
- A dynamic endpoint list instead of an assumed `/api/` convention
- Request-stage editing of URL, method, headers, and body
- Structured editing for `application/x-www-form-urlencoded` variables
- `do_action`/`do` badges on URL-encoded request rows and one-click original continuation
- Method, URL, and form variables prioritized above collapsed request headers
- Formatting and validation for JSON request bodies
- Response-stage editing of HTTP status, headers, and text body
- Independent collapsible Request and Response lists with shared flow labels when Chrome exposes correlation data
- Original-request/original-response continuation
- Request cancellation
- Manual release mode, plus optional 30-second through 10-minute safety timeouts
- Session history for the current browser session

The extension does not edit a backend database. A modified request can cause the real backend to perform its normal action, while a modified response affects only what the attached frontend receives.

## Requirements

- Google Chrome 120 or newer
- Node.js 20 or newer
- npm

## Build and install

From the project directory:

```bash
npm install
npm run check
npm run build
```

Then install the unpacked build:

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project's `dist` directory.
5. Pin **Request Forge** if desired.
6. Open the development site, then click the extension icon to open its side panel.

After changing source files, run `npm run build` and click the extension's reload button on `chrome://extensions`.

## Using the interceptor

1. Open the website you are authorized to test.
2. Open the Request Forge side panel.
3. Add one or more endpoints and click **Save and apply**.
4. Click **Attach current tab**. Chrome will show its standard debugging banner.
5. Trigger the request in the webpage.
6. Select the paused request in the panel.
7. Continue it unchanged, edit and send it, or cancel it.
8. If continued, select its paused response.
9. Continue the real response or change its status, headers, and body before delivering it to the frontend.
10. Click **Detach** when finished.

Never leave production or sensitive workflows attached unintentionally. Use this extension only on systems you own or are explicitly authorized to test.

## Endpoint matching

Enter one endpoint per line. Lines beginning with `#` are ignored.

### Full endpoint

```text
https://app.example.test/catalog/navigation/
```

The extension matches the endpoint with no query string and with any query string. If you paste a plain URL containing `?`, the query portion is intentionally removed.

### Relative endpoint

```text
/orders/submit/
```

This matches that path on any HTTP or HTTPS host. It is useful across local, staging, and production-like environments.

### Advanced wildcard

```text
https://*.example.com/*/autocomplete/*
```

Patterns containing `*` are passed through as Chrome DevTools Protocol URL patterns. In CDP patterns, `*` matches zero or more characters, `?` matches one character, and `\` is the escape character.

### Discovery mode

**Match all requests** temporarily intercepts all matching resource types. Leave **Only Fetch and XHR** enabled unless you specifically need other resource types. Discovery mode can pause a large amount of traffic, so the safety timeout is especially important.

Changes to filter settings automatically continue anything already paused before applying the new patterns.

## Body handling

- JSON request bodies are formatted and must remain valid JSON before **Send modified** is allowed.
- URL-encoded form bodies are shown as editable variable/value rows and serialized back into the request.
- Other request formats, including multipart requests, are shown as a raw body when Chrome exposes one. Structured multipart editing is not part of v0.1.
- Response overrides are intended for textual API bodies such as JSON, HTML, XML, or plain text.
- Editable response capture is capped at approximately 1.5 MB to protect the extension UI and its session-storage budget.
- When a response is overridden, stale `Content-Length`, `Content-Encoding`, and `Transfer-Encoding` headers are removed because the replacement body is newly encoded.

## Safety behavior

Every captured request or response is a real paused network operation. In **Manual** mode it remains paused until you choose an action. The timed modes use an alarm to continue it after 30 seconds, 60 seconds, 2 minutes, 5 minutes, or 10 minutes. Detaching, disabling interception, or changing filters always continues currently paused traffic before changing debugger state.

Manual mode is useful for careful editing, but a forgotten request can leave the webpage waiting indefinitely. Use **Detach** as the escape hatch; it releases all paused traffic.

If the extension or browser is forcibly terminated, Chrome owns final cleanup of its debugger target. Reload the affected webpage before continuing a test.

## Development commands

```bash
npm run check  # Type-check and run unit tests
npm run build  # Recreate the unpacked extension in dist/
npm run clean  # Remove dist/
```

Source maps are included in `dist` for local debugging. To inspect the service worker, open the extension entry on `chrome://extensions` and click its **service worker** link.

## Project structure

```text
src/
├── background.ts       Debugger lifecycle, CDP commands, state, and timeouts
├── config.ts           Defaults and safety limits
├── encoding.ts         Header and UTF-8/base64 conversion helpers
├── encoding.test.ts    Unit tests for encoding and header helpers
├── manifest.json       Manifest V3 definition copied into dist
├── matching.ts         User endpoint parsing and CDP pattern construction
├── matching.test.ts    Unit tests for endpoint behavior
├── request-data.ts     Extracts useful form-action labels for the traffic list
├── request-data.test.ts Unit tests for form-action labels
├── types.ts            Shared messages and state models
└── panel/
    ├── panel.html      Side-panel markup
    ├── panel.css       Side-panel presentation
    └── panel.ts        Rendering, editors, validation, and commands
scripts/
├── prepare-dist.mjs    Recreates dist and copies static assets
└── clean.mjs           Removes generated output
```

## Known v0.1 limitations

- One attached tab at a time
- No request replay, reusable mock rules, or long-term history
- No structured multipart editor
- Header editing uses a name/value map, so duplicate header names are not preserved in an override
- Text-oriented response editing; binary response replacement is not supported
- Chrome DevTools and this extension both use the debugger protocol, so opening DevTools for the attached tab can detach the extension
- Redirect bodies and some empty responses are not available through `Fetch.getResponseBody`

## Technical references

- [Chrome `debugger` API](https://developer.chrome.com/docs/extensions/reference/api/debugger)
- [Chrome Side Panel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
- [Chrome DevTools Protocol Fetch domain](https://chromedevtools.github.io/devtools-protocol/tot/Fetch/)

## Scope

The project must remain focused on transparent, authorized frontend/backend debugging. Credential collection, cookie extraction, stealth, anti-detection, authentication bypass, CAPTCHA bypass, and similar capabilities are explicitly out of scope.
