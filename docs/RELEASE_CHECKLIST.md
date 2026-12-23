# Release checklist

Run on the packed zip (`node tools/pack.mjs`, unzip to a clean folder, Load unpacked). `npm test` does not cover these.

Last run 2026-12-23 on the v1.0.0 zip, headless with a throwaway profile. Unticked items need a person at a real Chrome window.

- [x] `npm test` and `npm run check` pass.
- [x] At the cap, a sign-in popup opens normally. (Tested with a local popup window, not a real Google sign-in.)
- [ ] Quit Chrome with tabs open and reopen it: restored tabs are not redirected. Then wait at least 15 seconds and press Ctrl/Cmd+T: it pauses. (Automation could not test this: restored tabs never reached the extension.)
- [x] Ctrl/Cmd+click a link at the cap: no pause is counted until you view that tab.
- [ ] Press Ctrl/Cmd+T at the cap and type straight away: the text lands in the pause page, not the address bar.
- [x] With a link at the cap, Q, C, M, Enter and `/` work without clicking first.
- [x] After the Pro unlock delay, focus returns to Shelve. (Tested on a copy with the licence check forced on.)
- [x] Setup: say no to the usage ping, then watch the service worker's Network tab: no requests to our server.
- [x] Screenshots in `store-listing/screenshots/` and `site/images/` match the build. (Rendered by `tools/preview/shots.sh` with sample data.)
- [x] Read the Chrome Web Store policy on new tab pages and search. Typed text on a blank tab is now web addresses only, with no search. One risk remains: [API Use](https://developer.chrome.com/docs/webstore/program-policies/policies#api_use) bars overriding the New Tab page except through the URL Overrides API, and at the cap the extension redirects a new tab to the pause page.

Known limit: tabs opened in the first 10 seconds after Chrome starts, or after the extension is installed, updated or re-enabled, are not paused.
