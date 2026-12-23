export const RULE_DEFAULTS = {
  exemptPinned: true,
  exemptDomains: [],
  countPopups: true,
  schedule: { on: false, days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' }
};

export const MAX_DOMAINS = 10;
export const FREE_PINNED = 3;

const hostOf = (url) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

export function isExemptUrl(url, domains = []) {
  const h = hostOf(url);
  return !!h && domains.some((d) => h === d || h.endsWith(`.${d}`));
}

export function countedTabs(tabs, { exemptPinned = true, exemptDomains = [] } = {}) {
  let free = exemptPinned ? FREE_PINNED : 0;
  return tabs.filter((t) => {
    if (isExemptUrl(t.pendingUrl || t.url, exemptDomains)) return false;
    return !(t.pinned && free-- > 0);
  });
}

export function windowQueryFor(rules = RULE_DEFAULTS) {
  return rules?.countPopups === false ? { windowType: 'normal' } : {};
}

export function parseDomains(text) {
  const out = [];
  for (const raw of String(text).split(/[\s,]+/)) {
    const d = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/?#:].*$/, '').replace(/^www\./, '');
    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) && !out.includes(d)) out.push(d);
  }
  return out.slice(0, MAX_DOMAINS);
}

const toMins = (hhmm) => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};

/** Total enforced minutes per week for a schedule (10080 when schedule is off). */
export function weeklyEnforcedMinutes(schedule) {
  if (!schedule?.on) return 7 * 24 * 60;
  const s = toMins(schedule.start);
  const e = toMins(schedule.end);
  const days = Array.isArray(schedule.days)
    ? [...new Set(schedule.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [];
  if (!Number.isFinite(s) || !Number.isFinite(e) || s === e) return 7 * 24 * 60;
  const perDay = s < e ? e - s : 24 * 60 - s + e;
  return days.length * perDay;
}

// Off-hours -> cap not enforced. Unparseable schedule fails safe: enforce.
export function inWorkHours(schedule, date = new Date()) {
  if (!schedule?.on) return true;
  const s = toMins(schedule.start);
  const e = toMins(schedule.end);
  const days = Array.isArray(schedule.days) ? schedule.days : [];
  if (!Number.isFinite(s) || !Number.isFinite(e) || s === e) return true;
  const now = date.getHours() * 60 + date.getMinutes();
  const day = date.getDay();
  if (s < e) return days.includes(day) && now >= s && now < e;
  // Overnight window (e.g. 22:00-02:00) belongs to the day it started.
  if (now >= s) return days.includes(day);
  if (now < e) return days.includes((day + 6) % 7);
  return false;
}

/**
 * Returns true when rule edits weaken enforcement:
 * - turning on pinned exemption
 * - disabling popup window counting
 * - adding a new exempt domain
 * - turning work-hours off->on, shrinking weekly coverage, or shifting out of
 *   the current active enforcement moment (so users cannot shift hours to escape right now).
 */
export function rulesLoosen(prev, next, now = new Date()) {
  if (next.exemptPinned && !prev.exemptPinned) return true;
  if (prev.countPopups !== false && next.countPopups === false) return true;
  if ((next.exemptDomains || []).some((d) => !(prev.exemptDomains || []).includes(d))) return true;
  if (!next.schedule?.on) return false;
  if (!prev.schedule?.on) return true;
  if (JSON.stringify(prev.schedule) === JSON.stringify(next.schedule)) return false;
  if (inWorkHours(prev.schedule, now) && !inWorkHours(next.schedule, now)) return true;
  return weeklyEnforcedMinutes(next.schedule) < weeklyEnforcedMinutes(prev.schedule);
}
