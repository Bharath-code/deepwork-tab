import { visibleItems, snoozeTargets } from '../lib/snooze.js';
import { isPro } from '../lib/entitlement.js';
import { weekSummary, fullSummary, shareText } from '../lib/receipt.js';
import {
  restoreAction,
  titleFor,
  queueAfterAdd,
  filterByBucket,
  queueStatus,
  createSnapshot,
  snapshotsAfterSave
} from '../lib/queue.js';
import { sessionState, formatRemaining } from '../lib/session.js';
import { BURST_BREATH_SECONDS, breathe, burstState, canStartBurst, effectiveLiveCap, prepareBurst } from '../lib/burst.js';
import { reclaimedFocus, detectPeakInsight } from '../lib/insights.js';
import { RULE_DEFAULTS, countedTabs, windowQueryFor, inWorkHours } from '../lib/rules.js';
import { streakDays, missedYesterday, phase, topFeeling, reofferDue, frogCollapsed, isStale } from '../lib/habit.js';
import { cleanThing, finishThing, thingsDoneThisWeek } from '../lib/ritual.js';
import { addRestoringUrls } from '../lib/intercept.js';
import { lensSvg, capState } from '../shared/lens.js';
import { cardModel, renderCard } from '../lib/card.js';
import { PRICING_URL } from '../shared/config.js';
import { domainOf, createFaviconNode } from '../shared/favicon.js';
import { syncVaultNow } from '../shared/vault-sync.js';

const $ = (id) => document.getElementById(id);
let frogOpen = false;
let activeBucket = 'today';
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Compositor-only exit animation (zero layout height thrashing). */
function leave(el, how) {
  if (reducedMotion) return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, fill: 'forwards' }).finished;
  const out = how === 'up'
    ? [{ transform: 'translate3d(0, 0, 0)', opacity: 1 }, { transform: 'translate3d(0, -8px, 0)', opacity: 0 }]
    : [{ transform: 'translate3d(0, 0, 0)', opacity: 1 }, { transform: 'translate3d(12px, 0, 0)', opacity: 0 }];
  return el.animate(out, { duration: 160, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'forwards' }).finished;
}

function ago(ts) {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function renderHeader(count, cap, { active, burstActive, remainingMs, burstRemainingMs, timeLeft, offHours, resume, streak }) {
  const state = capState(count, cap);
  document.body.classList.toggle('near', state === 'near' && !offHours);
  document.body.classList.toggle('resting', offHours);
  $('lens').innerHTML = lensSvg(count, cap, 52, 5, active ? timeLeft : burstActive ? burstRemainingMs / (30 * 60000) : null);
  $('count').textContent = count;
  $('cap').textContent = cap;
  const lead = offHours ? `Resting until ${resume}`
    : active ? `Focus - ${formatRemaining(remainingMs)} left`
    : burstActive ? `Burst - ${formatRemaining(burstRemainingMs)} left`
    : { over: `Close ${count - cap} to get under`, at: 'New tabs pause', near: 'One left', calm: '' }[state];
  const days = streakDays(streak);
  const run = days ? `day ${days} - ${phase(days).toLowerCase()}` : '';
  const miss = missedYesterday(streak) ? 'Missed yesterday. Today keeps it alive.' : '';
  $('lens').classList.toggle('automatic', days >= 66);
  $('stateLine').textContent = [lead, run, miss].filter(Boolean).join(' - ');
}

function renderReceipt(weekLog, pro, streak) {
  const { intercepts, queued, top, held } = weekSummary(weekLog);
  const hasAny = intercepts > 0 || queued > 0;
  $('rHeldCell').hidden = !intercepts;
  $('rHeld').textContent = held;
  $('receipt').hidden = !hasAny;
  $('receiptFull').hidden = !(hasAny && pro);
  $('upsell').hidden = pro;
  if (!hasAny) return;
  $('rIntercepts').textContent = intercepts;
  const reclaimed = reclaimedFocus(weekLog);
  $('rReclaimed').textContent = reclaimed.label;
  $('rReclaimed').title = `Estimated ~12 minutes protected per held moment (${reclaimed.held} held)`;
  const insight = detectPeakInsight(weekLog);
  $('rInsightRow').hidden = !insight;
  if (insight) $('rInsightRow').textContent = insight.summary;
  const days = streakDays(streak);
  $('rStreak').textContent = days;
  $('rStreakCell').hidden = !days;
  if (top) {
    $('rTop').textContent = top;
    $('rTopRow').hidden = false;
  } else {
    $('rTopRow').hidden = true;
  }
  if (!pro) return;

  const { byDay, topDomains, queueRate } = fullSummary(weekLog);
  $('rRate').textContent = `${queueRate}%`;
  const spark = $('rSpark');
  spark.replaceChildren();
  const peak = Math.max(...byDay, 1);
  for (const n of byDay) {
    const bar = document.createElement('span');
    bar.style.height = `${Math.round((n / peak) * 100)}%`;
    spark.appendChild(bar);
  }
  spark.setAttribute('aria-label', `Intercepts per day, oldest to newest: ${byDay.join(', ')}`);
  const list = $('rDomains');
  list.replaceChildren();
  for (const { domain, count } of topDomains) {
    const li = document.createElement('li');
    li.textContent = `${domain} - ${count}`;
    list.appendChild(li);
  }
}

async function render() {
  const [{ cap, queue = [], snapshots = [], streak, weekLog = [], session = null, burst = null, sessionPrefs = { cap: 3, mins: 50 }, oneThing }, pro, rules] = await Promise.all([
    chrome.storage.local.get({ cap: 7, queue: [], snapshots: [], streak: null, weekLog: [], session: null, burst: null, sessionPrefs: { cap: 3, mins: 50 }, oneThing: null }),
    isPro(),
    chrome.storage.local.get(RULE_DEFAULTS)
  ]);
  const allTabs = await chrome.tabs.query(windowQueryFor(rules));
  const upsell = $('upsell');
  if (upsell) upsell.href = PRICING_URL;
  const tabs = countedTabs(allTabs, rules);
  const { active, remainingMs } = sessionState(session);
  const bState = burstState(burst);
  const liveCap = effectiveLiveCap({ baseCap: cap, session, burst });

  $('lensFlow').textContent = `Flow (${cap})`;
  $('lensFlow').classList.toggle('active-flow', !bState.active && !active);
  $('lensBurst').hidden = bState.active;
  $('lensEndBurst').hidden = !bState.active;
  $('sessionStart').hidden = !pro || active;
  if (!cancelBreath) $('burstHint').hidden = true;

  const offHours = !active && !inWorkHours(rules.schedule);
  renderHeader(tabs.length, liveCap, {
    active,
    burstActive: bState.active,
    remainingMs,
    burstRemainingMs: bState.remainingMs,
    timeLeft: remainingMs / (sessionPrefs.mins * 60000),
    offHours,
    resume: rules.schedule?.start,
    streak
  });
  const today = oneThing?.text && oneThing.day === localDay();
  $('oneThing').hidden = !today;
  if (today) $('oneThingText').textContent = oneThing.text;
  renderReceipt(weekLog, pro, streak);
  const feel = topFeeling(weekLog);
  $('rFeelRow').hidden = !feel;
  if (feel) $('rFeel').textContent = `${feel.value} (${feel.count})`;
  $('oneDone').hidden = !today || !!oneThing.done;
  const due = reofferDue(queue);
  $('reoffer').hidden = !due;
  if (due) {
    $('reoffer').textContent = `Still want ${titleFor(due.url, due.title)}? It's been 10 minutes. It's on your shelf.`;
    due.remindAt = null;
    chrome.storage.local.set({ queue });
  }
  const share = shareText(weekSummary(weekLog), streakDays(streak));
  $('shareRow').hidden = !share;
  $('shareX').href = `https://x.com/intent/post?text=${encodeURIComponent(share)}`;

  const list = $('queue');
  list.replaceChildren();
  const frog = frogCollapsed({ oneThing }) && !frogOpen && queue.length > 0;
  $('frogBtn').hidden = !frog;
  list.hidden = frog;
  if (frog) {
    $('frogBtn').textContent = `After your one thing - ${queue.length} on the shelf. Show`;
    $('empty').hidden = true;
    $('exportBtn').hidden = true;
    $('shelfCount').textContent = queue.length;
    return;
  }

  const qStatus = queueStatus(queue);
  $('queueWarn').hidden = !qStatus.nearLimit;

  const bucketed = filterByBucket(queue, activeBucket);
  const shown = bucketed.map((item) => ({ item, i: queue.indexOf(item) })).filter(({ item, i }) => {
    if (i < 0) return false;
    if (activeBucket === 'snoozed' || activeBucket === 'all') return true;
    return visibleItems([item]).length > 0;
  });
  $('empty').hidden = shown.length > 0;
  $('exportBtn').hidden = queue.length === 0;
  $('shelfCount').textContent = queue.length || '';

  // Render saved Project Snapshots
  $('snapBox').hidden = snapshots.length === 0;
  const snapList = $('snapList');
  snapList.replaceChildren();
  for (const snap of snapshots) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'snap-name';
    name.textContent = `${snap.name} (${snap.tabs.length})`;
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'peer-btn';
    openBtn.textContent = 'Open';
    openBtn.addEventListener('click', async () => {
      const batch = snap.tabs.slice(0, 8);
      const { restoringUrls = [] } = await chrome.storage.local.get('restoringUrls');
      await chrome.storage.local.set({
        restoringUrls: addRestoringUrls(restoringUrls, batch.map((t) => t.url))
      });
      for (const t of batch) {
        await chrome.tabs.create({ url: t.url, active: false });
      }
      window.close();
    });
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'peer-btn';
    delBtn.textContent = 'x';
    delBtn.setAttribute('aria-label', `Delete snapshot ${snap.name}`);
    delBtn.addEventListener('click', async () => {
      const nextSnaps = snapshots.filter((s) => s.id !== snap.id);
      await chrome.storage.local.set({ snapshots: nextSnaps });
      await mirrorVault();
      render();
    });
    li.append(name, openBtn, delBtn);
    snapList.appendChild(li);
  }

  const snoozedCount = queue.length - visibleItems(queue).length;
  let note = $('snoozedNote');
  if (!note) {
    note = document.createElement('p');
    note.id = 'snoozedNote';
    note.className = 'muted';
    list.after(note);
  }
  note.hidden = snoozedCount === 0 || activeBucket === 'snoozed';
  note.textContent = `${snoozedCount} snoozed`;

  shown.forEach(({ item, i }) => {
    const li = document.createElement('li');
    li.classList.toggle('stale', isStale(item));
    const name = item.title || item.url;
    const domain = domainOf(item.url);

    li.appendChild(createFaviconNode(item.url, 16, 'site-fav'));

    const text = document.createElement('span');
    text.className = 'row-text';
    const title = document.createElement('span');
    title.className = 'row-title';
    title.textContent = name.replace(/^https?:\/\//, '');
    title.title = item.url;
    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent = [domain, ago(item.ts), item.group].filter(Boolean).join(' - ');
    text.append(title, meta);
    if (item.note) {
      const note = document.createElement('span');
      note.className = 'row-note';
      note.textContent = item.note;
      text.append(note);
    }
    li.appendChild(text);

    const acts = document.createElement('span');
    acts.className = 'acts';

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'open';
    open.textContent = 'Open';
    open.setAttribute('aria-label', `Open ${name}`);
    open.addEventListener('click', () => restoreItem(item, i, li));
    acts.appendChild(open);

    const zzz = document.createElement('button');
    zzz.type = 'button';
    zzz.className = 'zzz';
    zzz.textContent = 'Zzz';
    zzz.setAttribute('aria-label', `Snooze ${name}`);
    zzz.addEventListener('click', () => openSnoozeMenu(i, li, zzz));
    acts.appendChild(zzz);

    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'x';
    del.setAttribute('aria-label', `Remove ${name} from shelf`);
    del.addEventListener('click', () => dismissAt(i, li));
    acts.appendChild(del);

    li.appendChild(acts);
    list.appendChild(li);
  });
}

async function mirrorVault() {
  const state = await chrome.storage.local.get({ queue: [], snapshots: [], oneThing: null });
  await syncVaultNow(state).catch(() => {});
}

async function removeAt(i) {
  const { queue = [] } = await chrome.storage.local.get('queue');
  queue.splice(i, 1);
  await chrome.storage.local.set({ queue });
  await mirrorVault();
}

let undo = null;

function clearUndo() {
  if (undo?.timer) clearTimeout(undo.timer);
  undo = null;
}

async function dismissAt(i, li) {
  const { queue = [] } = await chrome.storage.local.get('queue');
  const item = queue[i];
  if (!item) return;
  const next = li?.nextElementSibling || li?.previousElementSibling;
  queue.splice(i, 1);
  await chrome.storage.local.set({ queue });
  mirrorVault();
  clearUndo();
  undo = {
    item,
    index: i,
    timer: setTimeout(() => {
      undo = null;
      $('undoBar').hidden = true;
      $('status').textContent = '';
    }, 5000)
  };
  $('status').textContent = 'Removed from shelf. Press Z to undo.';
  if (li) await leave(li, 'side');
  $('undoBar').hidden = false;
  await render();
  const focusTo = next && [...$('queue').children].find((r) => r.querySelector('.row-title')?.title === next.querySelector('.row-title')?.title);
  (focusTo?.querySelector('.open') || $('undoBtn')).focus();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'z' && e.key !== 'Z') return;
  if (!undo) return;
  if (e.target.closest('input, textarea')) return;
  e.preventDefault();
  restoreUndo();
});

async function restoreUndo() {
  if (!undo) return;
  const snapshot = undo.item;
  const at = undo.index;
  clearUndo();
  $('undoBar').hidden = true;
  const { queue = [] } = await chrome.storage.local.get('queue');
  queue.splice(at, 0, snapshot);
  await chrome.storage.local.set({ queue });
  mirrorVault();
  $('status').textContent = 'Restored';
  render();
}

let pendingRestore = null;

function hideSwap() {
  pendingRestore = null;
  $('swap').hidden = true;
  $('swapTabs').replaceChildren();
}

async function restoreItem(item, index, li) {
  const [{ cap, session = null, burst = null }, rules] = await Promise.all([
    chrome.storage.local.get({ cap: 7, session: null, burst: null }),
    chrome.storage.local.get(RULE_DEFAULTS)
  ]);
  const tabs = await chrome.tabs.query(windowQueryFor(rules));
  const openUrls = tabs.map((t) => t.url).filter(Boolean);
  const enforced = sessionState(session).active || inWorkHours(rules.schedule);
  const liveCap = enforced ? effectiveLiveCap({ baseCap: cap, session, burst }) : Infinity;
  const plan = restoreAction({ cap: liveCap, tabCount: countedTabs(tabs, rules).length, queuedUrl: item.url, openUrls });

  if (plan.action === 'focus') {
    const existing = tabs.find((t) => t.url === item.url);
    await removeAt(index);
    if (existing) await chrome.tabs.update(existing.id, { active: true });
    window.close();
    return;
  }

  if (plan.action === 'open') {
    if (li) await leave(li, 'up');
    await removeAt(index);
    const { restoringUrls = [] } = await chrome.storage.local.get('restoringUrls');
    await chrome.storage.local.set({ restoringUrls: addRestoringUrls(restoringUrls, [item.url]) });
    chrome.tabs.create({ url: item.url });
    window.close();
    return;
  }

  pendingRestore = { item };
  $('swapTarget').textContent = titleFor(item.url, item.title);
  $('swap').hidden = false;
  const list = $('swapTabs');
  list.replaceChildren();
  const candidates = tabs.slice().sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0));
  for (const t of candidates) {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.textContent = t.title || t.url;
    btn.title = t.url;
    btn.setAttribute('aria-label', `Close ${t.title || t.url} and open the shelved page`);
    btn.addEventListener('click', () => finishSwap(t));
    li.appendChild(btn);
    list.appendChild(li);
  }
  list.querySelector('button')?.focus();
  $('status').textContent = 'Pick a tab to close, then the shelved page opens';
}

async function finishSwap(tab) {
  if (!pendingRestore) return;
  const { item } = pendingRestore;
  pendingRestore = null;
  const { queue = [] } = await chrome.storage.local.get('queue');
  let next = queue;
  const saved = /^https?:\/\//i.test(tab.url || '');
  if (saved) {
    next = queueAfterAdd(queue, {
      url: tab.url,
      title: titleFor(tab.url, tab.title),
      ts: Date.now()
    });
  }
  next = next.filter((q) => q.url !== item.url);
  await chrome.storage.local.set({ queue: next });
  await mirrorVault();
  try {
    await chrome.tabs.remove(tab.id);
  } catch {}
  const { restoringUrls = [] } = await chrome.storage.local.get('restoringUrls');
  await chrome.storage.local.set({ restoringUrls: addRestoringUrls(restoringUrls, [item.url]) });
  chrome.tabs.create({ url: item.url });
  window.close();
}

let snoozeAnchor = null;

function closeSnoozeMenu() {
  document.querySelector('.snooze-menu')?.remove();
  snoozeAnchor = null;
}

async function openSnoozeMenu(i, row, anchor) {
  closeSnoozeMenu();
  const menu = document.createElement('div');
  menu.id = 'snoozeMenu';
  menu.className = 'snooze-menu';
  for (const { label, at } of snoozeTargets()) {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', async () => {
      const { queue = [] } = await chrome.storage.local.get('queue');
      if (!queue[i]) return;
      queue[i].snoozedUntil = at;
      await chrome.storage.local.set({ queue });
      mirrorVault();
      closeSnoozeMenu();
      $('status').textContent = `Snoozed until ${label.toLowerCase()}`;
      render();
    });
    menu.appendChild(b);
  }
  row.after(menu);
  snoozeAnchor = anchor;
  menu.querySelector('button').focus();
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('burstForm').hidden) {
    e.preventDefault();
    closeBurstForm();
    $('lensBurst').focus();
    return;
  }
  if (!$('swap').hidden) {
    hideSwap();
    render();
    return;
  }
  const menu = document.querySelector('.snooze-menu');
  if (!menu) return;
  const anchor = snoozeAnchor;
  closeSnoozeMenu();
  if (anchor && anchor.isConnected) {
    anchor.focus();
  } else {
    $('queue').querySelector('.open')?.focus();
  }
});

$('swapCancel').addEventListener('click', () => {
  hideSwap();
  render();
});

$('sessionStart').addEventListener('click', async () => {
  const { sessionPrefs = { cap: 3, mins: 50 } } = await chrome.storage.local.get('sessionPrefs');
  await chrome.storage.local.set({
    session: { cap: sessionPrefs.cap, endsAt: Date.now() + sessionPrefs.mins * 60000 }
  });
  render();
});

$('settingsBtn').addEventListener('click', () => chrome.runtime.openOptionsPage());

let exportResetTimer = null;
$('exportBtn').addEventListener('click', async () => {
  const { queue = [] } = await chrome.storage.local.get('queue');
  if (!queue.length) return;
  const md = queue.map((item) => `- [${item.title || item.url}](${item.url})${item.note ? ` - ${cleanThing(item.note)}` : ''}`).join('\n');
  await navigator.clipboard.writeText(md);
  const label = `Copied ${queue.length} link${queue.length === 1 ? '' : 's'}`;
  $('status').textContent = label;
  const btn = $('exportBtn');
  const idle = btn.querySelector('.lbl-idle');
  const done = btn.querySelector('.lbl-done');
  if (idle && done) {
    done.textContent = label;
    idle.dataset.hidden = 'true';
    done.dataset.hidden = 'false';
  }
  btn.classList.add('copied');
  clearTimeout(exportResetTimer);
  exportResetTimer = setTimeout(() => {
    if (idle && done) {
      idle.dataset.hidden = 'false';
      done.dataset.hidden = 'true';
    }
    btn.classList.remove('copied');
  }, 1800);
});

$('undoBtn').addEventListener('click', restoreUndo);

$('queue').addEventListener('keydown', (e) => {
  const row = e.target.closest('li');
  if (!row) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const to = e.key === 'ArrowDown' ? row.nextElementSibling : row.previousElementSibling;
    to?.querySelector('.open')?.focus();
    e.preventDefault();
  } else if (e.key === 'Backspace' || e.key === 'Delete') {
    row.querySelector('[aria-label^="Remove"]')?.click();
    e.preventDefault();
  }
});

$('shareBtn').addEventListener('click', async () => {
  const { weekLog = [], streak = null } = await chrome.storage.local.get(['weekLog', 'streak']);
  const text = shareText(weekSummary(weekLog), streakDays(streak));
  if (!text) return;
  await navigator.clipboard.writeText(text);
  $('status').textContent = 'This week copied. Paste it anywhere.';
});

$('shareImg').addEventListener('click', async () => {
  const { weekLog = [], streak = null, doneDays = [] } = await chrome.storage.local.get(['weekLog', 'streak', 'doneDays']);
  const model = cardModel(weekSummary(weekLog), streakDays(streak), thingsDoneThisWeek(doneDays));
  if (!model) return;
  const blob = await renderCard(model);
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    $('status').textContent = 'Image copied. Paste it anywhere.';
  } catch {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'deepwork-week.png' });
    a.click();
    URL.revokeObjectURL(a.href);
    $('status').textContent = 'Image saved.';
  }
});

chrome.storage.local.get({ onboarded: true }).then(async ({ onboarded }) => {
  if (onboarded !== false) return render();
  const url = chrome.runtime.getURL('welcome/welcome.html');
  const [open] = await chrome.tabs.query({ url });
  if (open) await chrome.tabs.update(open.id, { active: true });
  else await chrome.tabs.create({ url });
  window.close();
});

$('frogBtn').addEventListener('click', () => {
  frogOpen = true;
  render();
});

$('oneDone').addEventListener('click', async () => {
  const { oneThing, doneDays } = await chrome.storage.local.get(['oneThing', 'doneDays']);
  if (oneThing) await chrome.storage.local.set(finishThing(oneThing, doneDays));
  render();
});

function selectBucketTab(btn, moveFocus = false) {
  activeBucket = btn.dataset.bucket;
  for (const b of $('gtdTabs').querySelectorAll('button[role="tab"]')) {
    const on = b === btn;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  }
  if (moveFocus) btn.focus();
  render();
}

$('gtdTabs').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-bucket]');
  if (!btn) return;
  selectBucketTab(btn, false);
});

$('gtdTabs').addEventListener('keydown', (e) => {
  const tabs = [...$('gtdTabs').querySelectorAll('button[role="tab"]')];
  const idx = tabs.indexOf(e.target);
  if (idx < 0) return;
  if (e.key === 'ArrowRight') {
    e.preventDefault();
    selectBucketTab(tabs[(idx + 1) % tabs.length], true);
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    selectBucketTab(tabs[(idx - 1 + tabs.length) % tabs.length], true);
  } else if (e.key === 'Home') {
    e.preventDefault();
    selectBucketTab(tabs[0], true);
  } else if (e.key === 'End') {
    e.preventDefault();
    selectBucketTab(tabs[tabs.length - 1], true);
  }
});

let cancelBreath = null;

function burstHint(text) {
  $('burstHint').textContent = text;
  $('burstHint').hidden = !text;
}

async function burstContext() {
  const [{ cap, session, burst }, rules] = await Promise.all([
    chrome.storage.local.get({ cap: 7, session: null, burst: null }),
    chrome.storage.local.get(RULE_DEFAULTS)
  ]);
  const open = countedTabs(await chrome.tabs.query(windowQueryFor(rules)), rules).length;
  return { baseCap: cap, session, burst, open };
}

function closeBurstForm() {
  cancelBreath?.();
  cancelBreath = null;
  $('burstForm').hidden = true;
  $('burstReason').value = '';
  $('burstReason').readOnly = false;
  $('burstGo').disabled = false;
  burstHint('');
}

async function openBurst(reason) {
  const ready = prepareBurst({ reason, ...(await burstContext()) });
  closeBurstForm();
  if (!ready.ok) {
    burstHint(ready.error);
    return;
  }
  await chrome.storage.local.set({ burst: ready.burst });
  $('status').textContent = `Research Burst active for 30 minutes at cap ${ready.burst.cap}`;
  render();
}

$('lensBurst').addEventListener('click', async () => {
  const check = canStartBurst(await burstContext());
  if (!check.ok) {
    burstHint(check.reason);
    return;
  }
  $('burstForm').hidden = false;
  $('burstReason').focus();
});

$('burstForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (cancelBreath) return;
  const reason = $('burstReason').value;
  const ready = prepareBurst({ reason, ...(await burstContext()) });
  if (!ready.ok) {
    burstHint(ready.error);
    $('status').textContent = ready.error;
    return;
  }
  if (cancelBreath) return;
  $('burstReason').readOnly = true;
  $('burstGo').disabled = true;
  $('burstCancel').focus();
  $('status').textContent = `Breathe. The burst opens in ${BURST_BREATH_SECONDS} seconds. Keep this open.`;
  cancelBreath = breathe(
    BURST_BREATH_SECONDS,
    (left) => burstHint(`Breathe. The burst opens in ${left}s. Keep this open.`),
    () => openBurst(reason)
  );
});

$('burstCancel').addEventListener('click', () => {
  closeBurstForm();
  $('lensBurst').focus();
});

$('lensEndBurst').addEventListener('click', async () => {
  const { burst = null } = await chrome.storage.local.get('burst');
  if (burst) {
    await chrome.storage.local.set({ burst: { ...burst, endsAt: Date.now() - 1000 } });
  }
  render();
});

$('snapSaveBtn').addEventListener('click', async () => {
  const rules = await chrome.storage.local.get(RULE_DEFAULTS);
  const allTabs = await chrome.tabs.query(windowQueryFor(rules));
  const open = countedTabs(allTabs, rules);
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const snap = createSnapshot(`Workspace ${stamp}`, open);
  if (!snap) return;
  const { snapshots = [], queue = [], oneThing = null } = await chrome.storage.local.get(['snapshots', 'queue', 'oneThing']);
  const next = snapshotsAfterSave(snapshots, snap);
  await chrome.storage.local.set({ snapshots: next });
  syncVaultNow({ queue, snapshots: next, oneThing }).catch(() => {});
  $('status').textContent = `Saved ${snap.tabs.length} tabs to snapshot.`;
  render();
});
