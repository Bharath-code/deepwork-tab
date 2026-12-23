/**
 * DeepWork Tab Cloudflare Worker:
 * 1. Anonymous daily heartbeat (D1 primary, KV fallback during migration).
 * 2. Launch-day email waitlist signup (POST /subscribe).
 * 3. Automated Dodo Payments Standard Webhooks fulfillment (POST /webhooks/dodo).
 */

import {
  constantTimeEqual,
  verifyStandardWebhook,
  mintLicenseKey,
  parseDodoOrder,
  verifyTeamLicenseToken,
  DEFAULT_PUBLIC_KEY_JWK
} from './license-mint.js';
import { validateTeamReport, recordTeamWeekly, computeTeamRoi } from './teams.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400'
};

const DAY_MS = 86_400_000;

function json(data, status = 200, cors = true) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...(cors ? CORS : {}) }
  });
}

function authorized(request, env) {
  const want = env.STATS_KEY ? `Bearer ${env.STATS_KEY}` : '';
  const got = request.headers.get('Authorization') || '';
  return !!want && constantTimeEqual(want, got);
}

const noContent = () => new Response(null, { status: 204, headers: CORS });

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return noContent();

    const url = new URL(request.url);

    if (request.method === 'GET' && (url.pathname === '/stats' || url.pathname === '/subscribers')) {
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401, false);
      return json(
        url.pathname === '/stats' ? await computeStats(env, Date.now()) : await listSubscribers(env),
        200,
        false
      );
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, storage: env.DB ? 'd1' : env.PINGS ? 'kv' : 'none' });
    }

    if (request.method === 'POST' && url.pathname === '/subscribe') {
      return subscribe(request, env);
    }

    if (request.method === 'POST' && url.pathname === '/webhooks/dodo') {
      return handleDodoWebhook(request, env, Date.now());
    }

    if (request.method === 'POST' && url.pathname === '/teams/report') {
      if (!env.DB) return json({ error: 'd1_required' }, 503, false);
      const auth = request.headers.get('Authorization') || '';
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      const pubJwk = env.LICENSE_PUBLIC_JWK || DEFAULT_PUBLIC_KEY_JWK;
      const verified = await verifyTeamLicenseToken(bearer, pubJwk, Date.now());
      if (!verified.ok) return json({ error: 'unauthorized_team_token', reason: verified.reason }, 401, false);
      let body;
      try {
        body = JSON.parse(await request.text());
      } catch {
        return json({ error: 'invalid_json' }, 400, false);
      }
      const checked = validateTeamReport(body);
      if (!checked.ok) return json({ error: checked.error }, 400, false);
      await recordTeamWeekly(env.DB, checked.report);
      return json({ ok: true }, 200, false);
    }

    if (request.method === 'GET' && url.pathname === '/teams/roi') {
      if (!authorized(request, env)) return json({ error: 'unauthorized' }, 401, false);
      if (!env.DB) return json({ error: 'd1_required' }, 503, false);
      const teamId = url.searchParams.get('teamId') || '';
      const week = url.searchParams.get('week') || '';
      if (!teamId || !week) return json({ error: 'teamId and week required' }, 400, false);
      return json(await computeTeamRoi(env.DB, { teamId, week }), 200, false);
    }

    if (request.method === 'POST' && url.pathname === '/forget') {
      let id = '';
      try {
        id = JSON.parse(await request.text())?.id;
      } catch {}
      if (typeof id === 'string' && id) await forgetPing(env, id.slice(0, 64));
      return noContent();
    }

    if (request.method !== 'POST' || url.pathname !== '/') {
      return json({ error: 'not found' }, 404);
    }

    let body;
    try {
      body = JSON.parse(await request.text());
    } catch {
      return noContent();
    }

    const id = typeof body?.id === 'string' ? body.id.slice(0, 64) : '';
    if (!id) return noContent();

    if (env.DB) await recordPingD1(env.DB, id, Date.now());
    else if (env.PINGS) await recordPing(env.PINGS, id, Date.now());
    return noContent();
  }
};

/** D1 primary storage: O(1) writes per unique install-day. */
export async function recordPingD1(db, id, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  const existing = await db.prepare('SELECT first_day, last_day, max_day_offset FROM installs WHERE id = ?').bind(id).first();
  if (existing?.last_day === day) return;

  if (!existing) {
    await db
      .prepare('INSERT INTO installs (id, first_day, last_day, max_day_offset) VALUES (?, ?, ?, 0)')
      .bind(id, day, day)
      .run();
    await db
      .prepare('INSERT OR IGNORE INTO pings (install_id, day, day_offset) VALUES (?, ?, 0)')
      .bind(id, day)
      .run();
    return;
  }

  const offset = Math.max(0, Math.round((Date.parse(day) - Date.parse(existing.first_day)) / DAY_MS));
  const nextMax = Math.max(Number(existing.max_day_offset || 0), offset);
  await db
    .prepare('UPDATE installs SET last_day = ?, max_day_offset = ? WHERE id = ?')
    .bind(day, nextMax, id)
    .run();
  await db
    .prepare('INSERT OR IGNORE INTO pings (install_id, day, day_offset) VALUES (?, ?, ?)')
    .bind(id, day, offset)
    .run();
}

/** Legacy KV fallback retained for smooth migration. */
export async function recordPing(kv, id, now) {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = `i:${id}`;
  let prev = null;
  try {
    prev = await kv.get(key, 'json');
  } catch {}
  if (prev?.last === day) return;

  const rec = prev || { first: day, days: {} };
  const d = Math.round((Date.parse(day) - Date.parse(rec.first)) / DAY_MS);
  rec.last = day;
  rec.days = rec.days || {};
  rec.days[day] = d;
  const keys = Object.keys(rec.days).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete rec.days[k];

  await kv.put(key, JSON.stringify(rec));
  if (!prev) await kv.put(`idx:${id}`, '1');
}

export async function forgetPing(envOrKv, id) {
  if (envOrKv?.DB) {
    await envOrKv.DB.prepare('DELETE FROM pings WHERE install_id = ?').bind(id).run();
    await envOrKv.DB.prepare('DELETE FROM installs WHERE id = ?').bind(id).run();
    return;
  }
  const kv = envOrKv?.PINGS || envOrKv;
  if (kv?.delete) await Promise.all([kv.delete(`i:${id}`), kv.delete(`idx:${id}`)]);
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return '';
  const e = raw.trim().toLowerCase();
  if (e.length < 6 || e.length > 254) return '';
  if (!/^[^\s@,;:<>()[\]\\"]+@[^\s@.,;:<>()[\]\\"]+(\.[^\s@.,;:<>()[\]\\"]+)+$/.test(e)) return '';
  return e;
}

async function subscribe(request, env) {
  const type = request.headers.get('Content-Type') || '';
  let raw = '';
  let wantsHTML = false;

  try {
    if (type.includes('application/json')) {
      raw = JSON.parse(await request.text())?.email;
    } else {
      raw = (await request.formData()).get('email');
      wantsHTML = true;
    }
  } catch {
    raw = '';
  }

  const email = normalizeEmail(raw);
  if (!email) {
    return wantsHTML
      ? page(400, "That address didn't look right.", 'Go back and try again - nothing was saved.')
      : json({ error: 'invalid email' }, 400);
  }

  const day = new Date().toISOString().slice(0, 10);
  if (env.DB) {
    await env.DB
      .prepare('INSERT OR REPLACE INTO subscribers (email, subscribed_at) VALUES (?, ?)')
      .bind(email, day)
      .run();
  } else if (env.PINGS) {
    await env.PINGS.put(`e:${email}`, JSON.stringify({ at: day }));
  }

  return wantsHTML
    ? page(200, "You're on the list.", 'One email when it ships. Nothing else, ever.')
    : json({ ok: true });
}

async function listSubscribers(env) {
  if (env.DB) {
    const res = await env.DB.prepare('SELECT email FROM subscribers ORDER BY subscribed_at DESC').all();
    const emails = (res?.results || []).map((r) => r.email);
    return { count: emails.length, emails };
  }
  if (!env.PINGS) return { count: 0, emails: [] };

  const emails = [];
  let cursor;
  do {
    const page = await env.PINGS.list({ prefix: 'e:', cursor });
    for (const k of page.keys) emails.push(k.name.slice(2));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);

  return { count: emails.length, emails };
}

async function sendLicenseEmail(env, { email, plan, licenseKey }) {
  if (!env.RESEND_API_KEY || !env.FROM_EMAIL) return false;
  const planName = plan === 'lifetime' ? 'Personal Pro (Lifetime Ownership)' : plan === 'team' ? 'Team Plan' : 'Personal Pro (Annual)';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: env.FROM_EMAIL,
      to: [email],
      subject: 'Your DeepWork Tab Pro license key',
      text: [
        `Thank you for purchasing DeepWork Tab - ${planName}.`,
        '',
        'Your offline license key:',
        licenseKey,
        '',
        'How to activate:',
        '1. Open DeepWork Tab Settings in Chrome.',
        '2. Paste the key into the Pro section and click Activate.',
        '',
        'Your key verifies locally on your machine with zero tracking.'
      ].join('\n')
    })
  });
  return res.ok;
}

export async function handleDodoWebhook(request, env, nowMs = Date.now()) {
  const rawBody = await request.text();
  const check = await verifyStandardWebhook({
    rawBody,
    headers: request.headers,
    secret: env.DODO_WEBHOOK_SECRET || '',
    nowMs
  });
  if (!check.ok) {
    return json({ error: 'invalid_signature', reason: check.reason }, 401, false);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: 'invalid_json' }, 400, false);
  }

  const order = parseDodoOrder(event, nowMs);
  if (!order) return json({ received: true, ignored: true }, 200, false);

  if (env.DB) {
    const existing = await env.DB
      .prepare('SELECT license_key, plan, email FROM orders WHERE webhook_id = ?')
      .bind(check.id)
      .first();
    if (existing) {
      return json({ received: true, duplicate: true, plan: existing.plan }, 200, false);
    }
  }

  if (!env.LICENSE_PRIVATE_JWK) {
    return json({ error: 'signing_key_unconfigured' }, 500, false);
  }

  const licenseKey = await mintLicenseKey({
    email: order.email,
    plan: order.plan,
    exp: order.exp,
    privateJwk: env.LICENSE_PRIVATE_JWK,
    nowMs
  });

  if (env.DB) {
    await env.DB
      .prepare('INSERT INTO orders (webhook_id, payment_id, email, plan, license_key, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(check.id, order.paymentId, order.email, order.plan, licenseKey, new Date(nowMs).toISOString())
      .run();
  }

  const emailed = await sendLicenseEmail(env, { email: order.email, plan: order.plan, licenseKey });
  return json({ received: true, plan: order.plan, emailed }, 200, false);
}

function page(status, head, body) {
  return new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
      `<meta name="viewport" content="width=device-width,initial-scale=1">` +
      `<title>${head}</title><style>` +
      `body{font:16px/1.6 system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;` +
      `color:#18181b;background:#faf9f6}h1{font-size:1.4rem;margin:0 0 .5rem}` +
      `a{color:#1b5e44}@media(prefers-color-scheme:dark){body{color:#ecedee;background:#141716}a{color:#6ee7b7}}` +
      `</style></head><body><h1>${head}</h1><p>${body}</p>` +
      `<p><a href="/">DeepWork Tab</a></p></body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS } }
  );
}

export async function computeStats(env, now) {
  const cutoffDay = new Date(now - 14 * DAY_MS).toISOString().slice(0, 10);

  if (env.DB) {
    const row = await env.DB
      .prepare(
        `SELECT
          COUNT(*) AS installs,
          SUM(CASE WHEN first_day <= ? THEN 1 ELSE 0 END) AS aged14,
          SUM(CASE WHEN first_day <= ? AND max_day_offset >= 14 THEN 1 ELSE 0 END) AS d14Active
        FROM installs`
      )
      .bind(cutoffDay, cutoffDay)
      .first();

    const installs = Number(row?.installs || 0);
    const aged14 = Number(row?.aged14 || 0);
    const d14Active = Number(row?.d14Active || 0);
    return {
      installs,
      aged14,
      d14Active,
      d14Rate: aged14 ? +(d14Active / aged14).toFixed(4) : null
    };
  }

  const out = { installs: 0, aged14: 0, d14Active: 0, d14Rate: null };
  if (!env.PINGS) return out;
  const today = Date.parse(new Date(now).toISOString().slice(0, 10));

  let cursor;
  do {
    const page = await env.PINGS.list({ prefix: 'idx:', cursor });
    for (const key of page.keys) {
      const rec = await env.PINGS.get(`i:${key.name.slice(4)}`, 'json');
      if (!rec) continue;
      out.installs += 1;
      if ((today - Date.parse(rec.first)) / DAY_MS < 14) continue;
      out.aged14 += 1;
      if (Object.values(rec.days || {}).some((d) => d >= 14)) out.d14Active += 1;
    }
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);

  out.d14Rate = out.aged14 ? +(out.d14Active / out.aged14).toFixed(4) : null;
  return out;
}
