export const isHttpTarget = (url) => /^https?:\/\//i.test(String(url || ''));

/**
 * Pure decision logic for the intercept page.
 *
 * When opened from tabs.onCreated (fromNewTab = true), the intercept tab itself
 * represents the tab attempting to open above the cap, so enforcement applies
 * whenever otherCounted >= liveCap (even for blank chrome://newtab/ tabs).
 * When opened without a target parameter (manual/first-run clear-down), this
 * tab is a helper surface and enforcement applies only when otherCounted > liveCap.
 */
export function evaluateInterceptState({
  enabled = true,
  allCountedTabs = [],
  selfTabId = null,
  target = '',
  fromNewTab = false,
  liveCap = 7
}) {
  const hasTarget = isHttpTarget(target);
  const otherTabs = allCountedTabs.filter((t) => t.id !== selfTabId);
  const openCount = otherTabs.length;
  const overCap = fromNewTab ? openCount >= liveCap : openCount > liveCap;
  const shouldIntercept = Boolean(enabled) && overCap;
  const passThroughAction = hasTarget
    ? { type: 'navigate', url: target }
    : fromNewTab
      ? { type: 'navigate', url: 'chrome://newtab/' }
      : { type: 'close' };

  return {
    hasTarget,
    fromNewTab,
    openCount,
    otherTabs,
    shouldIntercept,
    passThroughAction
  };
}

export const RESTORE_TTL_MS = 15_000;

/**
 * Append one or more URLs to a short-lived restore allowlist so multi-tab
 * Project Snapshot restores and single shelf restores never clobber each other.
 */
export function addRestoringUrls(existing = [], urls = [], now = Date.now(), ttlMs = RESTORE_TTL_MS) {
  const fresh = Array.isArray(existing)
    ? existing.filter((e) => e && typeof e.url === 'string' && Number(e.exp) > now)
    : [];
  const list = Array.isArray(urls) ? urls : [urls];
  for (const raw of list) {
    if (typeof raw === 'string' && raw) {
      fresh.push({ url: raw, exp: now + ttlMs });
    }
  }
  return fresh.slice(-32);
}

/**
 * Consume the first unexpired allowlist entry matching targetUrl.
 */
export function consumeRestoringUrl(existing = [], targetUrl = '', now = Date.now()) {
  const fresh = Array.isArray(existing)
    ? existing.filter((e) => e && typeof e.url === 'string' && Number(e.exp) > now)
    : [];
  const idx = fresh.findIndex((e) => e.url === targetUrl);
  if (idx < 0) return { matched: false, remaining: fresh };
  const remaining = [...fresh.slice(0, idx), ...fresh.slice(idx + 1)];
  return { matched: true, remaining };
}

const ADDRESS = /^(localhost|([a-z0-9-]+\.)+[a-z]{2,})(:\d+)?([/?#]\S*)?$/i;

export function typedTarget(text) {
  const typed = String(text || '').trim();
  if (!typed) return null;
  let url = '';
  if (/^https?:\/\/\S+$/i.test(typed)) url = typed;
  else if (ADDRESS.test(typed)) url = `${/^localhost/i.test(typed) ? 'http' : 'https'}://${typed}`;
  if (url) return { url, title: url };
  // ponytail: always Google; chrome.search would follow the user's engine but needs a new permission.
  return { url: `https://www.google.com/search?q=${encodeURIComponent(typed)}`, title: typed };
}
