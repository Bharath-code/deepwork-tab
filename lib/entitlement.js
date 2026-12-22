export const PUBLIC_KEY_JWK = {
  kty: 'EC',
  crv: 'P-256',
  x: 'crrVWhnmxmzlQbIZNbEicQtf6b72W3bdXQGFkM45tHs',
  y: 'MICwNIXkzoU8JHQPuuVw6lOWTA8o6xkq3MIpJ17Nn1Y',
};

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };
const VALID_PLANS = new Set(['lifetime', 'annual', 'team']);
const FAIL = Object.freeze({ valid: false, expired: false, email: null, plan: null, exp: null });

let cachedToken = '';
let cachedResult = null;

function fromB64u(s) {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export async function verifyWith(licenseKey, jwk, now = Date.now()) {
  try {
    const parts = String(licenseKey).split('.');
    if (parts.length !== 2) return FAIL;
    const [p, s] = parts;
    if (!p || !s) return FAIL;
    const payload = fromB64u(p);
    const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['verify']);
    const ok = await crypto.subtle.verify(SIG, key, fromB64u(s), payload);
    if (!ok) return FAIL;

    const data = JSON.parse(new TextDecoder().decode(payload));
    const email = typeof data?.e === 'string' && data.e.trim() ? data.e.trim() : null;
    if (!email) return FAIL;

    const plan = data.p == null ? 'lifetime' : VALID_PLANS.has(data.p) ? data.p : null;
    if (!plan) return FAIL;

    const exp = data.exp == null ? null : Number(data.exp);
    if (data.exp != null && (!Number.isFinite(exp) || exp <= 0)) return FAIL;
    if (exp != null && exp <= now) {
      return { valid: false, expired: true, email, plan, exp };
    }

    return { valid: true, expired: false, email, plan, exp };
  } catch {
    return FAIL;
  }
}

const KEY_RE = /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/;

export function extractLicenseKey(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (!/\s/.test(s) && s.includes('.')) return s;
  const m = s.match(KEY_RE);
  return m ? m[0] : s;
}

export const verifyLicense = (licenseKey, now = Date.now()) => verifyWith(licenseKey, PUBLIC_KEY_JWK, now);

export function clearEntitlementCache() {
  cachedToken = '';
  cachedResult = null;
}

/**
 * Cryptographically verify the stored signed token rather than trusting any
 * mutable boolean flag in chrome.storage.local.
 */
export async function getEntitlement(storage = chrome?.storage?.local, now = Date.now(), jwk = PUBLIC_KEY_JWK) {
  if (!storage) return FAIL;
  const { licenseToken } = await storage.get('licenseToken');
  if (typeof licenseToken !== 'string' || !licenseToken) {
    clearEntitlementCache();
    return FAIL;
  }
  if (jwk === PUBLIC_KEY_JWK && cachedToken === licenseToken && cachedResult) {
    if (cachedResult.exp == null || cachedResult.exp > now) return cachedResult;
  }
  const result = await verifyWith(licenseToken, jwk, now);
  if (jwk === PUBLIC_KEY_JWK) {
    cachedToken = licenseToken;
    cachedResult = result;
  }
  return result;
}

export async function isPro(storage = chrome?.storage?.local, now = Date.now(), jwk = PUBLIC_KEY_JWK) {
  return (await getEntitlement(storage, now, jwk)).valid === true;
}
