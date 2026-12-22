const SLACK_TOKEN_RE = /^(xoxp-|xoxe\.xoxp-)[A-Za-z0-9-]+$/;

/**
 * Validate a user-supplied Slack OAuth user token (requires only users.profile:write & dnd:write).
 */
export function validateSlackToken(raw) {
  const token = String(raw || '').trim();
  if (!token) return { valid: false, token: '', error: 'Enter a Slack user token.' };
  if (token.length < 20 || !SLACK_TOKEN_RE.test(token)) {
    return { valid: false, token: '', error: 'Slack user tokens start with xoxp- and contain no spaces.' };
  }
  return { valid: true, token, error: '' };
}

/**
 * Build Slack profile status + Do Not Disturb payloads for an active Focus Session.
 * The status text acts as a clean organic discovery cue inside teams.
 */
export function buildSlackFocusPayloads({ endsAt, now = Date.now(), label = 'In Deep Work (via DeepWork Tab)' } = {}) {
  const remainingMins = Math.max(1, Math.min(240, Math.ceil((Number(endsAt) - now) / 60000)));
  const expirationSec = Math.floor(Number(endsAt) / 1000);
  const safeText = String(label).replace(/\s+/g, ' ').trim().slice(0, 100);
  return {
    profileBody: {
      profile: {
        status_text: safeText,
        status_emoji: ':dart:',
        status_expiration: expirationSec
      }
    },
    dndMinutes: remainingMins
  };
}

export function buildSlackClearPayload() {
  return {
    profile: {
      status_text: '',
      status_emoji: '',
      status_expiration: 0
    }
  };
}
