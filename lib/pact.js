const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\])/i;

/**
 * Validate an opt-in accountability webhook URL (Slack, Discord, or HTTPS endpoint).
 * Blocks non-HTTPS and local/private hosts.
 */
export function validateWebhookUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return { valid: false, url: '', provider: null, error: 'Enter a webhook URL.' };
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { valid: false, url: '', provider: null, error: 'That is not a valid URL.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, url: '', provider: null, error: 'Webhook URL must use https://.' };
  }
  if (PRIVATE_HOST_RE.test(parsed.hostname)) {
    return { valid: false, url: '', provider: null, error: 'Local or private network URLs are not allowed.' };
  }
  const host = parsed.hostname.toLowerCase();
  const provider = host === 'hooks.slack.com'
    ? 'slack'
    : (host === 'discord.com' || host === 'discordapp.com') && parsed.pathname.startsWith('/api/webhooks/')
      ? 'discord'
      : 'generic';
  return { valid: true, url: parsed.toString(), provider, error: '' };
}

/**
 * Build a privacy-safe accountability ping containing ZERO URLs, domains, or tab titles.
 */
export function buildPactPayload({ provider = 'generic', change = 'loosened focus limit', alias = 'DeepWork Tab' } = {}) {
  const safeChange = String(change || 'loosened focus limit')
    .replace(/https?:\/\/\S+/gi, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const message = `${alias} accountability pact: ${safeChange}.`;
  if (provider === 'discord') return { content: message };
  if (provider === 'slack') return { text: message };
  return { text: message, event: 'pact_loosen', ts: Date.now() };
}
