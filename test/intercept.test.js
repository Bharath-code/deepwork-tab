import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateInterceptState, isHttpTarget } from '../lib/intercept.js';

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
