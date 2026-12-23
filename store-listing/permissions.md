# Permission justifications (Chrome Web Store review form)

- **tabs** - count open tabs against the user's cap, display page titles on the intercept and shelf, save project snapshots, and close or reopen tabs.
- **storage** - save the tab cap, GTD shelf, project snapshots, streak, Research Burst timer, local insights, and per-domain reasons locally on the user's device; nothing syncs to our servers.
- **alarms** - schedule the once-daily anonymous usage ping (install ID and day only, strictly opt-in), morning and evening rituals, snooze wakeups, and 30-minute Research Burst expiration.
- **favicon** - render local cached site icons on the intercept screen and GTD shelf via Chrome's built-in /_favicon/ endpoint so users recognize tabs quickly without making external icon requests.
- **scripting** - register optional Pro feed-filter content scripts at runtime only after the user activates a valid Pro key and explicitly grants per-site optional host permission. Keeps all site hosts out of install-time permissions.
- **host_permissions (`https://deepwork-tab-ping.kumarbharath63.workers.dev/*` - update when custom domain is bound)** - send the once-daily anonymous retention ping (install ID and day only, opt-in) and forget-ID deletion request. No browsing data or URLs are ever transmitted.
- **optional_host_permissions (`*://www.youtube.com/*`, `*://x.com/*`, `*://www.reddit.com/*`, `*://www.linkedin.com/*`, `https://hooks.slack.com/*`, `https://discord.com/*`)** - none are requested at install. The four feed sites are requested individually only after Pro is activated and the user clicks Hide feeds for a specific site; content scripts register via `chrome.scripting` on grant and unregister immediately on revoke or license expiry. `https://hooks.slack.com/*` and `https://discord.com/*` are requested only if the user opts into an Accountability Pact webhook, which sends only a short text event (never URLs or tab titles) when the user loosens their cap during work hours.

## Single purpose (paste into "Single purpose description")

DeepWork Tab limits how many tabs are open. At the limit it shows a short pause where the user can shelve the page for later, close another tab, or go back.

## Remote code

**No, I am not using remote code.** Every script and font ships in the package.

## Data use

Page titles, URLs, notes and settings stay in `chrome.storage.local`. They are never sent to us.

What can leave the device, each only after the user turns it on:

- A daily ping with a random install ID and the date (opt-in at setup; deleted on opt-out).
- An Accountability Pact message to the user's own Slack, Discord or HTTPS webhook when they loosen their limit. It holds no URLs or titles.

Suggested ticks, deliberately on the cautious side: **Personally identifiable information** (the random install ID) and **User activity** (the ping and the pact message). Leave the others empty. This is a judgement call, so check it against the form's own definitions.

Tick all three certifications: no sale or transfer to third parties outside the approved uses, no use unrelated to the single purpose, no use for creditworthiness or lending.

Privacy policy URL: `https://deepwork-tab.kumarbharath63.workers.dev/privacy`
