import { sessionState, formatRemaining } from '../lib/session.js';
import { BURST_BREATH_SECONDS, MIN_BURST_REASON, breathe, canStartBurst, effectiveLiveCap, prepareBurst } from '../lib/burst.js';
import { interceptsFor, rampDelayMs } from '../lib/ramp.js';
import { isPro } from '../lib/entitlement.js';
import { queueAfterAdd, titleFor } from '../lib/queue.js';
import { wrapFocus } from '../lib/focus.js';
import { RULE_DEFAULTS, countedTabs, windowQueryFor } from '../lib/rules.js';
import { FEELINGS, REOFFER_MS, reofferDue } from '../lib/habit.js';
import { cleanThing } from '../lib/ritual.js';
import { evaluateInterceptState, isHttpTarget, typedTarget } from '../lib/intercept.js';
import { lensSvg } from '../shared/lens.js';
import { domainOf, createFaviconNode } from '../shared/favicon.js';
import { syncVaultNow } from '../shared/vault-sync.js';

const params = new URLSearchParams(location.search);
const fromNewTab = params.has('target');
const target = params.get('target') || '';
const targetTitleParam = params.get('title') || '';
const hasTarget = isHttpTarget(target);

const HEADLINES = [
  'Pause before the next tab.',
  'Pause. What were you doing?',
  'This is the moment that matters.',
  'Is this the thing?',
  'Hold that thought.'
];

const $ = (id) => document.getElementById(id);
let acting = false;
let feeling = '';
let listShown = false;
let queueArmed = true;
let rampPending = Promise.resolve();
let skipAnim = null;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

function announce(msg) {
  $('status').textContent = msg;
}

function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pickHeadline() {
  const d = new Date();
  const dayIndex = Math.floor((d - d.getTimezoneOffset() * 60000) / 86400000);
  return HEADLINES[dayIndex % HEADLINES.length];
}

function dayPhase(h = new Date().getHours()) {
  return h >= 5 && h < 10 ? 'dawn' : h >= 10 && h < 16 ? 'day' : h >= 16 && h < 20 ? 'dusk' : 'night';
}

function shortUrl(url) {
  return url.replace(/^https?:\/\/(www\.)?/i, '');
}

let liveCapShown = 0;
let sessionLine = '';

function renderMeta(open) {
  $('lens').innerHTML = lensSvg(open, liveCapShown, 22, 2.6);
  const tail = sessionLine || (open > liveCapShown ? `${open - liveCapShown} over` : 'at your limit');
  $('meta').textContent = `${open} of ${liveCapShown} open - ${tail}`;
}

async function logEvent(eventType, domain = '', value = '') {
  chrome.runtime.sendMessage({ type: 'logEvent', eventType, domain, value }).catch(() => {});
}

let me = null;
let session = null;
let cancelBreath = null;
let burstAsked = false;

async function init() {
  document.documentElement.dataset.phase = dayPhase();
  $('headline').textContent = pickHeadline();
  // A tab opened in the background is not a pause until someone sees it.
  if (document.hidden) await new Promise((seen) => document.addEventListener('visibilitychange', seen, { once: true }));

  const [{ cap, reason, enabled, oneThing }, { session: storedSession = null, burst: storedBurst = null, capCeiling: ceiling = null }] = await Promise.all([
    chrome.storage.local.get({ cap: 7, reason: '', enabled: true, oneThing: null }),
    chrome.storage.local.get(['session', 'burst', 'capCeiling'])
  ]);
  session = storedSession;
  const { active, remainingMs } = sessionState(session);
  const liveCap = effectiveLiveCap({ baseCap: cap, session, burst: storedBurst });
  me = await chrome.tabs.getCurrent();
  const allTabs = await countableTabs();
  const decision = evaluateInterceptState({
    enabled,
    allCountedTabs: allTabs,
    selfTabId: me?.id ?? null,
    target,
    fromNewTab,
    liveCap
  });
  $('burstBtn').hidden = !canStartBurst({ burst: storedBurst, session, baseCap: cap, open: decision.openCount, ceiling }).ok;
  liveCapShown = liveCap;
  if (active) sessionLine = `focus session - ${formatRemaining(remainingMs)} left`;
  renderMeta(decision.openCount);

  if (oneThing?.text && oneThing.day === localDay()) {
    $('oneThingText').textContent = oneThing.text;
    $('oneThing').hidden = false;
  } else if (reason) {
    $('reason').textContent = reason;
    $('reason').hidden = false;
  }

  if (hasTarget) {
    const readableTitle = titleFor(target, targetTitleParam);
    $('targetTitle').textContent = readableTitle;
    $('targetUrl').textContent = shortUrl(target);
    $('targetUrl').title = target;
    const fav = createFaviconNode(target, 20, 'favicon');
    fav.id = 'favicon';
    $('favicon').replaceWith(fav);
    $('targetX').hidden = false;
  } else {
    $('queueBtn').hidden = true;
    $('laterBtn').hidden = true;
    $('feel').hidden = true;
    $('moreBtn').hidden = true;
    $('more').hidden = false;
    if (fromNewTab) {
      $('intentLabel').textContent = 'Which page did you come to open?';
      $('intent').placeholder = 'Type or paste a web address, then press Enter';
      $('whereto').textContent = 'Enter shelves it for later. Close one tab and you are through.';
    } else {
      $('intentKey').hidden = true;
      $('closeBtn').classList.add('primary');
      $('whereto').textContent = 'Close one tab and you are through. Its address is saved safely to your shelf.';
    }
    $('whereto').hidden = false;
  }

  if (!decision.shouldIntercept) {
    passThrough(decision.passThroughAction);
    return;
  }

  const { weekLog = [] } = await chrome.storage.local.get('weekLog');
  logEvent('intercept', hasTarget ? domainOf(target) : '');
  showFirstRunNoteOnce();
  showReoffer();
  if (hasTarget) showLastReason();
  rampPending = armRamp(weekLog);
  if (hasTarget) $('queueBtn').focus();
  else if (fromNewTab) $('intent').focus();
}

async function armRamp(weekLog) {
  if (!hasTarget || !(await isPro())) return;
  const count = interceptsFor(weekLog, domainOf(target));
  const wait = rampDelayMs(count);
  if (wait === 0) return;
  queueArmed = false;
  const btn = $('queueBtn');
  btn.disabled = true;
  $('actions').classList.add('held');
  $('ramp').hidden = false;
  const deadline = Date.now() + wait;
  const bar = $('rampBar').animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: wait, fill: 'forwards' });
  announce(`You have been here ${count + 1} times today. Shelve unlocks in ${Math.ceil(wait / 1000)} seconds.`);
  const finish = () => {
    if (queueArmed) return;
    clearInterval(tick);
    document.removeEventListener('visibilitychange', onVisible);
    bar.cancel();
    $('ramp').hidden = true;
    $('actions').classList.remove('held');
    btn.disabled = false;
    queueArmed = true;
    if (document.activeElement === document.body || document.activeElement === btn) btn.focus();
    announce('Shelve button ready');
  };
  const onVisible = () => {
    if (Date.now() >= deadline) finish();
  };
  const tick = setInterval(onVisible, 250);
  document.addEventListener('visibilitychange', onVisible);
}

async function showLastReason() {
  const { reasonsByDomain = {} } = await chrome.storage.local.get('reasonsByDomain');
  const text = reasonsByDomain[domainOf(target)];
  if (!text) return;
  $('lastReasonText').textContent = `"${text}"`;
  $('lastReason').hidden = false;
}

async function rememberReason(text) {
  const domain = domainOf(target);
  if (!domain) return;
  const { reasonsByDomain = {} } = await chrome.storage.local.get('reasonsByDomain');
  delete reasonsByDomain[domain];
  reasonsByDomain[domain] = text;
  const keys = Object.keys(reasonsByDomain);
  if (keys.length > 50) delete reasonsByDomain[keys[0]];
  await chrome.storage.local.set({ reasonsByDomain });
}

let firstIntercept = false;

async function showFirstRunNoteOnce() {
  const { seenIntercept } = await chrome.storage.local.get('seenIntercept');
  if (seenIntercept || !hasTarget) return;
  firstIntercept = true;
  $('firstRunNote').hidden = false;
  await chrome.storage.local.set({ seenIntercept: true });
}

function paintFeel() {
  const row = $('feel');
  for (const f of FEELINGS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = f;
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      feeling = feeling === f ? '' : f;
      for (const o of row.querySelectorAll('button')) o.setAttribute('aria-pressed', String(o.textContent === feeling));
    });
    row.append(b);
  }
}

async function showReoffer() {
  const { queue = [] } = await chrome.storage.local.get('queue');
  const due = reofferDue(queue);
  if (!due) return;
  $('reoffer').textContent = `Still want ${titleFor(due.url, due.title)}? It has been 10 minutes. It is on your shelf.`;
  $('reoffer').hidden = false;
  due.remindAt = null;
  await chrome.storage.local.set({ queue });
}

async function logIntent() {
  if (feeling) {
    logEvent('feeling', '', feeling);
    feeling = '';
  }
  const text = $('intent').value.trim();
  if (!text) return;
  const { intents = [] } = await chrome.storage.local.get('intents');
  intents.push({ text, url: target, ts: Date.now() });
  await chrome.storage.local.set({ intents: intents.slice(-500) });
  if (hasTarget) await rememberReason(text);
  $('intent').value = '';
}

async function enqueue(url, title = url, extra = {}, domain = domainOf(url)) {
  const { queue = [], snapshots = [], oneThing = null } = await chrome.storage.local.get({
    queue: [],
    snapshots: [],
    oneThing: null
  });
  const next = queueAfterAdd(queue, { url, title: titleFor(url, title), ts: Date.now(), ...extra });
  if (next === queue) return;
  await chrome.storage.local.set({ queue: next });
  syncVaultNow({ queue: next, snapshots, oneThing }).catch(() => {});
  if (next.length > queue.length) logEvent('queue', domain);
}

async function closeSelf() {
  chrome.tabs.remove(me.id);
}

function passThrough(action = null) {
  const next = action || (hasTarget
    ? { type: 'navigate', url: target }
    : fromNewTab
      ? { type: 'navigate', url: 'chrome://newtab/' }
      : { type: 'close' });
  if (next.type === 'navigate') {
    // A page cannot navigate itself to chrome://; the tabs API can.
    if (next.url.startsWith('chrome:')) chrome.tabs.update(me.id, { url: next.url });
    else location.replace(next.url);
  } else {
    closeSelf();
  }
}

function waitOrSkip(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    skipAnim = () => {
      clearTimeout(t);
      resolve();
    };
  });
}

/** Compositor-only transform + opacity flight (zero layout-property animation). */
async function fileAway(line, sub) {
  const x = $('targetX');
  const chip = $('targetRow');
  const k = firstIntercept ? 1.3 : 1;
  $('choose').hidden = true;
  $('lastReason').hidden = true;
  const showSaved = () => {
    $('saved').textContent = `${line} `;
    const muted = document.createElement('span');
    muted.className = 'muted';
    muted.textContent = sub;
    $('saved').append(muted);
    $('saved').hidden = false;
  };
  if (reducedMotion) {
    chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: 'forwards' });
    showSaved();
    return waitOrSkip(650);
  }
  const r = chip.getBoundingClientRect();
  const dx = innerWidth - 48 - (r.left + r.width / 2);
  const dy = -12 - (r.top + r.height / 2);
  const travel = { duration: 380 * k, fill: 'forwards' };
  x.animate(
    [{ transform: 'translate3d(0, 0, 0)' }, { transform: `translate3d(${dx}px, 0, 0)` }],
    { ...travel, easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)' }
  );
  chip.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 },
      { transform: `translate3d(0, ${dy * 0.7}px, 0) scale(0.65)`, opacity: 0.95, offset: 0.65 },
      { transform: `translate3d(0, ${dy}px, 0) scale(0.35)`, opacity: 0 }
    ],
    { ...travel, easing: 'cubic-bezier(0.1, 0.5, 0.5, 1)' }
  );
  await waitOrSkip(360 * k);
  showSaved();
  return waitOrSkip(220 * k);
}

function confirmThen(btn, label, fn) {
  btn.textContent = label;
  btn.classList.add('done');
  setTimeout(fn, 500);
}

async function queueIt() {
  if (acting || !hasTarget) return;
  stopBreath();
  await rampPending;
  if (acting || !queueArmed) return;
  acting = true;
  const note = cleanThing($('intent').value);
  await logIntent();
  await enqueue(target, targetTitleParam || target, note ? { note } : {});
  logEvent('outcome', '', 'queued');
  announce('Saved to your shelf');
  await fileAway('Saved to your shelf', '- taking you back to your work');
  closeSelf();
}

async function laterIt() {
  if (acting || !hasTarget) return;
  stopBreath();
  await rampPending;
  if (acting || !queueArmed) return;
  acting = true;
  const note = cleanThing($('intent').value);
  await logIntent();
  await enqueue(target, targetTitleParam || target, { remindAt: Date.now() + REOFFER_MS, ...(note ? { note } : {}) });
  logEvent('outcome', '', 'queued');
  announce('Saved. I will ask again in 10 minutes');
  await fileAway('Saved', '- I will ask again in 10 minutes');
  closeSelf();
}

async function shelveTyped() {
  const text = $('intent').value.trim();
  const typed = typedTarget(text);
  if (acting || !text) return;
  if (!typed) {
    const hint = 'Type a web address, like github.com, to shelve it.';
    burstNote(hint);
    announce(hint);
    return;
  }
  burstNote('');
  acting = true;
  stopBreath();
  await enqueue(typed.url, typed.title, {}, '');
  logEvent('outcome', '', 'queued');
  announce('Saved to your shelf');
  $('targetTitle').textContent = titleFor(typed.url, typed.title);
  $('targetUrl').textContent = shortUrl(typed.url);
  $('targetX').hidden = false;
  await fileAway('Saved to your shelf', '- taking you back to your work');
  closeSelf();
}

async function goBack() {
  if (acting) return;
  stopBreath();
  acting = true;
  const note = cleanThing($('intent').value);
  await logIntent();
  logEvent('outcome', '', 'back');
  if (hasTarget) {
    await enqueue(target, targetTitleParam || target, { bucket: 'someday', ...(note ? { note } : {}) });
    announce('Kept in Someday, just in case');
    await fileAway('Saved, just in case', '- kept in Someday, not on your list for today');
    closeSelf();
  } else {
    closeSelf();
  }
}

function hideTabs() {
  $('tablist').hidden = true;
  $('closeBtn').hidden = false;
  listShown = false;
  $('actions').classList.remove('receded');
  $('closeBtn').focus();
}

async function showTabs() {
  if (acting || listShown) return;
  stopBreath();
  listShown = true;
  await logIntent();
  const tabs = await countableTabs();
  const candidates = sortForClosing(tabs.filter((t) => t.id !== me.id));
  const list = $('tabs');
  list.replaceChildren();
  for (const [i, t] of candidates.entries()) {
    const li = document.createElement('li');
    li.style.setProperty('--i', Math.min(i, 5));
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('aria-label', `Close ${t.title || t.url}`);
    if (i < 9) {
      const key = document.createElement('kbd');
      key.textContent = String(i + 1);
      btn.appendChild(key);
    }
    btn.appendChild(createFaviconNode(t.url, 16, 'tab-fav'));
    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = t.title || t.url;
    title.title = t.url;
    btn.appendChild(title);
    const host = document.createElement('span');
    host.className = 'host num';
    host.textContent = domainOf(t.url);
    btn.appendChild(host);
    btn.addEventListener('click', async () => {
      if (acting) return;
      stopBreath();
      acting = true;
      btn.disabled = true;
      try {
        const saved = /^https?:\/\//i.test(t.url);
        if (saved) await enqueue(t.url, t.title || t.url);
        await chrome.tabs.remove(t.id);
        announce(saved ? 'Closed. Its address is on your shelf' : 'Closed');
        if (hasTarget) {
          logEvent('outcome', '', 'swapped');
          confirmThen(btn, 'Closed', passThrough);
        } else {
          confirmThen(btn, 'Closed', async () => {
            const { cap, enabled: isEnabled, burst: latestBurst = null } = await chrome.storage.local.get({ cap: 7, enabled: true, burst: null });
            const liveCap = effectiveLiveCap({ baseCap: cap, session, burst: latestBurst });
            const allLeft = await countableTabs();
            const nextState = evaluateInterceptState({
              enabled: isEnabled,
              allCountedTabs: allLeft,
              selfTabId: me.id,
              target,
              fromNewTab,
              liveCap
            });
            if (!nextState.shouldIntercept) {
              logEvent('outcome', '', 'swapped');
              passThrough(nextState.passThroughAction);
              return;
            }
            acting = false;
            listShown = false;
            renderMeta(nextState.openCount);
            const remaining = fromNewTab ? nextState.openCount - liveCap + 1 : nextState.openCount - liveCap;
            announce(`${remaining} more to close or shelve`);
            showTabs();
          });
        }
      } catch {
        acting = false;
        li.remove();
        announce('That tab was already closed. Pick another.');
      }
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
  $('tablist').hidden = false;
  $('closeBtn').hidden = true;
  $('actions').classList.add('receded');
  announce(`${candidates.length} open tabs listed. Pick one to close.`);
  list.querySelector('button')?.focus();
}

async function countableTabs() {
  const rules = await chrome.storage.local.get(RULE_DEFAULTS);
  const tabs = await chrome.tabs.query(windowQueryFor(rules));
  return countedTabs(tabs, rules);
}

function sortForClosing(tabs) {
  return tabs.sort((a, b) => (a.lastAccessed || 0) - (b.lastAccessed || 0));
}

function trapTab(root, e) {
  if (e.key !== 'Tab') return;
  const nodes = [...root.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
  )].filter((el) => el.offsetParent !== null && !el.closest('[hidden]'));
  const next = wrapFocus(nodes, document.activeElement, e.shiftKey);
  if (next && next !== document.activeElement) {
    e.preventDefault();
    next.focus();
  }
}

$('queueBtn').addEventListener('click', queueIt);
$('backBtn').addEventListener('click', goBack);
$('laterBtn').addEventListener('click', laterIt);
$('closeBtn').addEventListener('click', showTabs);
async function readyBurst(reason) {
  const { cap, session: latestSession, burst, capCeiling: ceiling } = await chrome.storage.local.get({ cap: 7, session: null, burst: null, capCeiling: null });
  const open = (await countableTabs()).filter((t) => t.id !== me.id).length;
  return prepareBurst({ reason, burst, session: latestSession, baseCap: cap, open, ceiling });
}

function burstNote(text) {
  $('burstNote').textContent = text;
  $('burstNote').hidden = !text;
}

function stopBreath() {
  if (!cancelBreath) return false;
  cancelBreath();
  cancelBreath = null;
  $('burstBtn').textContent = 'More tabs for 30 min';
  burstNote('');
  announce('Extra tabs cancelled');
  return true;
}

async function openBurst(reason) {
  cancelBreath = null;
  if (acting) return;
  const ready = await readyBurst(reason);
  if (acting) return;
  if (!ready.ok) {
    $('burstBtn').textContent = 'More tabs for 30 min';
    burstNote(ready.error);
    announce(ready.error);
    return;
  }
  acting = true;
  await chrome.storage.local.set({ burst: ready.burst });
  announce(`Extra tabs for 30 minutes: cap ${ready.burst.cap}`);
  passThrough();
}

$('burstBtn').addEventListener('click', async () => {
  if (acting || stopBreath()) return;
  const reason = $('intent').value.trim();
  const ready = await readyBurst(reason);
  if (acting || cancelBreath) return;
  if (!ready.ok) {
    burstAsked = reason.length < MIN_BURST_REASON;
    burstNote(ready.error);
    announce(ready.error);
    $('intent').focus();
    return;
  }
  $('burstBtn').textContent = 'Cancel';
  announce(`Breathe. The extra tabs open in ${BURST_BREATH_SECONDS} seconds. Escape cancels.`);
  cancelBreath = breathe(
    BURST_BREATH_SECONDS,
    (left) => burstNote(`Breathe. The extra tabs open in ${left}s. Esc cancels.`),
    () => openBurst(reason)
  );
});

function toggleMore() {
  if ($('moreBtn').hidden) return;
  const open = $('more').hidden;
  $('more').hidden = !open;
  $('moreBtn').setAttribute('aria-expanded', String(open));
  if (open) $('more').querySelector('button')?.focus();
}
$('moreBtn').addEventListener('click', toggleMore);

document.addEventListener('keydown', (e) => {
  trapTab(document.querySelector('main'), e);
});

document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Escape' && stopBreath()) return;
  if (skipAnim) {
    skipAnim();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = e.target === $('intent');
  if (e.key === 'Escape') {
    if (typing) {
      burstAsked = false;
      $('intent').blur();
    } else if (listShown) {
      hideTabs();
    } else {
      goBack();
    }
    return;
  }
  if (typing) {
    if (e.key === 'Enter' && !cancelBreath) {
      if (burstAsked) {
        burstAsked = false;
        $('burstBtn').click();
      } else if (hasTarget) queueIt();
      else if (fromNewTab) shelveTyped();
    }
    return;
  }
  if (e.key === '/') {
    e.preventDefault();
    $('intent').focus();
    return;
  }
  if (e.key === 'Enter') {
    if (hasTarget && e.target.tagName !== 'BUTTON') queueIt();
    return;
  }
  if (listShown && e.key >= '1' && e.key <= '9') {
    const n = e.key.charCodeAt(0) - 49;
    const btn = $('tabs').querySelectorAll('button')[n];
    btn?.click();
  }
  const k = e.key.toLowerCase();
  if (k === 'q' && hasTarget) queueIt();
  if (k === 'l' && hasTarget) laterIt();
  if (k === 'c') showTabs();
  if (k === 'm') toggleMore();
});

paintFeel();
init();
