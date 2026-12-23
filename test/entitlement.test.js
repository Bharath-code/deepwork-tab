import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { PUBLIC_KEY_JWK, verifyWith, extractLicenseKey, isPro, getEntitlement, clearEntitlementCache } from '../lib/entitlement.js';
import { DEFAULT_PUBLIC_KEY_JWK } from '../heartbeat/src/license-mint.js';

const ALG = { name: 'ECDSA', namedCurve: 'P-256' };
const SIG = { name: 'ECDSA', hash: 'SHA-256' };
const b64u = (buf) =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function mint(body) {
  const pair = await crypto.subtle.generateKey(ALG, true, ['sign', 'verify']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const payload = new TextEncoder().encode(JSON.stringify(body));
  const sig = await crypto.subtle.sign(SIG, pair.privateKey, payload);
  return { key: `${b64u(payload)}.${b64u(sig)}`, jwk: { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y } };
}

function fakeStorage(initial = {}) {
  const store = { ...initial };
  return {
    async get(k) {
      if (typeof k === 'string') return { [k]: store[k] };
      return { ...store };
    },
    async set(obj) {
      Object.assign(store, obj);
    }
  };
}

test('accepts a legacy signed key (e + t) as lifetime', async () => {
  const { key, jwk } = await mint({ e: 'buyer@example.com', t: Date.now() });
  assert.deepEqual(await verifyWith(key, jwk), {
    valid: true,
    expired: false,
    email: 'buyer@example.com',
    plan: 'lifetime',
    exp: null
  });
});

test('the worker mints for the same public key the extension verifies', () => {
  assert.deepEqual(DEFAULT_PUBLIC_KEY_JWK, PUBLIC_KEY_JWK);
});

test('accepts annual and team keys before expiry and rejects after expiry', async () => {
  const now = 1_800_000_000_000;
  const { key, jwk } = await mint({ e: 'pro@example.com', p: 'annual', t: now - 1000, exp: now + 60_000 });
  assert.deepEqual(await verifyWith(key, jwk, now), {
    valid: true,
    expired: false,
    email: 'pro@example.com',
    plan: 'annual',
    exp: now + 60_000
  });
  assert.deepEqual(await verifyWith(key, jwk, now + 60_000), {
    valid: false,
    expired: true,
    email: 'pro@example.com',
    plan: 'annual',
    exp: now + 60_000
  });
});

test('rejects a key signed by a different keypair', async () => {
  const { key } = await mint({ e: 'buyer@example.com', t: Date.now() });
  const { jwk: otherJwk } = await mint({ e: 'someone@else.com', t: Date.now() });
  assert.equal((await verifyWith(key, otherJwk)).valid, false);
});

test('rejects a key whose payload was edited after signing', async () => {
  const { key, jwk } = await mint({ e: 'buyer@example.com', p: 'annual', t: Date.now(), exp: 1 });
  const tampered =
    b64u(new TextEncoder().encode(JSON.stringify({ e: 'buyer@example.com', p: 'lifetime', t: Date.now() }))) +
    '.' + key.split('.')[1];
  assert.equal((await verifyWith(tampered, jwk)).valid, false);
});

test('rejects malformed input and unknown plans without throwing', async () => {
  const { jwk } = await mint({ e: 'buyer@example.com', t: Date.now() });
  for (const bad of ['', 'nodot', 'a.b.c', '...', '!!!.???']) {
    assert.equal((await verifyWith(bad, jwk)).valid, false, `input: ${bad}`);
  }
  const { key: badPlanKey, jwk: badPlanJwk } = await mint({ e: 'buyer@example.com', p: 'enterprise_hack', t: Date.now() });
  assert.equal((await verifyWith(badPlanKey, badPlanJwk)).valid, false);
});

test('isPro rejects plain storage pro:true without a signed licenseToken', async () => {
  clearEntitlementCache();
  const storage = fakeStorage({ pro: true, proEmail: 'spoof@example.com' });
  assert.equal(await isPro(storage), false);

  const { key, jwk } = await mint({ e: 'real@example.com', p: 'lifetime', t: Date.now() });
  await storage.set({ licenseToken: key });
  assert.equal(await isPro(storage, Date.now(), jwk), true);
  assert.equal((await getEntitlement(storage, Date.now(), jwk)).email, 'real@example.com');
});

test('extractLicenseKey returns a bare token unchanged', () => {
  assert.equal(extractLicenseKey('  aaaabbbbccccddddeeee.ffffgggghhhhiiiijjjj  '), 'aaaabbbbccccddddeeee.ffffgggghhhhiiiijjjj');
});

test('extractLicenseKey pulls a token out of a pasted email', () => {
  const blob = 'Thanks for buying.\nKey: aaaabbbbccccddddeeee.ffffgggghhhhiiiijjjj\nSee you.';
  assert.equal(extractLicenseKey(blob), 'aaaabbbbccccddddeeee.ffffgggghhhhiiiijjjj');
});

test('extractLicenseKey returns empty for blank input', () => {
  assert.equal(extractLicenseKey(''), '');
  assert.equal(extractLicenseKey('   '), '');
});
