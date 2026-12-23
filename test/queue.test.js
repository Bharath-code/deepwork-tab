import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  queueAfterAdd,
  titleFor,
  restoreAction,
  queueCurrentPlan,
  bucketOf,
  filterByBucket,
  createSnapshot,
  snapshotsAfterSave
} from '../lib/queue.js';

test('queueAfterAdd prepends a new url and does not mutate the input', () => {
  const queue = [{ url: 'https://a.example', title: 'a', ts: 1 }];
  const next = queueAfterAdd(queue, { url: 'https://b.example', title: 'b', ts: 2 });
  assert.equal(queue.length, 1);
  assert.deepEqual(next.map((q) => q.url), ['https://b.example', 'https://a.example']);
});

test('queueAfterAdd ignores a duplicate url', () => {
  const queue = [{ url: 'https://a.example', title: 'a', ts: 1 }];
  assert.equal(queueAfterAdd(queue, { url: 'https://a.example', title: 'a2', ts: 2 }), queue);
});

test('the shelf keeps every item, however many there are', () => {
  let queue = [];
  for (let i = 0; i < 700; i++) queue = queueAfterAdd(queue, { url: `https://${i}.example`, title: `${i}`, ts: i });
  assert.equal(queue.length, 700);
});

test('shelving a saved url again keeps the new note and reminder without erasing the old note', () => {
  const queue = [
    { url: 'https://b.example', title: 'b', ts: 2 },
    { url: 'https://a.example', title: 'a', ts: 1, note: 'pricing table' }
  ];
  const later = queueAfterAdd(queue, { url: 'https://a.example', title: 'a2', ts: 5, remindAt: 9 });
  assert.deepEqual(later[0], { url: 'https://a.example', title: 'a', ts: 5, note: 'pricing table', remindAt: 9 });
  assert.equal(later.length, 2);
  const noted = queueAfterAdd(later, { url: 'https://a.example', ts: 6, note: 'footer' });
  assert.equal(noted[0].note, 'footer');
  assert.equal(noted[0].remindAt, 9);
});

test('a deliberate shelve brings a someday item back to today, a go-back never demotes', () => {
  const someday = [{ url: 'https://a.example', title: 'a', ts: 1, bucket: 'someday' }];
  assert.equal(queueAfterAdd(someday, { url: 'https://a.example', ts: 5 })[0].bucket, 'today');
  const today = [{ url: 'https://a.example', title: 'a', ts: 1, bucket: 'today' }];
  assert.equal(queueAfterAdd(today, { url: 'https://a.example', ts: 5, bucket: 'someday' }), today);
});

test('titleFor keeps a real title and falls back to hostname', () => {
  assert.equal(titleFor('https://www.docs.example/api', 'Pagination'), 'Pagination');
  assert.equal(titleFor('https://www.docs.example/api', 'https://www.docs.example/api'), 'docs.example');
  assert.equal(titleFor('https://www.docs.example/api'), 'docs.example');
  assert.equal(titleFor('not-a-url'), 'not-a-url');
});

test('restoreAction focuses an already-open url, opens under cap, swaps at cap', () => {
  const url = 'https://queued.example';
  assert.deepEqual(
    restoreAction({ cap: 7, tabCount: 7, queuedUrl: url, openUrls: [url] }),
    { action: 'focus' }
  );
  assert.deepEqual(
    restoreAction({ cap: 7, tabCount: 4, queuedUrl: url, openUrls: [] }),
    { action: 'open' }
  );
  assert.deepEqual(
    restoreAction({ cap: 7, tabCount: 7, queuedUrl: url, openUrls: [] }),
    { action: 'swap' }
  );
  assert.deepEqual(
    restoreAction({ cap: 7, tabCount: 9, queuedUrl: url, openUrls: [] }),
    { action: 'swap' }
  );
  assert.deepEqual(
    restoreAction({ cap: 3, tabCount: 3, queuedUrl: url, openUrls: [] }),
    { action: 'swap' }
  );
});

test('queueCurrentPlan refuses chrome/extension/intercept urls and will not close the last tab', () => {
  const interceptBase = 'chrome-extension://id/intercept/intercept.html';
  assert.equal(queueCurrentPlan({ tabCount: 5, url: 'chrome://extensions', interceptBase }).action, 'noop');
  assert.equal(queueCurrentPlan({ tabCount: 5, url: interceptBase + '?target=x', interceptBase }).action, 'noop');
  assert.equal(queueCurrentPlan({ tabCount: 1, url: 'https://a.example', interceptBase }).action, 'enqueue-keep');
  assert.equal(queueCurrentPlan({ tabCount: 5, url: 'https://a.example', interceptBase }).action, 'enqueue-close');
});

test('GTD bucketOf and filterByBucket classify today, snoozed, and aged someday items', () => {
  const now = 1_800_000_000_000;
  const day = 86_400_000;
  const items = [
    { url: 'https://today.example', ts: now - 1000 },
    { url: 'https://snoozed.example', ts: now - 1000, snoozedUntil: now + 3600_000 },
    { url: 'https://old.example', ts: now - 9 * day }
  ];
  assert.equal(bucketOf(items[0], now), 'today');
  assert.equal(bucketOf(items[1], now), 'snoozed');
  assert.equal(bucketOf(items[2], now), 'someday');
  assert.equal(filterByBucket(items, 'today', now).length, 1);
  assert.equal(filterByBucket(items, 'snoozed', now).length, 1);
  assert.equal(filterByBucket(items, 'someday', now).length, 1);
  assert.equal(filterByBucket(items, 'all', now).length, 3);
});

test('snapshots save deduplicated by name and never push an older one out', () => {
  const snap = createSnapshot('API Debug', [{ url: 'https://a.example', title: 'A' }, { url: 'chrome://settings' }], 100);
  assert.equal(snap.tabs.length, 1);
  const list = snapshotsAfterSave([{ id: 'old', name: 'api debug', ts: 50, tabs: [] }], snap);
  assert.equal(list.length, 1);
  assert.equal(list[0].ts, 100);
  let many = [];
  for (let i = 0; i < 13; i++) many = snapshotsAfterSave(many, createSnapshot(`s${i}`, [{ url: 'https://a.example' }], i));
  assert.equal(many.length, 13);
});

test('an item that aged into someday returns to today when shelved again, not on a go-back', () => {
  const day = 86_400_000;
  const aged = [{ url: 'https://a.example', title: 'a', ts: 0, bucket: 'today' }];
  const shelved = queueAfterAdd(aged, { url: 'https://a.example', ts: 30 * day });
  assert.equal(bucketOf(shelved[0], 30 * day), 'today');
  const back = queueAfterAdd(aged, { url: 'https://a.example', ts: 30 * day, bucket: 'someday', note: 'later' });
  assert.equal(bucketOf(back[0], 30 * day), 'someday');
  assert.equal(back[0].note, 'later');
});

test('a snapshot keeps every web tab, however many are open', () => {
  const tabs = Array.from({ length: 25 }, (_, i) => ({ url: `https://s${i}.example`, title: `S${i}` }));
  assert.equal(createSnapshot('Big', tabs, 1).tabs.length, 25);
});
