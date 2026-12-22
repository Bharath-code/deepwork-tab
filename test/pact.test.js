import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWebhookUrl, buildPactPayload } from '../lib/pact.js';

test('validateWebhookUrl classifies Slack, Discord, and generic HTTPS webhooks and rejects unsafe URLs', () => {
  assert.equal(validateWebhookUrl('https://hooks.slack.com/services/T00/B00/XXX').provider, 'slack');
  assert.equal(validateWebhookUrl('https://discord.com/api/webhooks/123/abc').provider, 'discord');
  assert.equal(validateWebhookUrl('https://example.com/hook').provider, 'generic');

  assert.equal(validateWebhookUrl('http://hooks.slack.com/services/T00').valid, false);
  assert.equal(validateWebhookUrl('https://localhost:3000/hook').valid, false);
  assert.equal(validateWebhookUrl('https://127.0.0.1/hook').valid, false);
  assert.equal(validateWebhookUrl('not a url').valid, false);
});

test('buildPactPayload formats per provider and strips any accidental URLs', () => {
  const slack = buildPactPayload({ provider: 'slack', change: 'raised cap from 7 to 12' });
  assert.equal(slack.text, 'DeepWork Tab accountability pact: raised cap from 7 to 12.');

  const discord = buildPactPayload({ provider: 'discord', change: 'disabled enforcement on https://secret.site' });
  assert.ok(!discord.content.includes('secret.site'));
  assert.match(discord.content, /\[redacted\]/);
});
