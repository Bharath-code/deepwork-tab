const EC_ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const EC_SIG = { name: 'ECDSA', hash: 'SHA-256' };
const VALID_PLANS = new Set(['lifetime', 'annual', 'team']);
const DEFAULT_TOLERANCE_SEC = 300;

export const DEFAULT_PUBLIC_KEY_JWK = {
  kty: 'EC',
  crv: 'P-256',
  x: 'crrVWhnmxmzlQbIZNbEicQtf6b72W3bdXQGFkM45tHs',
  y: 'MICwNIXkzoU8JHQPuuVw6lOWTA8o6xkq3MIpJ17Nn1Y'
};

function fromB64u(str) {
  const pad = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '='.repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function toB64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function toB64u(bytes) {
  return toB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(str) {
  const bin = atob(str);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Standard Webhooks verification used by Dodo Payments.
 * Headers: webhook-id, webhook-timestamp, webhook-signature (space-separated "v1,<base64>").
 * Signed payload: `${webhookId}.${webhookTimestamp}.${rawBody}` with HMAC-SHA256.
 */
export async function verifyStandardWebhook({
  rawBody,
  headers,
  secret,
  nowMs = Date.now(),
  toleranceSec = DEFAULT_TOLERANCE_SEC
}) {
  if (!secret || typeof rawBody !== 'string') return { ok: false, reason: 'missing_secret_or_body' };

  const getHeader = (name) => {
    if (typeof headers?.get === 'function') return headers.get(name) || '';
    const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === name.toLowerCase());
    return key ? String(headers[key] || '') : '';
  };

  const id = getHeader('webhook-id').trim();
  const tsRaw = getHeader('webhook-timestamp').trim();
  const sigHeader = getHeader('webhook-signature').trim();
  if (!id || !tsRaw || !sigHeader) return { ok: false, reason: 'missing_headers' };

  const tsSec = Number(tsRaw);
  if (!Number.isFinite(tsSec)) return { ok: false, reason: 'invalid_timestamp' };
  const skewSec = Math.abs(Math.floor(nowMs / 1000) - tsSec);
  if (skewSec > toleranceSec) return { ok: false, reason: 'timestamp_out_of_tolerance' };

  let keyBytes;
  try {
    const clean = secret.startsWith('whsec_') ? secret.slice(6) : secret;
    keyBytes = fromB64(clean);
  } catch {
    return { ok: false, reason: 'invalid_secret' };
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const signedContent = new TextEncoder().encode(`${id}.${tsRaw}.${rawBody}`);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, signedContent));
  const expected = toB64(mac);

  const candidates = sigHeader
    .split(/\s+/)
    .map((part) => part.split(','))
    .filter(([ver, val]) => ver === 'v1' && val)
    .map(([, val]) => val);

  const matched = candidates.some((sig) => constantTimeEqual(sig, expected));
  return matched ? { ok: true, id, timestamp: tsSec } : { ok: false, reason: 'signature_mismatch' };
}

/**
 * Compute a Standard Webhooks signature (used in tests and tooling).
 */
export async function signStandardWebhook({ rawBody, id, timestamp, secret }) {
  const clean = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    fromB64(clean),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`))
  );
  return `v1,${toB64(mac)}`;
}

/**
 * Mint an ECDSA P-256 signed license token verified offline by lib/entitlement.js.
 */
export async function mintLicenseKey({ email, plan = 'lifetime', exp = null, privateJwk, nowMs = Date.now() }) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) throw new Error('missing email');
  if (!VALID_PLANS.has(plan)) throw new Error(`invalid plan: ${plan}`);

  const body = { e: cleanEmail, p: plan, t: nowMs };
  if (exp != null) body.exp = exp;
  else if (plan === 'annual') body.exp = nowMs + 370 * 86_400_000;

  const jwk = typeof privateJwk === 'string' ? JSON.parse(privateJwk) : privateJwk;
  const key = await crypto.subtle.importKey('jwk', jwk, EC_ALG, false, ['sign']);
  const payload = new TextEncoder().encode(JSON.stringify(body));
  const sig = new Uint8Array(await crypto.subtle.sign(EC_SIG, key, payload));
  return `${toB64u(payload)}.${toB64u(sig)}`;
}

/**
 * Extract order details from a Dodo Payments webhook event.
 * Supports payment.succeeded (one-time lifetime) and subscription.active / subscription.renewed.
 */
export function parseDodoOrder(event, nowMs = Date.now()) {
  const type = String(event?.type || '');
  if (!['payment.succeeded', 'subscription.active', 'subscription.renewed'].includes(type)) {
    return null;
  }
  const data = event?.data || {};
  const email = String(data?.customer?.email || data?.customer_email || '').trim().toLowerCase();
  if (!email) return null;

  const metaPlan = String(data?.metadata?.plan || '').toLowerCase();
  const isSub = type.startsWith('subscription.');
  const plan = VALID_PLANS.has(metaPlan) ? metaPlan : isSub ? 'annual' : 'lifetime';
  const exp = plan === 'annual' ? nowMs + 370 * 86_400_000 : plan === 'team' ? nowMs + 35 * 86_400_000 : null;
  const paymentId = String(data?.payment_id || data?.subscription_id || '');
  return { email, plan, exp, paymentId, eventType: type };
}

/**
 * Verify a signed ECDSA P-256 license token for team reporting authorization.
 * Requires valid signature, non-expired timestamp, and plan === 'team'.
 */
export async function verifyTeamLicenseToken(token, publicJwk = DEFAULT_PUBLIC_KEY_JWK, nowMs = Date.now()) {
  try {
    const parts = String(token || '').trim().split('.');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'malformed_token' };
    const jwk = typeof publicJwk === 'string' ? JSON.parse(publicJwk) : publicJwk;
    const payloadBytes = fromB64u(parts[0]);
    const sigBytes = fromB64u(parts[1]);
    const key = await crypto.subtle.importKey('jwk', jwk, EC_ALG, false, ['verify']);
    const validSig = await crypto.subtle.verify(EC_SIG, key, sigBytes, payloadBytes);
    if (!validSig) return { ok: false, reason: 'invalid_signature' };

    const data = JSON.parse(new TextDecoder().decode(payloadBytes));
    if (data?.p !== 'team') return { ok: false, reason: 'team_plan_required' };
    if (data.exp != null) {
      const exp = Number(data.exp);
      if (!Number.isFinite(exp) || exp <= nowMs) return { ok: false, reason: 'token_expired' };
    }
    return { ok: true, email: String(data?.e || '') };
  } catch {
    return { ok: false, reason: 'verification_failed' };
  }
}
