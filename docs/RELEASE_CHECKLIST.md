# Release checklist

Run on the packed zip (`node tools/pack.mjs`, unzip to a clean folder, Load unpacked). Automated checks do not cover these.

- [ ] `npm test` and `npm run check` pass.
- [ ] At the cap, a sign-in popup (for example "Sign in with Google") opens normally.
- [ ] Quit Chrome with tabs open and reopen it: restored tabs are not redirected.
- [ ] Ctrl/Cmd+click a link at the cap: no pause is counted until you view that tab.
- [ ] Press Ctrl/Cmd+T at the cap and type straight away: the text lands in the pause page, not the address bar.
- [ ] With a link at the cap, Q, C, M, Enter and `/` work without clicking first.
- [ ] Setup: say no to the usage ping, then watch the service worker's Network tab: no requests to our server.
- [ ] Screenshots in `store-listing/screenshots/` and `site/images/` match the build.
- [ ] Read the current Chrome Web Store policy on replacing the new tab page and on search boxes. The blank-tab pause has a text box that builds Google search links. Unchecked so far.
