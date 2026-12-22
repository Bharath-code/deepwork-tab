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
