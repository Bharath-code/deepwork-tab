import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { API_ORIGIN } from '../shared/config.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

test('no install-time host access beyond the configured API worker', () => {
  assert.equal(manifest.content_scripts, undefined);
  assert.deepEqual(manifest.host_permissions, [`${API_ORIGIN}/*`]);
  assert.ok(manifest.permissions.includes('scripting'));
  assert.ok(manifest.permissions.includes('favicon'));
  for (const origin of [
    '*://www.youtube.com/*',
    '*://x.com/*',
    '*://www.reddit.com/*',
    '*://www.linkedin.com/*',
    'https://slack.com/*',
    'https://hooks.slack.com/*',
    'https://discord.com/*'
  ]) {
    assert.ok(manifest.optional_host_permissions.includes(origin), `missing optional host ${origin}`);
  }
});
