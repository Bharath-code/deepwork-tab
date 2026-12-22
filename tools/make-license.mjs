import { webcrypto as crypto } from 'node:crypto';
import { writeFileSync, readFileSync } from 'node:fs';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };
const VALID_PLANS = new Set(['lifetime', 'annual', 'team']);
const b64u = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

if (process.argv[2] === '--genkey') {
  const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const priv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  writeFileSync('license-private.jwk.json', JSON.stringify(priv, null, 2));
  console.log('Private key written to license-private.jwk.json - DO NOT COMMIT');
  console.log('Paste this into lib/entitlement.js as PUBLIC_KEY_JWK:');
  console.log(JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }, null, 2));
  process.exit(0);
}

const email = process.argv[2];
const plan = process.argv[3] || 'lifetime';
const daysArg = process.argv[4];
if (!email || !VALID_PLANS.has(plan)) {
  console.error('usage: node tools/make-license.mjs <email> [lifetime|annual|team] [days]');
  console.error('   or: node tools/make-license.mjs --genkey');
  process.exit(1);
}

const now = Date.now();
const body = { e: email.trim().toLowerCase(), p: plan, t: now };
if (daysArg != null) {
  const days = Number(daysArg);
  if (!Number.isFinite(days) || days <= 0) {
    console.error('days must be a positive number');
    process.exit(1);
  }
  body.exp = now + Math.round(days * 86_400_000);
} else if (plan === 'annual') {
  body.exp = now + 370 * 86_400_000;
}

const jwk = JSON.parse(readFileSync('license-private.jwk.json', 'utf8'));
const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);
const payload = new TextEncoder().encode(JSON.stringify(body));
const sig = await crypto.subtle.sign(SIG, key, payload);
console.log(`${b64u(payload)}.${b64u(sig)}`);
