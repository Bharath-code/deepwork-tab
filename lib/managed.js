import { parseDomains, MAX_DOMAINS } from './rules.js';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Validate and sanitize raw Chrome Enterprise chrome.storage.managed policy.
 * Never throws; invalid fields are dropped safely.
 */
export function sanitizeManagedPolicy(raw) {
  if (!raw || typeof raw !== 'object') return {};
  const out = {};

  if (Number.isInteger(raw.defaultCap) && raw.defaultCap >= 1 && raw.defaultCap <= 50) {
    out.defaultCap = raw.defaultCap;
  }
  if (typeof raw.enforceCap === 'boolean') {
    out.enforceCap = raw.enforceCap;
  }
  if (Array.isArray(raw.exemptDomains)) {
    const domains = parseDomains(raw.exemptDomains.join('\n'));
    if (domains.length) out.exemptDomains = domains;
  }
  if (raw.teamQuietHours && typeof raw.teamQuietHours === 'object') {
    const q = raw.teamQuietHours;
    const days = Array.isArray(q.days)
      ? [...new Set(q.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
      : [1, 2, 3, 4, 5];
    if (typeof q.on === 'boolean' && HHMM.test(String(q.start || '')) && HHMM.test(String(q.end || '')) && q.start !== q.end && days.length) {
      out.teamQuietHours = { on: q.on, days, start: q.start, end: q.end };
    }
  }
  if (typeof raw.teamLicenseToken === 'string' && raw.teamLicenseToken.includes('.')) {
    out.teamLicenseToken = raw.teamLicenseToken.trim();
  }
  if (typeof raw.teamId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(raw.teamId.trim())) {
    out.teamId = raw.teamId.trim();
  }
  return out;
}

/**
 * Pure precedence merger between local user settings and Chrome Enterprise managed policy.
 * Local users can always tighten below defaultCap; when enforceCap is true they cannot exceed it.
 */
export function mergeWithManaged(localCfg = {}, rawManaged = {}) {
  const m = sanitizeManagedPolicy(rawManaged);
  const next = { ...localCfg };

  if (m.defaultCap != null) {
    if (m.enforceCap) {
      next.cap = Math.min(Number(localCfg.cap) || m.defaultCap, m.defaultCap);
    } else if (localCfg.cap == null) {
      next.cap = m.defaultCap;
    }
  }

  if (m.exemptDomains?.length) {
    const combined = [...new Set([...(localCfg.exemptDomains || []), ...m.exemptDomains])];
    next.exemptDomains = combined.slice(0, MAX_DOMAINS);
  }

  if (m.teamQuietHours) {
    next.schedule = m.teamQuietHours;
  }

  if (m.teamLicenseToken && !localCfg.licenseToken) {
    next.licenseToken = m.teamLicenseToken;
  }

  if (m.teamId) {
    next.teamId = m.teamId;
  }

  return next;
}
