import { bucketOf, titleFor } from './queue.js';

function cleanInline(str) {
  return String(str || '').replace(/[\r\n]+/g, ' ').replace(/[\[\]]/g, '').trim();
}

function renderItem(item) {
  const title = cleanInline(titleFor(item.url, item.title));
  const note = item.note ? ` - ${cleanInline(item.note)}` : '';
  const group = item.group ? ` (${cleanInline(item.group)})` : '';
  return `- [${title}](${item.url})${note}${group}`;
}

/**
 * Deterministic Obsidian-compatible Markdown representation of the local shelf.
 * Zero network calls, zero telemetry, ready for File System Access API mirroring.
 */
export function renderVaultMarkdown({ queue = [], snapshots = [], oneThing = null, now = Date.now() } = {}) {
  const isoDay = new Date(now).toISOString().slice(0, 10);
  const list = Array.isArray(queue) ? queue : [];
  const snaps = Array.isArray(snapshots) ? snapshots : [];

  const today = list.filter((i) => bucketOf(i, now) === 'today');
  const snoozed = list.filter((i) => bucketOf(i, now) === 'snoozed');
  const someday = list.filter((i) => bucketOf(i, now) === 'someday');

  const lines = [
    '---',
    'source: deepwork-tab',
    `updated: "${isoDay}"`,
    `shelved_count: ${list.length}`,
    `snapshot_count: ${snaps.length}`,
    '---',
    '',
    '# DeepWork Tab Shelf',
    ''
  ];

  if (oneThing?.text) {
    lines.push(`> Today's One Thing (${oneThing.day || isoDay}): ${cleanInline(oneThing.text)}`, '');
  }

  const section = (heading, items) => {
    lines.push(`## ${heading} (${items.length})`, '');
    if (!items.length) {
      lines.push('_Empty._', '');
      return;
    }
    for (const item of items) lines.push(renderItem(item));
    lines.push('');
  };

  section('Today', today);
  section('Snoozed', snoozed);
  section('Someday', someday);

  if (snaps.length) {
    lines.push(`## Project Snapshots (${snaps.length})`, '');
    for (const snap of snaps) {
      lines.push(`### ${cleanInline(snap.name)}`, '');
      for (const tab of snap.tabs || []) {
        lines.push(`- [${cleanInline(titleFor(tab.url, tab.title))}](${tab.url})`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}
