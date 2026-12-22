import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderVaultMarkdown } from '../lib/vault.js';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const DAY = 86_400_000;

test('renderVaultMarkdown emits Obsidian frontmatter and groups items by GTD bucket', () => {
  const md = renderVaultMarkdown({
    now: NOW,
    oneThing: { day: '2026-12-22', text: 'Ship Dodo webhook' },
    queue: [
      { url: 'https://linear.app/issue/1', title: 'Issue [1]', ts: NOW - 1000, note: 'check spec' },
      { url: 'https://youtube.com/watch?v=x', title: 'Talk', ts: NOW - 2000, snoozedUntil: NOW + 3600000 },
      { url: 'https://arxiv.org/abs/1', title: 'Old paper', ts: NOW - 10 * DAY }
    ],
    snapshots: [
      { id: 's1', name: 'Billing Sprint', ts: NOW, tabs: [{ url: 'https://docs.dodopayments.com', title: 'Dodo Docs' }] }
    ]
  });

  assert.match(md, /source: deepwork-tab/);
  assert.match(md, /updated: "2026-12-22"/);
  assert.match(md, /shelved_count: 3/);
  assert.match(md, /Today's One Thing \(2026-12-22\): Ship Dodo webhook/);
  assert.match(md, /## Today \(1\)\n\n- \[Issue 1\]\(https:\/\/linear\.app\/issue\/1\) - check spec/);
  assert.match(md, /## Snoozed \(1\)\n\n- \[Talk\]\(https:\/\/youtube\.com\/watch\?v=x\)/);
  assert.match(md, /## Someday \(1\)\n\n- \[Old paper\]\(https:\/\/arxiv\.org\/abs\/1\)/);
  assert.match(md, /### Billing Sprint\n\n- \[Dodo Docs\]\(https:\/\/docs\.dodopayments\.com\)/);
});

test('renderVaultMarkdown handles an empty shelf cleanly', () => {
  const md = renderVaultMarkdown({ queue: [], now: NOW });
  assert.match(md, /shelved_count: 0/);
  assert.match(md, /## Today \(0\)\n\n_Empty\._/);
});
