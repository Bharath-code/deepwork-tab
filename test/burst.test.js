import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BURST_BREATH_SECONDS,
  BURST_COOLDOWN_MS,
  BURST_LIFT,
  breathe,
  isNewBurst,
  prepareBurst,
  burstState,
  canStartBurst,
  createBurst,
  effectiveLiveCap
} from '../lib/burst.js';

const NOW = 1_800_000_000_000;

test('createBurst validates minimum reason and computes 30m window', () => {
  assert.equal(createBurst({ reason: 'hi', now: NOW }).ok, false);
  const res = createBurst({ reason: '  debugging OAuth callback  ', now: NOW });
  assert.equal(res.ok, true);
  assert.equal(res.burst.cap, 7 + BURST_LIFT);
  assert.equal(res.burst.reason, 'debugging OAuth callback');
  assert.equal(res.burst.endsAt, NOW + 30 * 60000);
});

test('burstState tracks active window and 2-hour cooldown after expiry', () => {
  const { burst } = createBurst({ reason: 'reading API docs', now: NOW });
  const active = burstState(burst, NOW + 10 * 60000);
  assert.equal(active.active, true);
  assert.equal(active.remainingMs, 20 * 60000);
  assert.equal(active.inCooldown, false);

  const cooling = burstState(burst, burst.endsAt + 30 * 60000);
  assert.equal(cooling.active, false);
  assert.equal(cooling.inCooldown, true);
  assert.equal(cooling.cooldownMs, BURST_COOLDOWN_MS - 30 * 60000);

  const ready = burstState(burst, burst.endsAt + BURST_COOLDOWN_MS);
  assert.equal(ready.inCooldown, false);
});

test('canStartBurst blocks during active Ultra Focus session and cooldown', () => {
  assert.equal(canStartBurst({ session: { cap: 3, endsAt: NOW + 60000 }, now: NOW }).ok, false);
  const { burst } = createBurst({ reason: 'research sprint', now: NOW });
  assert.equal(canStartBurst({ burst, now: NOW + 5000 }).ok, false);
  assert.equal(canStartBurst({ burst, now: burst.endsAt + 60000 }).ok, false);
  assert.equal(canStartBurst({ burst, now: burst.endsAt + BURST_COOLDOWN_MS }).ok, true);
});

test('effectiveLiveCap expands during burst but Ultra Focus always takes precedence', () => {
  const { burst } = createBurst({ reason: 'API docs', now: NOW });
  assert.equal(effectiveLiveCap({ baseCap: 7, burst, now: NOW + 1000 }), 12);
  assert.equal(effectiveLiveCap({ baseCap: 7, burst, now: burst.endsAt + 1000 }), 7);
  assert.equal(
    effectiveLiveCap({ baseCap: 7, burst, session: { cap: 3, endsAt: NOW + 60000 }, now: NOW + 1000 }),
    3
  );
});

const at = (h, m = 0, day = 15) => new Date(2027, 0, day, h, m).getTime();
const start = (now, previous = null) => createBurst({ reason: 'reading docs', now, previous }).burst;

test('a burst lifts the current cap by five', () => {
  assert.equal(createBurst({ reason: 'reading docs', baseCap: 3, now: NOW }).burst.cap, 8);
  assert.equal(createBurst({ reason: 'reading docs', baseCap: 20, now: NOW }).burst.cap, 25);
});

test('a third burst in one day is refused, and the count resets the next day', () => {
  const second = start(at(12), start(at(9)));
  assert.equal(second.count, 2);
  const third = canStartBurst({ burst: second, now: at(18) });
  assert.equal(third.ok, false);
  assert.match(third.reason, /today/);
  assert.equal(canStartBurst({ burst: second, now: at(9, 0, 16) }).ok, true);
  assert.equal(start(at(9, 0, 16), second).count, 1);
});

test('ending a burst early keeps its place in the daily count', () => {
  const second = start(at(12), start(at(9)));
  assert.equal(canStartBurst({ burst: { ...second, endsAt: at(12, 1) }, now: at(18) }).ok, false);
});

test('a burst saved before the daily limit counts as one', () => {
  const { count, ...old } = start(at(9));
  assert.equal(start(at(12), old).count, 2);
});

test('a burst that would leave you still blocked is refused', () => {
  assert.equal(canStartBurst({ baseCap: 7, open: 11, now: NOW }).ok, true);
  const blocked = canStartBurst({ baseCap: 7, open: 12, now: NOW });
  assert.equal(blocked.ok, false);
  assert.match(blocked.reason, /12/);
});

test('prepareBurst checks the limits and the reason together', () => {
  assert.equal(prepareBurst({ reason: 'hi', now: NOW }).ok, false);
  const locked = prepareBurst({ reason: 'reading docs', session: { cap: 3, endsAt: NOW + 60000 }, now: NOW });
  assert.match(locked.error, /Focus session/);
  const ready = prepareBurst({ reason: 'reading docs', baseCap: 4, previous: null, burst: start(at(9)), now: at(12) });
  assert.equal(ready.burst.cap, 9);
  assert.equal(ready.burst.count, 2);
});

test('only a newly started burst counts as loosening', () => {
  const first = start(at(9));
  assert.equal(isNewBurst(undefined, first), true);
  assert.equal(isNewBurst(first, { ...first, endsAt: at(9, 1) }), false);
  assert.equal(isNewBurst(first, start(at(12), first)), true);
  assert.equal(isNewBurst(first, undefined), false);
});

test('breathe counts down fifteen seconds before finishing', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const ticks = [];
  let done = 0;
  breathe(BURST_BREATH_SECONDS, (left) => ticks.push(left), () => done++);
  assert.deepEqual(ticks, [15]);
  t.mock.timers.tick(14000);
  assert.equal(done, 0);
  t.mock.timers.tick(1000);
  assert.equal(done, 1);
  t.mock.timers.tick(5000);
  assert.equal(done, 1);
});

test('a cancelled breath never finishes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  let done = 0;
  const cancel = breathe(BURST_BREATH_SECONDS, () => {}, () => done++);
  cancel();
  t.mock.timers.tick(20000);
  assert.equal(done, 0);
});

test('a burst is refused when it would pass the cap an organization enforces', () => {
  assert.equal(canStartBurst({ baseCap: 7, open: 7, ceiling: 10 }).ok, false);
  assert.equal(prepareBurst({ reason: 'release day', baseCap: 7, open: 7, ceiling: 10 }).ok, false);
  assert.equal(canStartBurst({ baseCap: 5, open: 5, ceiling: 10 }).ok, true);
});
