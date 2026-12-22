import { sessionState, effectiveCap } from './session.js';

export const BURST_CAP = 15;
export const BURST_MINS = 30;
export const BURST_COOLDOWN_MS = 2 * 3_600_000;
export const MIN_BURST_REASON = 4;

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

export function burstState(burst, now = Date.now()) {
  if (!burst || !isNum(burst.endsAt)) {
    return { active: false, remainingMs: 0, cap: 0, inCooldown: false, cooldownMs: 0, reason: '' };
  }
  const cap = isNum(burst.cap) ? burst.cap : BURST_CAP;
  const reason = typeof burst.reason === 'string' ? burst.reason : '';
  if (burst.endsAt > now) {
    return { active: true, remainingMs: burst.endsAt - now, cap, inCooldown: false, cooldownMs: 0, reason };
  }
  const cooldownUntil = burst.endsAt + BURST_COOLDOWN_MS;
  const cooldownMs = Math.max(0, cooldownUntil - now);
  return { active: false, remainingMs: 0, cap, inCooldown: cooldownMs > 0, cooldownMs, reason };
}

export function canStartBurst({ burst = null, session = null, baseCap = 7, now = Date.now() } = {}) {
  if (sessionState(session, now).active) {
    return { ok: false, reason: 'Focus session is active. Burst is locked until it ends.' };
  }
  const st = burstState(burst, now);
  if (st.active) {
    return { ok: false, reason: 'A Research Burst is already running.' };
  }
  if (st.inCooldown) {
    const mins = Math.max(1, Math.ceil(st.cooldownMs / 60000));
    return { ok: false, reason: `Next Research Burst unlocks in ${mins} minute${mins === 1 ? '' : 's'}.` };
  }
  if (baseCap >= BURST_CAP) {
    return { ok: false, reason: `Your cap is already at or above ${BURST_CAP}.` };
  }
  return { ok: true, reason: '' };
}

export function createBurst({ reason = '', now = Date.now(), mins = BURST_MINS, cap = BURST_CAP } = {}) {
  const clean = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (clean.length < MIN_BURST_REASON) {
    return { ok: false, error: `Type a short reason (${MIN_BURST_REASON}+ characters) to open the burst valve.` };
  }
  return {
    ok: true,
    burst: {
      cap,
      reason: clean,
      startedAt: now,
      endsAt: now + mins * 60000
    }
  };
}

/**
 * Compute live effective tab cap combining baseCap, Ultra Focus session, and Research Burst.
 * Ultra Focus session strictly tightens and overrides Burst.
 */
export function effectiveLiveCap({ baseCap = 7, session = null, burst = null, now = Date.now() } = {}) {
  if (sessionState(session, now).active) {
    return effectiveCap(baseCap, session, now);
  }
  const b = burstState(burst, now);
  if (b.active) {
    return Math.max(baseCap, b.cap);
  }
  return baseCap;
}
