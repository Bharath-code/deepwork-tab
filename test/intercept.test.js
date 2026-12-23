import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateInterceptState,
  isHttpTarget,
  addRestoringUrls,
  consumeRestoringUrl,
  typedTarget
} from '../lib/intercept.js';

const makeTabs = (n, extra = []) => [
  ...Array.from({ length: n }, (_, i) => ({ id: i + 1, url: `https://site${i + 1}.example` })),
  ...extra
];

test('isHttpTarget matches only http and https URLs', () => {
  assert.ok(isHttpTarget('https://youtube.com/watch?v=1'));
  assert.ok(isHttpTarget('http://localhost:3000'));
  assert.ok(!isHttpTarget('chrome://newtab/'));
  assert.ok(!isHttpTarget(''));
});

test('Cmd+T blank new tab at cap intercepts instead of closing itself', () => {
  const self = { id: 99, url: 'chrome-extension://id/intercept/intercept.html?target=chrome%3A%2F%2Fnewtab%2F' };
  const state = evaluateInterceptState({
    enabled: true,
    allCountedTabs: makeTabs(7, [self]),
    selfTabId: 99,
    target: 'chrome://newtab/',
    fromNewTab: true,
    liveCap: 7
  });
  assert.equal(state.hasTarget, false);
  assert.equal(state.openCount, 7);
  assert.equal(state.shouldIntercept, true);
  assert.deepEqual(state.passThroughAction, { type: 'navigate', url: 'chrome://newtab/' });
});

test('Cmd+T blank new tab under cap passes through to chrome://newtab/', () => {
  const self = { id: 99, url: 'chrome-extension://id/intercept/intercept.html?target=chrome%3A%2F%2Fnewtab%2F' };
  const state = evaluateInterceptState({
    enabled: true,
    allCountedTabs: makeTabs(6, [self]),
    selfTabId: 99,
    target: 'chrome://newtab/',
    fromNewTab: true,
    liveCap: 7
  });
  assert.equal(state.openCount, 6);
  assert.equal(state.shouldIntercept, false);
  assert.deepEqual(state.passThroughAction, { type: 'navigate', url: 'chrome://newtab/' });
});

test('HTTP target at cap intercepts and navigates to target on passThrough', () => {
  const self = { id: 99, url: 'chrome-extension://id/intercept/intercept.html?target=https%3A%2F%2Fexample.com' };
  const state = evaluateInterceptState({
    enabled: true,
    allCountedTabs: makeTabs(7, [self]),
    selfTabId: 99,
    target: 'https://example.com',
    fromNewTab: true,
    liveCap: 7
  });
  assert.equal(state.hasTarget, true);
  assert.equal(state.openCount, 7);
  assert.equal(state.shouldIntercept, true);
  assert.deepEqual(state.passThroughAction, { type: 'navigate', url: 'https://example.com' });
});

test('manual clear-down without target param closes once at or under cap', () => {
  const self = { id: 99, url: 'chrome-extension://id/intercept/intercept.html' };
  const atCap = evaluateInterceptState({
    enabled: true,
    allCountedTabs: makeTabs(7, [self]),
    selfTabId: 99,
    target: '',
    fromNewTab: false,
    liveCap: 7
  });
  assert.equal(atCap.shouldIntercept, false);
  assert.deepEqual(atCap.passThroughAction, { type: 'close' });

  const overCap = evaluateInterceptState({
    enabled: true,
    allCountedTabs: makeTabs(9, [self]),
    selfTabId: 99,
    target: '',
    fromNewTab: false,
    liveCap: 7
  });
  assert.equal(overCap.shouldIntercept, true);
  assert.equal(overCap.openCount, 9);
});

test('disabled enforcement always passes through', () => {
  const self = { id: 99, url: 'chrome-extension://id/intercept/intercept.html?target=https%3A%2F%2Fexample.com' };
  const state = evaluateInterceptState({
    enabled: false,
    allCountedTabs: makeTabs(12, [self]),
    selfTabId: 99,
    target: 'https://example.com',
    fromNewTab: true,
    liveCap: 7
  });
  assert.equal(state.shouldIntercept, false);
});

test('addRestoringUrls and consumeRestoringUrl allow multi-tab snapshot restores without clobbering', () => {
  const now = 1_000_000;
  const urls = [
    'https://docs.stripe.com/api',
    'https://github.com/org/repo',
    'https://linear.app/issue/123'
  ];
  let list = addRestoringUrls([], urls, now, 15_000);
  assert.equal(list.length, 3);

  // Consume out of order (as Chrome tabs.onCreated can fire in any order)
  const r2 = consumeRestoringUrl(list, urls[1], now + 500);
  assert.equal(r2.matched, true);
  assert.equal(r2.remaining.length, 2);

  const r1 = consumeRestoringUrl(r2.remaining, urls[0], now + 600);
  assert.equal(r1.matched, true);
  assert.equal(r1.remaining.length, 1);

  // Unlisted URL is not matched
  const miss = consumeRestoringUrl(r1.remaining, 'https://other.example', now + 700);
  assert.equal(miss.matched, false);
  assert.equal(miss.remaining.length, 1);

  // Expired entries are dropped and never matched
  const expired = consumeRestoringUrl(r1.remaining, urls[2], now + 20_000);
  assert.equal(expired.matched, false);
  assert.equal(expired.remaining.length, 0);
});

test('text typed on a blank tab becomes an address or a search', () => {
  assert.deepEqual(typedTarget(' github.com/pulls '), { url: 'https://github.com/pulls', title: 'https://github.com/pulls' });
  assert.equal(typedTarget('http://a.example/x').url, 'http://a.example/x');
  assert.equal(typedTarget('localhost:3000').url, 'http://localhost:3000');
  assert.deepEqual(typedTarget('css grid gap'), { url: 'https://www.google.com/search?q=css%20grid%20gap', title: 'css grid gap' });
  assert.match(typedTarget('javascript:alert(1)').url, /^https:\/\/www\.google\.com\/search/);
  assert.equal(typedTarget('   '), null);
});
