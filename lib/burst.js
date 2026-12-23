import { sessionState, effectiveCap } from './session.js';
import { dayOf } from './ritual.js';

export const BURST_LIFT = 5;
export const BURSTS_PER_DAY = 2;
export const BURST_BREATH_SECONDS = 15;
export const BURST_MINS = 30;
export const BURST_COOLDOWN_MS = 2 * 3_600_000;
export const MIN_BURST_REASON = 4;

const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

export function burstState(burst, now = Date.now()) {
  if (!burst || !isNum(burst.endsAt)) {
    return { active: false, remainingMs: 0, cap: 0, inCooldown: false, cooldownMs: 0, reason: '' };
  }
  const cap = isNum(burst.cap) ? burst.cap : 0;
  const reason = typeof burst.reason === 'string' ? burst.reason : '';
  if (burst.endsAt > now) {
    return { active: true, remainingMs: burst.endsAt - now, cap, inCooldown: false, cooldownMs: 0, reason };
  }
  const cooldownUntil = burst.endsAt + BURST_COOLDOWN_MS;
  const cooldownMs = Math.max(0, cooldownUntil - now);
  return { active: false, remainingMs: 0, cap, inCooldown: cooldownMs > 0, cooldownMs, reason };
}

export function burstsToday(burst, now = Date.now()) {
  if (!isNum(burst?.startedAt) || dayOf(new Date(burst.startedAt)) !== dayOf(new Date(now))) return 0;
  return isNum(burst.count) ? burst.count : 1;
}

export function canStartBurst({ burst = null, session = null, baseCap = 7, open = 0, ceiling = null, now = Date.now() } = {}) {
  if (ceiling != null && baseCap + BURST_LIFT > ceiling) {
    return { ok: false, reason: `Your organization sets a maximum of ${ceiling} tabs.` };
  }
  if (sessionState(session, now).active) {
    return { ok: false, reason: 'Focus session is active. Extra tabs are locked until it ends.' };
  }
  const st = burstState(burst, now);
  if (st.active) {
    return { ok: false, reason: 'The extra tabs are already on.' };
  }
  if (burstsToday(burst, now) >= BURSTS_PER_DAY) {
    return { ok: false, reason: 'Both 30-minute lifts for today are used. More tomorrow.' };
  }
  if (st.inCooldown) {
    const mins = Math.max(1, Math.ceil(st.cooldownMs / 60000));
    return { ok: false, reason: `Extra tabs unlock again in ${mins} minute${mins === 1 ? '' : 's'}.` };
  }
  if (open >= baseCap + BURST_LIFT) {
    return { ok: false, reason: `${open} tabs are open and extra tabs allow ${baseCap + BURST_LIFT}. Close some first.` };
  }
  return { ok: true, reason: '' };
}

export function createBurst({ reason = '', baseCap = 7, previous = null, now = Date.now(), mins = BURST_MINS } = {}) {
  const clean = String(reason || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (clean.length < MIN_BURST_REASON) {
    return { ok: false, error: `Type a short reason (${MIN_BURST_REASON}+ characters) to open the extra tabs.` };
  }
  return {
    ok: true,
    burst: {
      cap: baseCap + BURST_LIFT,
      reason: clean,
      startedAt: now,
      endsAt: now + mins * 60000,
      count: burstsToday(previous, now) + 1
    }
  };
}

export function prepareBurst({ reason = '', burst = null, session = null, baseCap = 7, open = 0, ceiling = null, now = Date.now() } = {}) {
  const check = canStartBurst({ burst, session, baseCap, open, ceiling, now });
  if (!check.ok) return { ok: false, error: check.reason };
  return createBurst({ reason, baseCap, previous: burst, now });
}

export const isNewBurst = (before, after) => isNum(after?.startedAt) && after.startedAt !== before?.startedAt;

export function breathe(seconds, onTick, onDone) {
  const end = Date.now() + seconds * 1000;
  onTick(seconds);
  const timer = setInterval(() => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    onTick(left);
    if (left > 0) return;
    clearInterval(timer);
    onDone();
  }, 250);
  return () => clearInterval(timer);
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
