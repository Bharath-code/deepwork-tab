# Permission justifications (Chrome Web Store review form)

- **tabs** - count open tabs against the user's cap, display page titles on the intercept and shelf, save project snapshots, and close or reopen tabs.
- **storage** - save the tab cap, GTD shelf, project snapshots, streak, Research Burst timer, local insights, and per-domain reasons locally on the user's device; nothing syncs to our servers.
- **alarms** - schedule the once-daily anonymous usage ping (install ID and day only, strictly opt-in), morning and evening rituals, snooze wakeups, and 30-minute Research Burst expiration.
- **favicon** - render local cached site icons on the intercept screen and GTD shelf via Chrome's built-in /_favicon/ endpoint so users recognize tabs quickly without making external icon requests.
- **scripting** - register optional Pro feed-filter content scripts at runtime only after the user activates a valid Pro key and explicitly grants per-site optional host permission. Keeps all site hosts out of install-time permissions.
- **host_permissions (`https://deepwork-tab-ping.kumarbharath63.workers.dev/*` - update when custom domain is bound)** - send the once-daily anonymous retention ping (install ID and day only, opt-in) and forget-ID deletion request. No browsing data or URLs are ever transmitted.
- **optional_host_permissions (`*://www.youtube.com/*`, `*://x.com/*`, `*://www.reddit.com/*`, `*://www.linkedin.com/*`)** - requested individually only after Pro is activated and the user clicks Allow for a specific site. Content scripts register via `chrome.scripting` on grant and unregister immediately on revoke or license expiry. Hides algorithmic home feeds and recommendation sidebars while preserving direct links and search. None are granted at install.
