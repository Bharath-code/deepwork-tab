import { heldMoments } from './usage.js';

const WEEK_MS = 7 * 86_400_000;
export const MINS_PER_HELD = 12;
export const MIN_INSIGHT_INTERCEPTS = 5;

const recent = (weekLog, now) =>
  Array.isArray(weekLog) ? weekLog.filter((e) => e && e.ts >= now - WEEK_MS) : [];

export function formatFocusDuration(minutes) {
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h}h ${rem}m` : `${h}h`;
}

/**
 * Transparent local estimate of uninterrupted focus time protected this week.
 */
export function reclaimedFocus(weekLog = [], now = Date.now(), minsPerHeld = MINS_PER_HELD) {
  const log = recent(weekLog, now);
  const { held } = heldMoments(log);
  const minutes = held * minsPerHeld;
  return {
    held,
    minutes,
    label: formatFocusDuration(minutes)
  };
}

const pad2 = (n) => String(n).padStart(2, '0');

/**
 * Detect the user's highest-impulse 2-hour window, top site, and dominant feeling
 * strictly on-device from the last 7 days of local events.
 */
export function detectPeakInsight(weekLog = [], now = Date.now()) {
  const log = recent(weekLog, now);
  const intercepts = log.filter((e) => e.type === 'intercept');
  if (intercepts.length < MIN_INSIGHT_INTERCEPTS) return null;

  const buckets = new Map();
  for (const e of intercepts) {
    const startHour = Math.floor(new Date(e.ts).getHours() / 2) * 2;
    const entry = buckets.get(startHour) || { count: 0, domains: {} };
    entry.count += 1;
    if (e.domain) entry.domains[e.domain] = (entry.domains[e.domain] || 0) + 1;
    buckets.set(startHour, entry);
  }

  const [peakHour, peak] = [...buckets.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  const endHour = (peakHour + 2) % 24;
  const windowLabel = `${pad2(peakHour)}:00-${pad2(endHour)}:00`;
  const [topDomain = ''] = Object.entries(peak.domains).sort((a, b) => b[1] - a[1])[0] || [];

  const feelings = {};
  for (const e of log) {
    if (e.type !== 'feeling' || !e.value) continue;
    const h = Math.floor(new Date(e.ts).getHours() / 2) * 2;
    if (h === peakHour) feelings[e.value] = (feelings[e.value] || 0) + 1;
  }
  const [topFeeling = ''] = Object.entries(feelings).sort((a, b) => b[1] - a[1])[0] || [];

  const parts = [`Peak pull: ${windowLabel}`];
  if (topDomain) parts.push(`on ${topDomain}`);
  if (topFeeling) parts.push(`when ${topFeeling}`);

  return {
    windowLabel,
    count: peak.count,
    share: Math.round((peak.count / intercepts.length) * 100),
    topDomain,
    topFeeling,
    summary: `${parts.join(' ')}.`
  };
}
