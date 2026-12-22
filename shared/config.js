/**
 * Single source of truth for external origins, checkout links, and share URLs.
 * When you buy your custom domain, update SITE_HOST and API_HOST here
 * and mirror API_ORIGIN in manifest.json host_permissions.
 */
export const SITE_HOST = 'deepwork-tab.kumarbharath63.workers.dev';
export const API_HOST = 'deepwork-tab-ping.kumarbharath63.workers.dev';

export const SITE_ORIGIN = `https://${SITE_HOST}`;
export const API_ORIGIN = `https://${API_HOST}`;

export const PRICING_URL = `${SITE_ORIGIN}/#pricing`;
export const UNINSTALL_URL = `${SITE_ORIGIN}/uninstall`;
export const RECEIPT_SHARE_URL = `${SITE_ORIGIN}/?ref=receipt`;

/**
 * Dodo Payments checkout links.
 * Replace each product URL once created in your Dodo Payments dashboard
 * and point your Dodo webhook to `${API_ORIGIN}/webhooks/dodo`.
 */
export const DODO_CHECKOUT_LIFETIME = `${SITE_ORIGIN}/#notify`;
export const DODO_CHECKOUT_ANNUAL = `${SITE_ORIGIN}/#notify`;
export const DODO_CHECKOUT_TEAM = `${SITE_ORIGIN}/#notify`;
