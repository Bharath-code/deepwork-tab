/**
 * Privacy-first B2B Team Focus ROI module.
 * Enforces strict schema validation (zero URLs/domains/PII) and hard k>=5 anonymity.
 */

export const K_ANON_MIN = 5;

const ALLOWED_KEYS = new Set(['teamId', 'week', 'memberHash', 'heldCount', 'reclaimedMins']);
const TEAM_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const WEEK_RE = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;
const HASH_RE = /^[a-f0-9]{16,64}$/i;

export function validateTeamReport(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'body must be a JSON object' };
  }
  for (const key of Object.keys(body)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, error: `unexpected field: ${key}` };
    }
  }
  if (!TEAM_ID_RE.test(String(body.teamId || ''))) {
    return { ok: false, error: 'invalid teamId' };
  }
  if (!WEEK_RE.test(String(body.week || ''))) {
    return { ok: false, error: 'invalid ISO week (expected YYYY-Www)' };
  }
  if (!HASH_RE.test(String(body.memberHash || ''))) {
    return { ok: false, error: 'invalid memberHash' };
  }
  const heldCount = Number(body.heldCount);
  const reclaimedMins = Number(body.reclaimedMins);
  if (!Number.isInteger(heldCount) || heldCount < 0 || heldCount > 5000) {
    return { ok: false, error: 'invalid heldCount' };
  }
  if (!Number.isInteger(reclaimedMins) || reclaimedMins < 0 || reclaimedMins > 10080) {
    return { ok: false, error: 'invalid reclaimedMins' };
  }
  return {
    ok: true,
    report: {
      teamId: body.teamId,
      week: body.week,
      memberHash: body.memberHash.toLowerCase(),
      heldCount,
      reclaimedMins
    }
  };
}

export async function recordTeamWeekly(db, report, nowIso = new Date().toISOString()) {
  await db
    .prepare(
      `INSERT OR REPLACE INTO team_weekly (team_id, week, member_hash, held_count, reclaimed_mins, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bind(report.teamId, report.week, report.memberHash, report.heldCount, report.reclaimedMins, nowIso)
    .run();
}

export async function computeTeamRoi(db, { teamId, week }) {
  const row = await db
    .prepare(
      `SELECT
        COUNT(DISTINCT member_hash) AS activeMembers,
        COALESCE(SUM(held_count), 0) AS totalHeld,
        COALESCE(SUM(reclaimed_mins), 0) AS totalReclaimedMins
      FROM team_weekly
      WHERE team_id = ? AND week = ?`
    )
    .bind(teamId, week)
    .first();

  const activeMembers = Number(row?.activeMembers || 0);
  if (activeMembers < K_ANON_MIN) {
    return {
      teamId,
      week,
      suppressed: true,
      reason: 'below_k_anonymity_threshold',
      minMembers: K_ANON_MIN,
      activeMembers
    };
  }

  const totalHeld = Number(row?.totalHeld || 0);
  const totalReclaimedMins = Number(row?.totalReclaimedMins || 0);
  return {
    teamId,
    week,
    suppressed: false,
    activeMembers,
    totalHeld,
    avgHeldPerMember: +(totalHeld / activeMembers).toFixed(1),
    totalReclaimedHours: +(totalReclaimedMins / 60).toFixed(1),
    avgReclaimedHours: +(totalReclaimedMins / 60 / activeMembers).toFixed(1)
  };
}
