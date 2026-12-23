import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weekSummary, fullSummary, shareText } from '../lib/receipt.js';

const NOW = new Date(2026, 7, 7, 12, 0, 0).getTime();
const DAY = 86_400_000;
const log = [
  { type: 'intercept', ts: NOW - 1000, domain: 'youtube.com' },
  { type: 'intercept', ts: NOW - 2000, domain: 'youtube.com' },
  { type: 'queue', ts: NOW - 3000, domain: 'youtube.com' },
  { type: 'outcome', ts: NOW - 3000, value: 'queued' },
  { type: 'intercept', ts: NOW - DAY, domain: 'news.example' },
  { type: 'queue', ts: NOW - DAY, domain: 'news.example' },
  { type: 'outcome', ts: NOW - DAY, value: 'queued' },
  { type: 'intercept', ts: NOW - 8 * DAY, domain: 'old.example' }
];

test('weekSummary matches the shipped free behavior', () => {
  assert.deepEqual(weekSummary(log, NOW), { intercepts: 3, queued: 2, top: 'youtube.com', held: 3 });
});

test('weekSummary handles an empty or missing log', () => {
  assert.deepEqual(weekSummary([], NOW), { intercepts: 0, queued: 0, top: '', held: 0 });
  assert.deepEqual(weekSummary(undefined, NOW), { intercepts: 0, queued: 0, top: '', held: 0 });
});

test('fullSummary buckets the last seven days oldest-first', () => {
  const { byDay } = fullSummary(log, NOW);
  assert.equal(byDay.length, 7);
  assert.equal(byDay[6], 2);
  assert.equal(byDay[5], 1);
  assert.equal(byDay[0], 0);
});

test('fullSummary ranks the top three domains by intercepts', () => {
  const { topDomains } = fullSummary(log, NOW);
  assert.deepEqual(topDomains, [
    { domain: 'youtube.com', count: 2 },
    { domain: 'news.example', count: 1 }
  ]);
});

test('topDomains never returns more than three', () => {
  const many = ['a', 'b', 'c', 'd', 'e'].map((d, i) => ({
    type: 'intercept',
    ts: NOW - i,
    domain: `${d}.example`
  }));
  assert.equal(fullSummary(many, NOW).topDomains.length, 3);
});

test('queueRate is queued over intercepted, rounded to a percent', () => {
  assert.equal(fullSummary(log, NOW).queueRate, 67);
  assert.equal(fullSummary([], NOW).queueRate, 0);
});

test('events older than seven days are excluded everywhere', () => {
  const { topDomains, byDay } = fullSummary(log, NOW);
  assert.ok(!topDomains.some((d) => d.domain === 'old.example'));
  assert.equal(byDay.reduce((a, b) => a + b, 0), 3);
});

test('tabs saved by hand or on the way back never count as shelved pauses or distractions', () => {
  const week = [
    { type: 'intercept', ts: NOW - 10, domain: 'a.example' },
    { type: 'queue', ts: NOW - 9, domain: 'docs.example' },
    { type: 'queue', ts: NOW - 8, domain: 'docs.example' },
    { type: 'queue', ts: NOW - 7, domain: 'docs.example' },
    { type: 'outcome', ts: NOW - 6, value: 'back' }
  ];
  const s = fullSummary(week, NOW);
  assert.equal(s.queued, 0);
  assert.equal(s.queueRate, 0);
  assert.equal(s.top, 'a.example');
});

test('the shelf rate never passes 100 percent', () => {
  const week = [
    { type: 'intercept', ts: NOW - 10 },
    { type: 'outcome', ts: NOW - 9, value: 'queued' },
    { type: 'outcome', ts: NOW - 8, value: 'queued' }
  ];
  assert.equal(fullSummary(week, NOW).queueRate, 100);
});

test('shareText lists only the lines worth posting, with the ref link', () => {
  const text = shareText({ intercepts: 34, queued: 21, top: 'youtube.com' }, 12, 'https://x.test/?ref=receipt');
  assert.equal(
    text,
    [
      'My browser this week, with a tab cap:',
      '· 34 tabs stopped at the cap',
      '· 21 queued for later instead of opened',
      '· Top distraction: youtube.com',
      '· Day 12 under the cap',
      '',
      'DeepWork Tab: https://x.test/?ref=receipt'
    ].join('\n')
  );
});

test('held line counts intercepts not followed by a loosen within 10 minutes', () => {
  const week = [
    { type: 'intercept', ts: NOW - 3600000 },
    { type: 'intercept', ts: NOW - 1800000 },
    { type: 'loosen', ts: NOW - 1500000 }
  ];
  const s = weekSummary(week, NOW);
  assert.equal(s.held, 1);
  assert.match(shareText(s), /· 1 of 2 held/);
});

test('shareText drops empty lines, singularises, and returns empty when there is nothing', () => {
  const text = shareText({ intercepts: 1, queued: 0, top: '' }, 1);
  assert.match(text, /· 1 tab stopped at the cap/);
  assert.doesNotMatch(text, /queued|Top distraction|Day /);
  assert.match(text, /\?ref=receipt$/);
  assert.equal(shareText({ intercepts: 0, queued: 0, top: '' }, 30), '');
});
