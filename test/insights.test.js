import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatFocusDuration, reclaimedFocus, detectPeakInsight } from '../lib/insights.js';

const NOW = new Date(2026, 11, 22, 18, 0, 0).getTime();
const atHour = (daysAgo, h) => new Date(2026, 11, 22 - daysAgo, h, 15, 0).getTime();

test('formatFocusDuration renders minutes and hours cleanly', () => {
  assert.equal(formatFocusDuration(0), '0m');
  assert.equal(formatFocusDuration(48), '48m');
  assert.equal(formatFocusDuration(60), '1h');
  assert.equal(formatFocusDuration(144), '2h 24m');
});

test('reclaimedFocus computes estimated protected minutes from held moments', () => {
  const log = [
    { type: 'intercept', ts: atHour(0, 14) },
    { type: 'intercept', ts: atHour(0, 15) },
    { type: 'intercept', ts: atHour(1, 14) },
    { type: 'loosen', ts: atHour(1, 14) + 60_000 }
  ];
  const r = reclaimedFocus(log, NOW, 12);
  assert.equal(r.held, 2);
  assert.equal(r.minutes, 24);
  assert.equal(r.label, '24m');
});

test('detectPeakInsight requires at least 5 intercepts and correlates window, site, and feeling', () => {
  assert.equal(detectPeakInsight([{ type: 'intercept', ts: atHour(0, 14) }], NOW), null);

  const log = [
    { type: 'intercept', ts: atHour(0, 14), domain: 'youtube.com' },
    { type: 'feeling', ts: atHour(0, 14), value: 'stuck' },
    { type: 'intercept', ts: atHour(1, 15), domain: 'youtube.com' },
    { type: 'feeling', ts: atHour(1, 15), value: 'stuck' },
    { type: 'intercept', ts: atHour(2, 14), domain: 'youtube.com' },
    { type: 'intercept', ts: atHour(3, 15), domain: 'news.ycombinator.com' },
    { type: 'intercept', ts: atHour(1, 10), domain: 'reddit.com' }
  ];
  const insight = detectPeakInsight(log, NOW);
  assert.ok(insight);
  assert.equal(insight.windowLabel, '14:00-16:00');
  assert.equal(insight.topDomain, 'youtube.com');
  assert.equal(insight.topFeeling, 'stuck');
  assert.equal(insight.summary, 'Peak pull: 14:00-16:00 on youtube.com when stuck.');
});
