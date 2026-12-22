import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BURST_CAP,
  BURST_COOLDOWN_MS,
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
  assert.equal(res.burst.cap, BURST_CAP);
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
  assert.equal(effectiveLiveCap({ baseCap: 7, burst, now: NOW + 1000 }), 15);
  assert.equal(effectiveLiveCap({ baseCap: 7, burst, now: burst.endsAt + 1000 }), 7);
  assert.equal(
    effectiveLiveCap({ baseCap: 7, burst, session: { cap: 3, endsAt: NOW + 60000 }, now: NOW + 1000 }),
    3
  );
});
