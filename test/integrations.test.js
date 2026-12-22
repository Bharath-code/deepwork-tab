import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSlackToken, buildSlackFocusPayloads, buildSlackClearPayload } from '../lib/integrations.js';

test('validateSlackToken accepts user token format and rejects malformed or bot tokens', () => {
  const sampleUser = ['xoxp', '0000000000', '0000000000', 'testfixture'].join('-');
  const sampleExpiring = ['xoxe.xoxp', '1', 'testfixture000000'].join('-');
  const sampleBot = ['xoxb', 'bot', 'token', 'not', 'allowed', '000000'].join('-');

  assert.equal(validateSlackToken(sampleUser).valid, true);
  assert.equal(validateSlackToken(sampleExpiring).valid, true);
  assert.equal(validateSlackToken(sampleBot).valid, false);
  assert.equal(validateSlackToken('short').valid, false);
  assert.equal(validateSlackToken('').valid, false);
});

test('buildSlackFocusPayloads calculates expiration and DND minutes safely', () => {
  const now = 1_800_000_000_000;
  const endsAt = now + 50 * 60_000;
  const p = buildSlackFocusPayloads({ endsAt, now });
  assert.equal(p.dndMinutes, 50);
  assert.equal(p.profileBody.profile.status_emoji, ':dart:');
  assert.equal(p.profileBody.profile.status_expiration, Math.floor(endsAt / 1000));
  assert.match(p.profileBody.profile.status_text, /DeepWork Tab/);
  assert.equal(buildSlackClearPayload().profile.status_text, '');
});
