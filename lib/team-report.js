import { weekSummary } from './receipt.js';
import { reclaimedFocus } from './insights.js';

const TEAM_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const HASH_RE = /^[a-f0-9]{16,64}$/i;

/** Return ISO-8601 week key (YYYY-Www) in UTC matching heartbeat/src/teams.js. */
export function isoWeekOf(now = Date.now()) {
  const d = new Date(now);
  const utc = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((utc - yearStart) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Derive an irreversible per-team member hash from the local install ID.
 * Prevents cross-team correlation and never transmits raw install IDs.
 */
export async function deriveMemberHash(installId, teamId) {
  if (!installId || !teamId) return '';
  const data = new TextEncoder().encode(`${teamId}:${installId}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Build the strictly-whitelisted 5-field team weekly summary.
 * Contains zero URLs, domains, tab titles, notes, or PII.
 */
export function buildTeamReportPayload({ teamId, memberHash, weekLog = [], now = Date.now() } = {}) {
  if (!TEAM_ID_RE.test(String(teamId || ''))) return null;
  if (!HASH_RE.test(String(memberHash || ''))) return null;

  const summary = weekSummary(weekLog, now);
  const focus = reclaimedFocus(weekLog, now);

  const heldCount = Math.max(0, Math.min(5000, Math.round(Number(summary.held) || 0)));
  const reclaimedMins = Math.max(0, Math.min(10080, Math.round(Number(focus.minutes) || 0)));

  return {
    teamId: String(teamId),
    week: isoWeekOf(now),
    memberHash: String(memberHash).toLowerCase(),
    heldCount,
    reclaimedMins
  };
}

/**
 * Send at most once per calendar day when a managed Chrome Enterprise teamId is configured.
 * Never triggers for solo consumer installs.
 */
export function shouldSendTeamReport({ teamId, lastTeamReportDay, today } = {}) {
  if (!TEAM_ID_RE.test(String(teamId || ''))) return false;
  if (!today) return false;
  return lastTeamReportDay !== today;
}
