import { nextWake } from '../lib/snooze.js';
import { effectiveCap, sessionState } from '../lib/session.js';
import { burstState, effectiveLiveCap, isNewBurst } from '../lib/burst.js';
import { RULE_DEFAULTS, countedTabs, windowQueryFor, isExemptUrl, inWorkHours } from '../lib/rules.js';
import { queueAfterAdd, titleFor, queueCurrentPlan } from '../lib/queue.js';
import { loosened, easeCap } from '../lib/habit.js';
import { dayOf, oneThingDue, nextShutdownAt, shutdownDue } from '../lib/ritual.js';
import { lostIntercepts, rollup, shouldPing } from '../lib/usage.js';
import { isPro, getEntitlement, clearEntitlementCache } from '../lib/entitlement.js';
import { validateWebhookUrl, buildPactPayload } from '../lib/pact.js';
import { mergeWithManaged, sanitizeManagedPolicy } from '../lib/managed.js';
import { consumeRestoringUrl } from '../lib/intercept.js';
import { validateSlackToken, buildSlackFocusPayloads, buildSlackClearPayload } from '../lib/integrations.js';
import { deriveMemberHash, buildTeamReportPayload, shouldSendTeamReport } from '../lib/team-report.js';
import { API_ORIGIN, UNINSTALL_URL } from '../shared/config.js';

const DEFAULTS = { cap: 7, enabled: true, reason: '', onboarded: true };
const INTERCEPT = chrome.runtime.getURL('intercept/intercept.html');
const ONE_THING = chrome.runtime.getURL('ritual/onething.html');
const SHUTDOWN = chrome.runtime.getURL('ritual/shutdown.html');
const PING_URL = API_ORIGIN;
const WEEK_MS = 7 * 86400000;
const LOG_MAX = 400;
const DEPANDORA_SCRIPTS = [
  {
    id: 'youtube',
    matches: ['*://www.youtube.com/*'],
    css: ['content/youtube.css'],
    js: ['content/youtube.js'],
    runAt: 'document_start'
  },
  {
    id: 'depandora-x',
    matches: ['*://x.com/*'],
    css: ['content/depandora.css'],
    js: ['content/depandora.js'],
    runAt: 'document_start'
  },
  {
    id: 'depandora-reddit',
    matches: ['*://www.reddit.com/*'],
    css: ['content/depandora.css'],
    js: ['content/depandora.js'],
    runAt: 'document_start'
  },
  {
    id: 'depandora-linkedin',
    matches: ['*://www.linkedin.com/*'],
    css: ['content/depandora.css'],
    js: ['content/depandora.js'],
    runAt: 'document_start'
  }
];

async function cfg() {
  return chrome.storage.local.get(DEFAULTS);
}

async function readManagedPolicy() {
  try {
    if (!chrome.storage?.managed) return {};
    return (await chrome.storage.managed.get(null)) || {};
  } catch {
    return {};
  }
}

async function applyManagedPolicy() {
  const managed = await readManagedPolicy();
  if (!Object.keys(managed).length) return;
  const local = await chrome.storage.local.get({ ...DEFAULTS, ...RULE_DEFAULTS, licenseToken: '' });
  const merged = mergeWithManaged(local, managed);
  await chrome.storage.local.set(merged);
}

async function syncSlackFocus(session) {
  if (!(await isPro())) return;
  const { slack = null } = await chrome.storage.local.get('slack');
  if (!slack?.enabled || !slack?.token) return;
  const check = validateSlackToken(slack.token);
  if (!check.valid) return;
  const st = sessionState(session);
  const headers = {
    Authorization: `Bearer ${check.token}`,
    'Content-Type': 'application/json; charset=utf-8'
  };
  try {
    if (st.active) {
      const { profileBody, dndMinutes } = buildSlackFocusPayloads({ endsAt: session.endsAt });
      await fetch('https://slack.com/api/users.profile.set', { method: 'POST', headers, body: JSON.stringify(profileBody) });
      await fetch(`https://slack.com/api/dnd.setSnooze?num_minutes=${dndMinutes}`, { method: 'POST', headers: { Authorization: headers.Authorization } });
      chrome.alarms.create('slack-clear', { when: session.endsAt });
    } else {
      await fetch('https://slack.com/api/users.profile.set', { method: 'POST', headers, body: JSON.stringify(buildSlackClearPayload()) });
      await chrome.alarms.clear('slack-clear');
    }
  } catch {}
}
async function activeCap() {
  const [{ cap }, { session = null, burst = null }] = await Promise.all([
    cfg(),
    chrome.storage.local.get(['session', 'burst'])
  ]);
  return effectiveLiveCap({ baseCap: cap, session, burst });
}

async function scheduleBurstEnd() {
  const { burst = null } = await chrome.storage.local.get('burst');
  const st = burstState(burst);
  if (st.active) {
    chrome.alarms.create('burst-end', { when: burst.endsAt });
  } else {
    await chrome.alarms.clear('burst-end');
  }
}

async function notifyPact(change) {
  const { pact = null, ...rules } = await chrome.storage.local.get({ pact: null, ...RULE_DEFAULTS });
  if (!pact?.enabled || !pact?.url) return;
  if (!inWorkHours(rules.schedule)) return;
  const check = validateWebhookUrl(pact.url);
  if (!check.valid) return;
  const payload = buildPactPayload({ provider: check.provider, change });
  try {
    await fetch(check.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch {}
}

const todayStr = () => new Date().toLocaleDateString('sv');

async function ensureStreak() {
  const { streak } = await chrome.storage.local.get('streak');
  if (!streak) await chrome.storage.local.set({ streak: { startDay: todayStr(), longest: 0 } });
}

// Registered at runtime, not in the manifest: static content_scripts entries
// make Chrome warn about sites at install, even for free users.
// Enforces cryptographic Pro entitlement so spoofing storage.pro cannot unlock De-Pandora.
async function syncYoutube() {
  const pro = await isPro();
  const { pro: storedPro } = await chrome.storage.local.get('pro');
  if (storedPro !== pro) {
    await chrome.storage.local.set({ pro });
  }
  const existing = await chrome.scripting.getRegisteredContentScripts({
    ids: DEPANDORA_SCRIPTS.map((s) => s.id)
  });
  const registeredIds = new Set(existing.map((s) => s.id));

  for (const script of DEPANDORA_SCRIPTS) {
    const granted = await chrome.permissions.contains({ origins: script.matches });
    const isReg = registeredIds.has(script.id);
    if (pro && granted && !isReg) {
      await chrome.scripting.registerContentScripts([script]);
    }
    if ((!pro || !granted) && isReg) {
      await chrome.scripting.unregisterContentScripts({ ids: [script.id] });
    }
  }
}

chrome.permissions.onAdded.addListener(syncYoutube);
chrome.permissions.onRemoved.addListener(syncYoutube);

async function applyEase() {
  const { ease = null, cap } = await chrome.storage.local.get(['ease', 'cap']);
  if (!ease) return;
  const next = easeCap(ease);
  if (next !== cap) await chrome.storage.local.set({ cap: next });
  if (next <= ease.to) await chrome.storage.local.remove('ease');
}

async function rescheduleSnooze() {
  const { queue = [] } = await chrome.storage.local.get('queue');
  const when = nextWake(queue);
  if (when == null) {
    await chrome.alarms.clear('snooze');
    return;
  }
  chrome.alarms.create('snooze', { when });
}

async function tabCount(rules) {
  const tabs = await chrome.tabs.query(windowQueryFor(rules));
  return countedTabs(tabs, rules).length;
}

/** Append a weekly-receipt event; prune to last 7 days / LOG_MAX. */
let logChain = Promise.resolve();
function logEvent(type, domain = '', value = '') {
  // ponytail: serialize read-modify-write so back-to-back calls (e.g.
  // intercept immediately followed by queue) don't clobber each other.
  logChain = logChain.then(async () => {
    const { weekLog = [], days = {} } = await chrome.storage.local.get(['weekLog', 'days']);
    const cutoff = Date.now() - WEEK_MS;
    const event = { type, ts: Date.now(), domain: domain || undefined, value: value || undefined };
    const lost = type === 'loosen' ? lostIntercepts([...weekLog, event]) - lostIntercepts(weekLog) : 0;
    weekLog.push(event);
    const kept = weekLog.filter((e) => e.ts >= cutoff).slice(-LOG_MAX);
    await chrome.storage.local.set({ weekLog: kept, days: rollup(days, event, lost) });
  });
  return logChain;
}

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  chrome.runtime.setUninstallURL(UNINSTALL_URL);
  chrome.action.setBadgeText({ text: '' });
  if (reason === 'install') {
    await chrome.storage.local.set({
      installId: crypto.randomUUID(),
      installedAt: Date.now(),
      queue: [],
      intents: [],
      weekLog: [],
      onboarded: false
    });
    chrome.tabs.create({ url: chrome.runtime.getURL('welcome/welcome.html') });
  }
  chrome.alarms.create('ping', { periodInMinutes: 360 });
  if (reason === 'update') retireUnconsented();
  ensureStreak();
  applyManagedPolicy();
  syncYoutube();
  scheduleShutdown();
  scheduleBurstEnd();
  applyEase();
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'queue-current') return;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id) return;
  const tabs = await chrome.tabs.query({ windowType: 'normal' });
  const plan = queueCurrentPlan({
    tabCount: tabs.length,
    url: tab.url || tab.pendingUrl || '',
    interceptBase: INTERCEPT
  });
  if (plan.action === 'noop') return;
  const url = tab.url || tab.pendingUrl;
  const { queue = [] } = await chrome.storage.local.get('queue');
  const next = queueAfterAdd(queue, { url, title: titleFor(url, tab.title), ts: Date.now() });
  await chrome.storage.local.set({ queue: next });
  if (next !== queue) {
    let domain = '';
    try {
      domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {}
    logEvent('queue', domain);
  }
  if (plan.action === 'enqueue-close') {
    try { await chrome.tabs.remove(tab.id); } catch {}
  }
});

chrome.runtime.onStartup.addListener(() => {
  ensureStreak();
  applyManagedPolicy();
  syncYoutube();
  scheduleShutdown();
  scheduleBurstEnd();
  shutdownTick();
  applyEase();
  chrome.action.setBadgeText({ text: '' });
});

async function interceptUrl(target, title = '') {
  const [cap, rules, { session = null }] = await Promise.all([
    activeCap(),
    chrome.storage.local.get(RULE_DEFAULTS),
    chrome.storage.local.get('session')
  ]);
  // An explicit focus session enforces even outside work hours.
  if (!sessionState(session).active && !inWorkHours(rules.schedule)) return null;
  if (target.startsWith(chrome.runtime.getURL('')) || isExemptUrl(target, rules.exemptDomains)) return null;
  const count = await tabCount(rules);
  const { restoringUrl, restoringUrls = [] } = await chrome.storage.local.get(['restoringUrl', 'restoringUrls']);
  if (restoringUrls.length) {
    const consumed = consumeRestoringUrl(restoringUrls, target);
    if (consumed.remaining.length !== restoringUrls.length) {
      await chrome.storage.local.set({ restoringUrls: consumed.remaining });
    }
    if (consumed.matched) return null;
  }
  if (restoringUrl) {
    await chrome.storage.local.remove('restoringUrl');
    if (target === restoringUrl) return null;
  }
  if (count <= cap) return null;
  const q = new URLSearchParams({ target });
  if (title && title !== target) q.set('title', title);
  return `${INTERCEPT}?${q.toString()}`;
}

let ritualChain = Promise.resolve();
function claim(key, due) {
  // ponytail: serialize check-and-mark so a restored window opening many tabs asks once.
  const run = ritualChain.then(async () => {
    const s = await chrome.storage.local.get({ rituals: {}, ritual: {}, ...RULE_DEFAULTS });
    if (!due({ rituals: s.rituals, ritual: s.ritual, schedule: s.schedule })) return false;
    await chrome.storage.local.set({ ritual: { ...s.ritual, [key]: dayOf() } });
    return true;
  });
  ritualChain = run.catch(() => {});
  return run;
}

async function scheduleShutdown() {
  const { rituals = {}, schedule = RULE_DEFAULTS.schedule } = await chrome.storage.local.get(['rituals', 'schedule']);
  const when = rituals.shutdown ? nextShutdownAt(schedule) : null;
  if (when == null) await chrome.alarms.clear('shutdown');
  else chrome.alarms.create('shutdown', { when });
}

async function shutdownTick() {
  const { onboarded } = await cfg();
  if (onboarded === false) return;
  const focused = (await chrome.windows.getAll()).some((w) => w.focused && w.type === 'normal');
  if (!focused) return;
  if (await claim('shutdownShown', shutdownDue)) chrome.tabs.create({ url: SHUTDOWN });
}

let createChain = Promise.resolve();

chrome.tabs.onCreated.addListener((tab) => {
  createChain = createChain.then(async () => {
    const { enabled, onboarded } = await cfg();
    if (!enabled || onboarded === false) return;
    const target = tab.pendingUrl || tab.url || '';
    if (target.startsWith(chrome.runtime.getURL(''))) return;
    try {
      if (await claim('oneThingAsked', oneThingDue)) {
        await chrome.tabs.update(tab.id, { url: `${ONE_THING}?target=${encodeURIComponent(target)}` });
        return;
      }
      const url = await interceptUrl(target, tab.title || '');
      if (url) await chrome.tabs.update(tab.id, { url });
    } catch {}
  }).catch(() => {});
});

const post = (path, body) => fetch(PING_URL + path, { method: 'POST', mode: 'no-cors', body: JSON.stringify(body) });

async function flushForget() {
  const { forget = [] } = await chrome.storage.local.get('forget');
  if (!forget.length) return;
  try {
    for (const id of forget) await post('/forget', { id });
    await chrome.storage.local.remove('forget');
  } catch {}
}

async function retireId() {
  const { installId, lastPing, forget = [] } = await chrome.storage.local.get(['installId', 'lastPing', 'forget']);
  if (!installId || !lastPing) return;
  await chrome.storage.local.set({ forget: [...forget, installId].slice(-20), installId: crypto.randomUUID(), lastPing: null });
  await flushForget();
}

async function setTelemetry(on) {
  await chrome.storage.local.set({ telemetry: on ? 'yes' : 'no', telemetryAt: Date.now() });
  if (!on) await retireId();
}

async function retireUnconsented() {
  const { telemetry } = await chrome.storage.local.get('telemetry');
  if (telemetry !== 'yes') await retireId();
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === 'logEvent') logEvent(msg.eventType, msg.domain, msg.value);
  if (msg.type === 'telemetry') setTelemetry(msg.on === true);
  if (msg.type === 'pactLoosen') notifyPact(msg.change || 'loosened focus limit');
  if (msg.type === 'afterRitual') {
    const web = /^https?:\/\//i.test(msg.target || '');
    const fallback = web ? msg.target : 'chrome://newtab/';
    (web ? interceptUrl(msg.target) : Promise.resolve(null))
      .then((url) => reply({ url: url || fallback }))
      .catch(() => reply({ url: fallback }));
    return true;
  }
});

chrome.windows.onFocusChanged.addListener((id) => {
  if (id !== chrome.windows.WINDOW_ID_NONE) shutdownTick();
});

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'managed') {
    applyManagedPolicy();
    return;
  }
  if (area !== 'local') return;
  if (changes.licenseToken || changes.pro) {
    clearEntitlementCache();
    syncYoutube();
  }
  if (changes.session) syncSlackFocus(changes.session.newValue);
  if (changes.queue) rescheduleSnooze();
  if (changes.burst) {
    scheduleBurstEnd();
    if (isNewBurst(changes.burst.oldValue, changes.burst.newValue)) logEvent('loosen');
  }
  if (changes.rituals || changes.schedule) scheduleShutdown();
  const capRaised = changes.cap && changes.cap.oldValue != null && changes.cap.newValue > changes.cap.oldValue;
  const disabled = changes.enabled && changes.enabled.oldValue === true && changes.enabled.newValue === false;
  if (capRaised || disabled) {
    const managed = sanitizeManagedPolicy(await readManagedPolicy());
    if (managed.enforceCap && managed.defaultCap != null) {
      const fix = {};
      if (changes.cap && changes.cap.newValue > managed.defaultCap) fix.cap = managed.defaultCap;
      if (disabled) fix.enabled = true;
      if (Object.keys(fix).length) {
        await chrome.storage.local.set(fix);
        return;
      }
    }
    const { streak = null } = await chrome.storage.local.get('streak');
    await chrome.storage.local.set({ streak: loosened(streak) });
  }
});

async function sendTeamReportIfConfigured(day) {
  if (!PING_URL) return;
  const ent = await getEntitlement();
  if (!ent.valid || ent.plan !== 'team') return;
  const { teamId = '', installId = '', weekLog = [], lastTeamReportDay = '', licenseToken = '' } = await chrome.storage.local.get({
    teamId: '',
    installId: '',
    weekLog: [],
    lastTeamReportDay: '',
    licenseToken: ''
  });
  if (!licenseToken || !shouldSendTeamReport({ teamId, lastTeamReportDay, today: day })) return;
  const id = installId || crypto.randomUUID();
  if (!installId) await chrome.storage.local.set({ installId: id });
  const memberHash = await deriveMemberHash(id, teamId);
  const payload = buildTeamReportPayload({ teamId, memberHash, weekLog });
  if (!payload) return;
  try {
    const res = await fetch(`${PING_URL}/teams/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${licenseToken}`
      },
      body: JSON.stringify(payload)
    });
    if (res.ok) await chrome.storage.local.set({ lastTeamReportDay: day });
  } catch {}
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'snooze') {
    await rescheduleSnooze();
    return;
  }
  if (alarm.name === 'burst-end') {
    await scheduleBurstEnd();
    return;
  }
  if (alarm.name === 'slack-clear') {
    await syncSlackFocus(null);
    return;
  }
  if (alarm.name === 'shutdown' || alarm.name === 'shutdown-later') {
    await shutdownTick();
    await scheduleShutdown();
    return;
  }
  if (alarm.name === 'ping') {
    applyEase();
    await syncYoutube();
  }
  if (alarm.name !== 'ping' || !PING_URL) return;
  await flushForget();
  const state = await chrome.storage.local.get(['telemetry', 'installId', 'lastPing']);
  const day = new Date().toISOString().slice(0, 10);
  await sendTeamReportIfConfigured(day);
  if (!shouldPing(state, day)) return;
  try {
    await post('/', { id: state.installId, day });
    await chrome.storage.local.set({ lastPing: day });
  } catch {}
});
