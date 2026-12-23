const DAY_MS = 86_400_000;

export const SOMEDAY_AGE_DAYS = 7;

// ponytail: no item cap; chrome.storage.local's 10MB holds tens of thousands. Add unlimitedStorage if that is ever reached.
export function queueAfterAdd(queue, item) {
  if (!Array.isArray(queue) || !item?.url) return queue;
  const old = queue.find((q) => q.url === item.url);
  if (!old) return [item.bucket ? item : { ...item, bucket: 'today' }, ...queue];
  const promote = !item.bucket && bucketOf(old, item.ts) === 'someday';
  if (!item.note && !item.remindAt && !promote) return queue;
  const merged = {
    ...old,
    ts: item.bucket ? old.ts : item.ts,
    ...(item.note ? { note: item.note } : {}),
    ...(item.remindAt ? { remindAt: item.remindAt } : {}),
    ...(promote ? { bucket: 'today' } : {})
  };
  return [merged, ...queue.filter((q) => q !== old)];
}

export function titleFor(url, title) {
  if (title && title !== url) return title;
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

export function bucketOf(item, now = Date.now()) {
  if (!item) return 'today';
  if (item.snoozedUntil != null && item.snoozedUntil > now) return 'snoozed';
  if (item.bucket === 'someday') return 'someday';
  if (item.ts != null && now - item.ts > SOMEDAY_AGE_DAYS * DAY_MS) return 'someday';
  return 'today';
}

export function filterByBucket(queue = [], bucket = 'all', now = Date.now()) {
  const list = Array.isArray(queue) ? queue : [];
  if (bucket === 'all') return list;
  return list.filter((item) => bucketOf(item, now) === bucket);
}

export function createSnapshot(name, tabs = [], now = Date.now()) {
  const cleanName = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 48);
  const validTabs = (Array.isArray(tabs) ? tabs : [])
    .filter((t) => /^https?:\/\//i.test(t?.url || ''))
    .slice(0, 20)
    .map((t) => ({ url: t.url, title: titleFor(t.url, t.title) }));
  if (!cleanName || !validTabs.length) return null;
  return {
    id: `snap-${now}`,
    name: cleanName,
    ts: now,
    tabs: validTabs
  };
}

export function snapshotsAfterSave(snapshots = [], snap) {
  if (!snap) return Array.isArray(snapshots) ? snapshots : [];
  const base = Array.isArray(snapshots) ? snapshots.filter((s) => s.name.toLowerCase() !== snap.name.toLowerCase()) : [];
  return [snap, ...base];
}

export function restoreAction({ cap, tabCount, queuedUrl, openUrls }) {
  if (queuedUrl && Array.isArray(openUrls) && openUrls.includes(queuedUrl)) {
    return { action: 'focus' };
  }
  if (tabCount < cap) return { action: 'open' };
  return { action: 'swap' };
}

export function queueCurrentPlan({ tabCount, url, interceptBase }) {
  if (!url) return { action: 'noop' };
  if (url.startsWith('chrome:') || url.startsWith('edge:') || url.startsWith('about:')) {
    return { action: 'noop' };
  }
  if (interceptBase && url.startsWith(interceptBase)) return { action: 'noop' };
  if (tabCount <= 1) return { action: 'enqueue-keep' };
  return { action: 'enqueue-close' };
}
