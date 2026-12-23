import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeManagedPolicy, mergeWithManaged, capCeiling } from '../lib/managed.js';

test('sanitizeManagedPolicy keeps valid GPO fields and drops malformed values', () => {
  const clean = sanitizeManagedPolicy({
    defaultCap: 8,
    enforceCap: true,
    exemptDomains: ['https://jira.company.com/browse', 'bad host', 'docs.company.com'],
    teamQuietHours: { on: true, days: [1, 2, 3, 4, 5], start: '09:30', end: '12:00' },
    teamLicenseToken: 'aaaabbbbccccddddeeee.ffffgggghhhhiiiijjjj'
  });
  assert.equal(clean.defaultCap, 8);
  assert.equal(clean.enforceCap, true);
  assert.deepEqual(clean.exemptDomains, ['jira.company.com', 'docs.company.com']);
  assert.equal(clean.teamQuietHours.start, '09:30');

  assert.deepEqual(sanitizeManagedPolicy({ defaultCap: 999, teamQuietHours: { on: true, start: '99:00', end: '10:00' } }), {});
});

test('mergeWithManaged enforces cap ceiling when enforceCap is true while allowing stricter local caps', () => {
  const managed = {
    defaultCap: 8,
    enforceCap: true,
    exemptDomains: ['jira.company.com'],
    teamLicenseToken: 'token.sig'
  };
  const loosenedLocal = mergeWithManaged({ cap: 15, exemptDomains: ['slack.com'] }, managed);
  assert.equal(loosenedLocal.cap, 8);
  assert.deepEqual(loosenedLocal.exemptDomains, ['slack.com', 'jira.company.com']);
  assert.equal(loosenedLocal.licenseToken, 'token.sig');

  const stricterLocal = mergeWithManaged({ cap: 5, licenseToken: 'personal.key' }, managed);
  assert.equal(stricterLocal.cap, 5);
  assert.equal(stricterLocal.licenseToken, 'personal.key');
});

test('the cap ceiling exists only while the policy enforces one', () => {
  assert.equal(capCeiling({ defaultCap: 8, enforceCap: true }), 8);
  assert.equal(capCeiling({ defaultCap: 8 }), null);
  assert.equal(capCeiling({}), null);
});
