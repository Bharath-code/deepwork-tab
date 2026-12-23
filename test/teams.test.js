import { test } from 'node:test';
import assert from 'node:assert/strict';
import { K_ANON_MIN, validateTeamReport, recordTeamWeekly, computeTeamRoi } from '../heartbeat/src/teams.js';
import worker from '../heartbeat/src/worker.js';
import { mintLicenseKey, DEFAULT_PUBLIC_KEY_JWK } from '../heartbeat/src/license-mint.js';
import { PUBLIC_KEY_JWK } from '../lib/entitlement.js';

function fakeTeamD1() {
  const rows = new Map();
  return {
    prepare(sql) {
      const q = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...args) {
          return {
            async run() {
              if (q.startsWith('INSERT OR REPLACE INTO team_weekly')) {
                const key = `${args[0]}:${args[1]}:${args[2]}`;
                rows.set(key, {
                  team_id: args[0],
                  week: args[1],
                  member_hash: args[2],
                  held_count: args[3],
                  reclaimed_mins: args[4]
                });
                return { success: true };
              }
              throw new Error(`Unhandled run SQL: ${q}`);
            },
            async first() {
              if (q.startsWith('SELECT COUNT(DISTINCT member_hash)')) {
                const [teamId, week] = args;
                const matched = [...rows.values()].filter((r) => r.team_id === teamId && r.week === week);
                return {
                  activeMembers: matched.length,
                  totalHeld: matched.reduce((s, r) => s + r.held_count, 0),
                  totalReclaimedMins: matched.reduce((s, r) => s + r.reclaimed_mins, 0)
                };
              }
              throw new Error(`Unhandled first SQL: ${q}`);
            }
          };
        }
      };
    }
  };
}

test('validateTeamReport rejects any URL, domain, email, or unexpected field at the schema boundary', () => {
  const base = {
    teamId: 'acme_eng',
    week: '2026-W52',
    memberHash: 'a1b2c3d4e5f60718',
    heldCount: 18,
    reclaimedMins: 216
  };
  assert.equal(validateTeamReport(base).ok, true);
  assert.equal(validateTeamReport({ ...base, url: 'https://youtube.com' }).ok, false);
  assert.equal(validateTeamReport({ ...base, email: 'dev@acme.com' }).ok, false);
  assert.equal(validateTeamReport({ ...base, week: '2026-12-22' }).ok, false);
  assert.equal(validateTeamReport({ ...base, heldCount: -1 }).ok, false);
});

test('computeTeamRoi suppresses all metrics below k=5 members and aggregates cleanly at k>=5', async () => {
  const db = fakeTeamD1();
  for (let i = 1; i <= 4; i++) {
    await recordTeamWeekly(db, {
      teamId: 'acme_eng',
      week: '2026-W52',
      memberHash: `000000000000000${i}`,
      heldCount: 10,
      reclaimedMins: 120
    });
  }

  const below = await computeTeamRoi(db, { teamId: 'acme_eng', week: '2026-W52' });
  assert.equal(below.suppressed, true);
  assert.equal(below.minMembers, K_ANON_MIN);
  assert.equal(below.totalHeld, undefined);

  await recordTeamWeekly(db, {
    teamId: 'acme_eng',
    week: '2026-W52',
    memberHash: '0000000000000005',
    heldCount: 20,
    reclaimedMins: 240
  });

  const above = await computeTeamRoi(db, { teamId: 'acme_eng', week: '2026-W52' });
  assert.equal(above.suppressed, false);
  assert.equal(above.activeMembers, 5);
  assert.equal(above.totalHeld, 60);
  assert.equal(above.avgHeldPerMember, 12);
  assert.equal(above.totalReclaimedHours, 12);
  assert.equal(above.avgReclaimedHours, 2.4);
});

test('Worker public key matches extension PUBLIC_KEY_JWK and POST /teams/report requires a signed team license', async () => {
  assert.deepEqual(DEFAULT_PUBLIC_KEY_JWK, PUBLIC_KEY_JWK);

  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const privateJwk = await crypto.subtle.exportKey('jwk', privateKey);
  const publicJwk = await crypto.subtle.exportKey('jwk', publicKey);

  const db = fakeTeamD1();
  const env = { DB: db, LICENSE_PUBLIC_JWK: JSON.stringify(publicJwk) };
  const report = {
    teamId: 'acme_eng',
    week: '2026-W52',
    memberHash: 'a1b2c3d4e5f60718',
    heldCount: 14,
    reclaimedMins: 168
  };

  // Unauthenticated request is rejected
  const unauth = await worker.fetch(
    new Request('https://ping.test/teams/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report)
    }),
    env
  );
  assert.equal(unauth.status, 401);

  // Valid lifetime personal key is rejected (must be a team plan key)
  const personalKey = await mintLicenseKey({ email: 'solo@example.com', plan: 'lifetime', privateJwk });
  const wrongPlan = await worker.fetch(
    new Request('https://ping.test/teams/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${personalKey}` },
      body: JSON.stringify(report)
    }),
    env
  );
  assert.equal(wrongPlan.status, 401);

  // Expired team key is rejected
  const expiredTeamKey = await mintLicenseKey({
    email: 'it@acme.com',
    plan: 'team',
    exp: Date.now() - 10_000,
    privateJwk
  });
  const expiredRes = await worker.fetch(
    new Request('https://ping.test/teams/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${expiredTeamKey}` },
      body: JSON.stringify(report)
    }),
    env
  );
  assert.equal(expiredRes.status, 401);

  // Valid active team key succeeds
  const validTeamKey = await mintLicenseKey({
    email: 'it@acme.com',
    plan: 'team',
    exp: Date.now() + 86_400_000,
    privateJwk
  });
  const okRes = await worker.fetch(
    new Request('https://ping.test/teams/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${validTeamKey}` },
      body: JSON.stringify(report)
    }),
    env
  );
  assert.equal(okRes.status, 200);
});
