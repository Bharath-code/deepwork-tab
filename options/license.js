import { verifyLicense, extractLicenseKey, getEntitlement, clearEntitlementCache } from '../lib/entitlement.js';
import { sessionState, formatRemaining } from '../lib/session.js';

const $ = (id) => document.getElementById(id);

const SITES = [
  { id: 'youtubeBtn', origin: '*://www.youtube.com/*', label: 'YouTube' },
  { id: 'xBtn', origin: '*://x.com/*', label: 'X' },
  { id: 'redditBtn', origin: '*://www.reddit.com/*', label: 'Reddit' },
  { id: 'linkedinBtn', origin: '*://www.linkedin.com/*', label: 'LinkedIn' }
];

async function siteGranted(origin) {
  return chrome.permissions.contains({ origins: [origin] });
}

async function toggleSite(origin, label) {
  const granted = await siteGranted(origin);
  try {
    if (granted) {
      await chrome.permissions.remove({ origins: [origin] });
      $('licenseMsg').textContent = `${label} feed filter turned off.`;
    } else {
      const ok = await chrome.permissions.request({ origins: [origin] });
      $('licenseMsg').textContent = ok
        ? `${label} feed filter is on.`
        : `No change for ${label}. You can grant access later.`;
    }
  } catch {
    $('licenseMsg').textContent = `Could not update ${label} permission.`;
  }
}

async function paintDePandora(pro) {
  const row = $('depandoraRow');
  if (row) row.hidden = !pro;
  $('youtubePerm').hidden = !pro;
  if (!pro) {
    $('youtubePerm').textContent = '';
    return;
  }
  const active = [];
  for (const site of SITES) {
    const btn = $(site.id);
    if (!btn) continue;
    const granted = await siteGranted(site.origin);
    if (granted) active.push(site.label);
    btn.textContent = granted ? `${site.label}: On` : `Allow on ${site.label}`;
    btn.classList.toggle('primary', granted);
  }
  $('youtubePerm').textContent = active.length
    ? `Feed filters active on: ${active.join(', ')}. Click a site to toggle.`
    : 'Optional Pro feed filters: hide home feeds and recommendations while keeping direct links readable.';
}

async function paint() {
  const ent = await getEntitlement();
  const pro = ent.valid;
  if (pro) {
    const planLabel = ent.plan === 'lifetime' ? 'Lifetime' : ent.plan === 'team' ? 'Team' : 'Annual';
    $('licenseState').textContent = `Activated (${planLabel}) - ${ent.email}`;
  } else if (ent.expired) {
    $('licenseState').textContent = `Expired (${ent.email}). Renew to re-enable Pro features.`;
  } else {
    $('licenseState').textContent = 'Not activated.';
  }
  $('licenseKey').hidden = pro;
  $('licenseBtn').hidden = pro;
  const slackCard = $('slackCard');
  if (slackCard) slackCard.hidden = !pro;
  paintSession(pro);
  paintDePandora(pro);
}

async function paintSession(proKnown) {
  const pro = proKnown ?? (await getEntitlement()).valid;
  const { session = null } = await chrome.storage.local.get('session');
  $('sessionBox').hidden = !pro;
  if (!pro) return;
  const { active, remainingMs } = sessionState(session);
  $('sessionState').textContent = active
    ? `Running - cap ${session.cap}, ${formatRemaining(remainingMs)} left. It cannot be ended early.`
    : 'No session running.';
  $('sessionBtn').disabled = active;
}

$('licenseBtn').addEventListener('click', async () => {
  $('licenseBtn').disabled = true;
  try {
    const token = extractLicenseKey($('licenseKey').value);
    const ent = await verifyLicense(token);
    if (!ent.valid) {
      $('licenseMsg').textContent = ent.expired
        ? 'That license key has expired. Paste a renewed key to continue.'
        : "That key didn't verify. Check for a missing character.";
      return;
    }
    try {
      await chrome.storage.local.set({ licenseToken: token, pro: true, proEmail: ent.email });
      clearEntitlementCache();
    } catch {
      $('licenseMsg').textContent = "Couldn't save the license. Try again.";
      return;
    }
    $('licenseKey').value = '';
    $('licenseMsg').textContent = 'Activated. Pro features are on.';
    paint();
  } finally {
    $('licenseBtn').disabled = false;
  }
});

for (const site of SITES) {
  $(site.id)?.addEventListener('click', async () => {
    await toggleSite(site.origin, site.label);
    paint();
  });
}

$('sessionBtn').addEventListener('click', async () => {
  if (!(await getEntitlement()).valid) {
    $('licenseMsg').textContent = 'Activate a valid Pro key to start an ultra focus session.';
    return;
  }
  const cap = Math.max(1, Math.min(20, parseInt($('sessionCap').value, 10) || 3));
  const mins = Math.max(5, Math.min(240, parseInt($('sessionMins').value, 10) || 50));
  await chrome.storage.local.set({
    session: { cap, endsAt: Date.now() + mins * 60000 },
    sessionPrefs: { cap, mins }
  });
  paintSession(true);
});

paint();
setInterval(() => paintSession(), 30000);
