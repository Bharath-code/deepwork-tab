import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPeakInsight } from '../lib/insights.js';

const NOW = new Date(2026, 11, 22, 18, 0, 0).getTime();
const atHour = (daysAgo, h) => new Date(2026, 11, 22 - daysAgo, h, 15, 0).getTime();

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
