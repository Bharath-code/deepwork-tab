-- DeepWork Tab Cloudflare D1 schema
-- Apply with: wrangler d1 execute deepwork-tab-db --file=schema.sql

CREATE TABLE IF NOT EXISTS installs (
  id TEXT PRIMARY KEY,
  first_day TEXT NOT NULL,
  last_day TEXT NOT NULL,
  max_day_offset INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pings (
  install_id TEXT NOT NULL,
  day TEXT NOT NULL,
  day_offset INTEGER NOT NULL,
  PRIMARY KEY (install_id, day),
  FOREIGN KEY (install_id) REFERENCES installs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_installs_first_day ON installs(first_day);
CREATE INDEX IF NOT EXISTS idx_pings_day ON pings(day);

CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  subscribed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  webhook_id TEXT PRIMARY KEY,
  payment_id TEXT,
  email TEXT NOT NULL,
  plan TEXT NOT NULL,
  license_key TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_email ON orders(email);
