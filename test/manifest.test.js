import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_ORIGIN } from '../shared/config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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
    'https://hooks.slack.com/*',
    'https://discord.com/*'
  ]) {
    assert.ok(manifest.optional_host_permissions.includes(origin), `missing optional host ${origin}`);
  }
  assert.ok(!manifest.optional_host_permissions.includes('https://slack.com/*'));
});

test('all extension HTML pages reference only existing bundled local assets', () => {
  const pages = [
    'welcome/welcome.html',
    'popup/popup.html',
    'options/options.html',
    'intercept/intercept.html',
    'ritual/onething.html',
    'ritual/shutdown.html'
  ];
  const bundledDirs = new Set(['icons', 'shared', 'welcome', 'popup', 'options', 'intercept', 'ritual', 'content', 'lib', 'background']);
  for (const rel of pages) {
    const abs = resolve(ROOT, rel);
    const html = readFileSync(abs, 'utf8');
    for (const match of html.matchAll(/<img[^>]+src="([^"]+)"/gi)) {
      const src = match[1];
      if (/^https?:|^data:/i.test(src)) continue;
      const resolved = resolve(dirname(abs), src);
      assert.ok(existsSync(resolved), `${rel} references missing image ${src}`);
      const topDir = resolved.slice(ROOT.length + 1).split('/')[0];
      assert.ok(bundledDirs.has(topDir), `${rel} references unbundled directory ${topDir} (${src})`);
    }
  }
});
