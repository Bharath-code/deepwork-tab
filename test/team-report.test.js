import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isoWeekOf,
  deriveMemberHash,
  buildTeamReportPayload,
  shouldSendTeamReport
} from '../lib/team-report.js';
import { validateTeamReport } from '../heartbeat/src/teams.js';

test('isoWeekOf returns valid YYYY-Www across normal and boundary dates', () => {
  assert.equal(isoWeekOf(Date.UTC(2026, 0, 1)), '2026-W01');
  assert.equal(isoWeekOf(Date.UTC(2026, 11, 23)), '2026-W52');
  assert.equal(isoWeekOf(Date.UTC(2026, 11, 31)), '2026-W53');
});

test('deriveMemberHash is deterministic, scoped per team, and 32 hex chars', async () => {
  const h1 = await deriveMemberHash('install-abc', 'acme-eng');
  const h2 = await deriveMemberHash('install-abc', 'acme-eng');
  const h3 = await deriveMemberHash('install-abc', 'other-org');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
  assert.match(h1, /^[a-f0-9]{32}$/);
});

test('buildTeamReportPayload produces strict 5-field payload accepted by server validator', async () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0);
  const memberHash = await deriveMemberHash('install-xyz', 'acme-eng');
  const weekLog = [
    { type: 'intercept', ts: now - 3_600_000, domain: 'youtube.com' },
    { type: 'queue', ts: now - 3_500_000, domain: 'youtube.com' },
    { type: 'intercept', ts: now - 1_800_000, domain: 'x.com' },
    { type: 'intercept', ts: now - 1_200_000, domain: 'reddit.com' }
  ];

  const payload = buildTeamReportPayload({ teamId: 'acme-eng', memberHash, weekLog, now });
  assert.ok(payload);
  assert.deepEqual(Object.keys(payload).sort(), ['heldCount', 'memberHash', 'reclaimedMins', 'teamId', 'week']);
  assert.equal(payload.heldCount, 3);
  assert.equal(payload.reclaimedMins, 36);
  assert.equal(payload.week, '2026-W52');

  const raw = JSON.stringify(payload);
  assert.ok(!raw.includes('youtube.com'));
  assert.ok(!raw.includes('x.com'));
  assert.ok(!raw.includes('reddit.com'));

  const serverCheck = validateTeamReport(payload);
  assert.equal(serverCheck.ok, true);
});

test('buildTeamReportPayload returns null for missing or malformed teamId', () => {
  assert.equal(buildTeamReportPayload({ teamId: '', memberHash: 'abcdef0123456789' }), null);
  assert.equal(buildTeamReportPayload({ teamId: 'bad id!', memberHash: 'abcdef0123456789' }), null);
});

test('shouldSendTeamReport only fires when managed teamId exists and not yet sent today', () => {
  assert.equal(shouldSendTeamReport({ teamId: '', lastTeamReportDay: '', today: '2026-12-23' }), false);
  assert.equal(shouldSendTeamReport({ teamId: 'acme-eng', lastTeamReportDay: '', today: '2026-12-23' }), true);
  assert.equal(shouldSendTeamReport({ teamId: 'acme-eng', lastTeamReportDay: '2026-12-23', today: '2026-12-23' }), false);
  assert.equal(shouldSendTeamReport({ teamId: 'acme-eng', lastTeamReportDay: '2026-12-22', today: '2026-12-23' }), true);
});
