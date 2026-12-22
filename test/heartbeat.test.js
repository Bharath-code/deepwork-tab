import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import worker, { recordPing, recordPingD1, computeStats, handleDodoWebhook } from '../heartbeat/src/worker.js';
import { signStandardWebhook } from '../heartbeat/src/license-mint.js';
import { verifyWith } from '../lib/entitlement.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-10-01T12:00:00Z');

function fakeKV() {
  const m = new Map();
  const kv = {
    writes: 0,
    async get(k, type) {
      const v = m.get(k);
      return v == null ? null : type === 'json' ? JSON.parse(v) : v;
    },
    async put(k, v) {
      kv.writes += 1;
      m.set(k, v);
    },
    async delete(k) {
      m.delete(k);
    },
    async list({ prefix }) {
      return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true };
    }
  };
  return kv;
}

/** Lightweight in-memory D1 mock covering our exact prepared SQL statements. */
function fakeD1() {
  const installs = new Map();
  const pings = new Set();
  const subscribers = new Map();
  const orders = new Map();

  return {
    installs,
    pings,
    subscribers,
    orders,
    prepare(sql) {
      const q = sql.replace(/\s+/g, ' ').trim();
      return {
        bind(...args) {
          return {
            async first() {
              if (q.startsWith('SELECT first_day, last_day, max_day_offset FROM installs')) {
                return installs.get(args[0]) || null;
              }
              if (q.startsWith('SELECT COUNT(*) AS installs')) {
                const cutoff = args[0];
                let count = 0, aged14 = 0, d14Active = 0;
                for (const rec of installs.values()) {
                  count += 1;
                  if (rec.first_day <= cutoff) {
                    aged14 += 1;
                    if (rec.max_day_offset >= 14) d14Active += 1;
                  }
                }
                return { installs: count, aged14, d14Active };
              }
              if (q.startsWith('SELECT license_key, plan, email FROM orders')) {
                return orders.get(args[0]) || null;
              }
              throw new Error(`Unhandled first SQL: ${q}`);
            },
            async run() {
              if (q.startsWith('INSERT INTO installs')) {
                installs.set(args[0], { id: args[0], first_day: args[1], last_day: args[2], max_day_offset: 0 });
                return { success: true };
              }
              if (q.startsWith('UPDATE installs SET last_day')) {
                const rec = installs.get(args[2]);
                if (rec) {
                  rec.last_day = args[0];
                  rec.max_day_offset = args[1];
                }
                return { success: true };
              }
              if (q.startsWith('INSERT OR IGNORE INTO pings')) {
                pings.add(`${args[0]}:${args[1]}`);
                return { success: true };
              }
              if (q.startsWith('DELETE FROM pings')) {
                for (const k of [...pings]) if (k.startsWith(`${args[0]}:`)) pings.delete(k);
                return { success: true };
              }
              if (q.startsWith('DELETE FROM installs')) {
                installs.delete(args[0]);
                return { success: true };
              }
              if (q.startsWith('INSERT OR REPLACE INTO subscribers')) {
                subscribers.set(args[0], args[1]);
                return { success: true };
              }
              if (q.startsWith('INSERT INTO orders')) {
                orders.set(args[0], {
                  webhook_id: args[0],
                  payment_id: args[1],
                  email: args[2],
                  plan: args[3],
                  license_key: args[4],
                  created_at: args[5]
                });
                return { success: true };
              }
              throw new Error(`Unhandled run SQL: ${q}`);
            },
            async all() {
              if (q.startsWith('SELECT email FROM subscribers')) {
                return { results: [...subscribers.keys()].map((email) => ({ email })) };
              }
              throw new Error(`Unhandled all SQL: ${q}`);
            }
          };
        },
        async all() {
          if (q.startsWith('SELECT email FROM subscribers')) {
            return { results: [...subscribers.keys()].map((email) => ({ email })) };
          }
          throw new Error(`Unhandled all SQL: ${q}`);
        }
      };
    }
  };
}

const ping = (env, body) =>
  worker.fetch(new Request('https://w.dev/', { method: 'POST', body: JSON.stringify(body) }), env);

test('client-sent d and day are ignored; days come from the server clock', async () => {
  const PINGS = fakeKV();
  await ping({ PINGS }, { id: 'a', day: '2020-01-01', d: 30 });
  const rec = await PINGS.get('i:a', 'json');
  const today = new Date().toISOString().slice(0, 10);
  assert.equal(rec.first, today);
  assert.deepEqual(rec.days, { [today]: 0 });
});

test('first ping writes record + index; repeat pings write at most once a day (KV)', async () => {
  const kv = fakeKV();
  await recordPing(kv, 'a', T0);
  assert.equal(kv.writes, 2);
  await recordPing(kv, 'a', T0 + 1000);
  assert.equal(kv.writes, 2, 'same-day repeat writes nothing');
  await recordPing(kv, 'a', T0 + DAY);
  assert.equal(kv.writes, 3, 'next day writes only the record');
});

test('D1 records pings idempotently and computes D14 stats in a single SQL query', async () => {
  const DB = fakeD1();
  await recordPingD1(DB, 'kept', T0);
  await recordPingD1(DB, 'kept', T0 + 1000); // same day ignored
  await recordPingD1(DB, 'kept', T0 + 15 * DAY);
  await recordPingD1(DB, 'churned', T0);
  await recordPingD1(DB, 'young', T0 + 10 * DAY);

  const s = await computeStats({ DB }, T0 + 16 * DAY);
  assert.deepEqual(s, { installs: 3, aged14: 2, d14Active: 1, d14Rate: 0.5 });
});

test('admin routes need the bearer header, never a query key', async () => {
  const env = { STATS_KEY: 'sekrit', DB: fakeD1() };
  const get = (path, headers = {}) => worker.fetch(new Request('https://w.dev' + path, { headers }), env);
  assert.equal((await get('/stats?key=sekrit')).status, 401);
  assert.equal((await get('/subscribers?key=sekrit')).status, 401);
  assert.equal((await get('/stats', { Authorization: 'Bearer wrong!' })).status, 401);
  const ok = await get('/stats', { Authorization: 'Bearer sekrit' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('Access-Control-Allow-Origin'), null);
});

test('forget removes the install and its pings in D1', async () => {
  const env = { DB: fakeD1() };
  await recordPingD1(env.DB, 'keep', T0);
  await recordPingD1(env.DB, 'gone', T0);
  const res = await worker.fetch(
    new Request('https://w.dev/forget', { method: 'POST', body: JSON.stringify({ id: 'gone' }) }),
    env
  );
  assert.equal(res.status, 204);
  assert.equal(env.DB.installs.has('gone'), false);
  assert.equal((await computeStats(env, T0)).installs, 1);
});

test('Dodo Payments Standard Webhook verifies signature, prevents replay, deduplicates, and mints a valid ECDSA key', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const pubJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const secret = 'whsec_' + Buffer.from('super-secret-dodo-signing-key-32b').toString('base64');

  const DB = fakeD1();
  const env = {
    DB,
    DODO_WEBHOOK_SECRET: secret,
    LICENSE_PRIVATE_JWK: JSON.stringify(privJwk)
  };

  const nowMs = Date.parse('2026-12-22T12:00:00Z');
  const ts = String(Math.floor(nowMs / 1000));
  const rawBody = JSON.stringify({
    type: 'payment.succeeded',
    data: {
      payment_id: 'pay_12345',
      customer: { email: 'founder@company.com' },
      metadata: { plan: 'lifetime' }
    }
  });
  const sig = await signStandardWebhook({ rawBody, id: 'msg_001', timestamp: ts, secret });

  // 1. Tampered signature fails with 401
  const bad = await handleDodoWebhook(
    new Request('https://w.dev/webhooks/dodo', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_001', 'webhook-timestamp': ts, 'webhook-signature': 'v1,bad==' },
      body: rawBody
    }),
    env,
    nowMs
  );
  assert.equal(bad.status, 401);

  // 2. Stale timestamp (> 5 min old) fails with 401
  const staleTs = String(Math.floor(nowMs / 1000) - 600);
  const staleSig = await signStandardWebhook({ rawBody, id: 'msg_002', timestamp: staleTs, secret });
  const stale = await handleDodoWebhook(
    new Request('https://w.dev/webhooks/dodo', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_002', 'webhook-timestamp': staleTs, 'webhook-signature': staleSig },
      body: rawBody
    }),
    env,
    nowMs
  );
  assert.equal(stale.status, 401);

  // 3. Valid Dodo webhook succeeds and mints a cryptographically valid lifetime key
  const good = await handleDodoWebhook(
    new Request('https://w.dev/webhooks/dodo', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_001', 'webhook-timestamp': ts, 'webhook-signature': sig },
      body: rawBody
    }),
    env,
    nowMs
  );
  assert.equal(good.status, 200);
  const order = DB.orders.get('msg_001');
  assert.ok(order);
  const verified = await verifyWith(order.license_key, { kty: pubJwk.kty, crv: pubJwk.crv, x: pubJwk.x, y: pubJwk.y }, nowMs);
  assert.deepEqual(verified, {
    valid: true,
    expired: false,
    email: 'founder@company.com',
    plan: 'lifetime',
    exp: null
  });

  // 4. Duplicate webhook-id is idempotent and does not mint a second order
  const dup = await handleDodoWebhook(
    new Request('https://w.dev/webhooks/dodo', {
      method: 'POST',
      headers: { 'webhook-id': 'msg_001', 'webhook-timestamp': ts, 'webhook-signature': sig },
      body: rawBody
    }),
    env,
    nowMs
  );
  assert.equal(dup.status, 200);
  assert.equal((await dup.json()).duplicate, true);
  assert.equal(DB.orders.size, 1);
});
