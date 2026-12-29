// Database setup. Uses SQLite built into Node (no extra install), stored in one file.
// Later, when the app goes online, this same structure moves to Postgres.

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { DEFAULT_CATEGORIES, DEFAULT_MAPPING, DEFAULTS_VERSION } = require('./defaults');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY,
  defaults_version INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Each user's own buckets. Fully editable.
CREATE TABLE IF NOT EXISTS categories (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  key         TEXT,                 -- stable id for default categories ('grocery'...), NULL for user-made ones
  name        TEXT NOT NULL,
  icon        TEXT,
  color       TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_fallback INTEGER NOT NULL DEFAULT 0,  -- the "Other" bucket; can be renamed but not deleted
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS categories_user_name ON categories(user_id, name COLLATE NOCASE);

-- Plaid category code -> this user's category.
CREATE TABLE IF NOT EXISTS category_mappings (
  user_id     INTEGER NOT NULL REFERENCES users(id),
  plaid_code  TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  PRIMARY KEY (user_id, plaid_code)
);

-- "Always put this merchant in this category", created when a user fixes a transaction.
CREATE TABLE IF NOT EXISTS merchant_rules (
  user_id      INTEGER NOT NULL REFERENCES users(id),
  merchant_key TEXT NOT NULL,
  category_id  INTEGER NOT NULL REFERENCES categories(id),
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, merchant_key)
);

-- One row per bank connection.
CREATE TABLE IF NOT EXISTS plaid_items (
  id               INTEGER PRIMARY KEY,
  user_id          INTEGER NOT NULL REFERENCES users(id),
  item_id          TEXT NOT NULL UNIQUE,
  access_token     TEXT NOT NULL,     -- secret! never send this to the phone app
  institution_name TEXT,
  cursor           TEXT,              -- where /transactions/sync left off
  last_synced_at   TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS accounts (
  account_id  TEXT PRIMARY KEY,       -- Plaid's account_id
  user_id     INTEGER NOT NULL REFERENCES users(id),
  item_id     TEXT NOT NULL,
  name        TEXT,
  official_name TEXT,
  mask        TEXT,
  type        TEXT,
  subtype     TEXT,
  currency    TEXT
);

CREATE TABLE IF NOT EXISTS transactions (
  id                   INTEGER PRIMARY KEY,
  user_id              INTEGER NOT NULL REFERENCES users(id),
  source               TEXT NOT NULL CHECK (source IN ('plaid', 'manual')),
  plaid_transaction_id TEXT UNIQUE,
  account_id           TEXT,
  date                 TEXT NOT NULL,     -- YYYY-MM-DD, used for monthly totals
  amount_cents         INTEGER NOT NULL,  -- positive = money out (spending), negative = money in (refund)
  currency             TEXT NOT NULL DEFAULT 'CAD',
  description          TEXT,              -- raw bank text, or what the user typed for cash
  merchant_name        TEXT,              -- cleaned name from Plaid
  merchant_key         TEXT,              -- normalized merchant, used for rules + subscriptions
  logo_url             TEXT,
  payment_method       TEXT,              -- 'card', 'cash', 'other' (manual entries)

  -- What Plaid said (always kept, so we can re-sort if the user changes categories)
  plaid_primary        TEXT,
  plaid_detailed       TEXT,
  plaid_confidence     TEXT,
  hint_code            TEXT,              -- set when a merchant hint corrected Plaid

  -- What the app decided
  category_id          INTEGER REFERENCES categories(id),
  category_source      TEXT,  -- 'user' | 'rule' | 'ai' | 'hint' | 'mapping' | 'fallback'
  needs_review         INTEGER NOT NULL DEFAULT 0,  -- low-confidence guess the user should check
  excluded             INTEGER NOT NULL DEFAULT 0,  -- transfers/card payments: not counted as spending
  custom_label         TEXT,              -- the user's own name for it, e.g. "Mom's birthday gift"
  excluded_reason      TEXT,  -- 'transfer' | 'income' | 'money_in' | 'not_a_spending_account' | 'duplicate' | 'user'
  excluded_source      TEXT,  -- 'auto' | 'user' | 'match' (same purchase already came from the bank)
  pending              INTEGER NOT NULL DEFAULT 0,
  note                 TEXT,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at           TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS tx_user_date ON transactions(user_id, date);
CREATE INDEX IF NOT EXISTS tx_user_merchant ON transactions(user_id, merchant_key);

-- Recurring charges. 'suggested' ones are re-detected on every check;
-- 'confirmed' and 'dismissed' are the user's decision and are remembered.
CREATE TABLE IF NOT EXISTS subscriptions (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id),
  merchant_key  TEXT NOT NULL,
  display_name  TEXT,
  amount_cents  INTEGER,
  currency      TEXT,
  frequency     TEXT,      -- 'weekly' | 'biweekly' | 'monthly' | 'yearly'
  last_date     TEXT,
  next_date     TEXT,
  occurrences   INTEGER,
  status        TEXT NOT NULL DEFAULT 'suggested' CHECK (status IN ('suggested', 'confirmed', 'dismissed')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (user_id, merchant_key)
);

-- Remembers AI answers per merchant so the same merchant is never asked about twice.
CREATE TABLE IF NOT EXISTS ai_merchant_cache (
  user_id      INTEGER NOT NULL,
  merchant_key TEXT NOT NULL,
  category_id  INTEGER NOT NULL,
  confidence   REAL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, merchant_key)
);

-- One row per uploaded bank file, so an upload can be undone.
CREATE TABLE IF NOT EXISTS imports (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  filename    TEXT,
  added       INTEGER NOT NULL DEFAULT 0,
  first_date  TEXT,
  last_date   TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Bills that repeat (rent, phone...). The app adds each one on its day.
CREATE TABLE IF NOT EXISTS recurring_bills (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  name         TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  category_id  INTEGER REFERENCES categories(id),   -- NULL = let the app pick
  frequency    TEXT NOT NULL CHECK (frequency IN ('weekly', 'biweekly', 'monthly', 'yearly')),
  start_date   TEXT NOT NULL,                       -- every due date is counted from here
  next_index   INTEGER NOT NULL DEFAULT 0,          -- how many due dates have been handled
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

-- What the phone sent lately and what the app did with it, to help when something doesn't show up.
CREATE TABLE IF NOT EXISTS phone_log (
  id             INTEGER PRIMARY KEY,
  user_id        INTEGER NOT NULL REFERENCES users(id),
  outcome        TEXT NOT NULL,        -- 'added' | 'duplicate' | 'skipped'
  detail         TEXT,
  transaction_id INTEGER,
  kind           TEXT,                 -- 'tap' (Apple Pay) | 'notification'
  fingerprint    TEXT,
  created_ms     INTEGER NOT NULL
);
`;

// Test-bank data and real-bank data live in separate files, so fake transactions
// never end up in your real totals (and vice versa).
function defaultDbFile() {
  const real = (process.env.PLAID_ENV || 'sandbox').toLowerCase() === 'production';
  return path.join(__dirname, '..', 'data', real ? 'app-production.db' : 'app.db');
}

function openDb(file = process.env.DB_FILE || defaultDbFile()) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

// Add columns that newer versions of the app need to databases made by older versions.
function migrate(db) {
  const has = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
  if (!has('transactions', 'excluded_reason')) db.exec('ALTER TABLE transactions ADD COLUMN excluded_reason TEXT');
  if (!has('transactions', 'custom_label')) db.exec('ALTER TABLE transactions ADD COLUMN custom_label TEXT');
  // Where an entry that didn't come from Plaid came from: NULL = typed in, 'phone', 'statement' or 'bill'
  if (!has('transactions', 'origin')) db.exec('ALTER TABLE transactions ADD COLUMN origin TEXT');
  if (!has('transactions', 'import_id')) db.exec('ALTER TABLE transactions ADD COLUMN import_id INTEGER');
  if (!has('users', 'phone_key')) db.exec('ALTER TABLE users ADD COLUMN phone_key TEXT');
  if (!has('users', 'name')) db.exec('ALTER TABLE users ADD COLUMN name TEXT');
  if (!has('users', 'defaults_version')) db.exec('ALTER TABLE users ADD COLUMN defaults_version INTEGER NOT NULL DEFAULT 1');
}

// Run several statements as one all-or-nothing unit.
function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Make sure a user exists and has their starting categories + mapping.
function ensureUser(db, userId) {
  const existing = db.prepare('SELECT id, defaults_version FROM users WHERE id = ?').get(userId);
  if (existing) {
    if (existing.defaults_version < DEFAULTS_VERSION) upgradeDefaults(db, userId, existing.defaults_version);
    return;
  }
  transaction(db, () => {
    db.prepare('INSERT INTO users (id, defaults_version) VALUES (?, ?)').run(userId, DEFAULTS_VERSION);
    const insertCat = db.prepare(
      'INSERT INTO categories (user_id, key, name, icon, color, sort_order, is_fallback) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const idByKey = {};
    DEFAULT_CATEGORIES.forEach((c, i) => {
      const r = insertCat.run(userId, c.key, c.name, c.icon, c.color, i, c.key === 'other' ? 1 : 0);
      idByKey[c.key] = Number(r.lastInsertRowid);
    });
    const insertMap = db.prepare('INSERT INTO category_mappings (user_id, plaid_code, category_id) VALUES (?, ?, ?)');
    for (const [code, key] of Object.entries(DEFAULT_MAPPING)) {
      insertMap.run(userId, code, idByKey[key]);
    }
  });
}

// Give an existing user the newer starting setup, once. Anything they already
// changed themselves is left alone, and categories they deleted aren't brought back.
function upgradeDefaults(db, userId, fromVersion) {
  transaction(db, () => {
    if (fromVersion < 2) {
      // v2: new Utilities category
      let utilities = db.prepare(`SELECT id FROM categories WHERE user_id = ? AND key = 'utilities'`).get(userId);
      if (!utilities) {
        const def = DEFAULT_CATEGORIES.find(c => c.key === 'utilities');
        const taken = db.prepare('SELECT 1 FROM categories WHERE user_id = ? AND name = ? COLLATE NOCASE').get(userId, def.name);
        const other = db.prepare('SELECT id, sort_order FROM categories WHERE user_id = ? AND is_fallback = 1').get(userId);
        const order = other ? other.sort_order : 99;
        const r = db.prepare('INSERT INTO categories (user_id, key, name, icon, color, sort_order) VALUES (?, ?, ?, ?, ?, ?)')
          .run(userId, def.key, taken ? `${def.name} (new)` : def.name, def.icon, def.color, order);
        if (other) db.prepare('UPDATE categories SET sort_order = sort_order + 1 WHERE id = ?').run(other.id);
        utilities = { id: Number(r.lastInsertRowid) };
      }
      // New mappings, only where the user has no mapping of their own for that code
      for (const code of ['RENT_AND_UTILITIES', 'LOAN_PAYMENTS', 'GENERAL_SERVICES_INSURANCE']) {
        db.prepare('INSERT OR IGNORE INTO category_mappings (user_id, plaid_code, category_id) VALUES (?, ?, ?)')
          .run(userId, code, utilities.id);
      }
      // Phone + internet moved from Subscriptions to Utilities, unless the user had re-pointed them
      const subs = db.prepare(`SELECT id FROM categories WHERE user_id = ? AND key = 'subscriptions'`).get(userId);
      for (const code of ['RENT_AND_UTILITIES_TELEPHONE', 'RENT_AND_UTILITIES_INTERNET_AND_CABLE']) {
        const m = db.prepare('SELECT category_id FROM category_mappings WHERE user_id = ? AND plaid_code = ?').get(userId, code);
        if (!m || (subs && m.category_id === subs.id)) {
          db.prepare(`INSERT INTO category_mappings (user_id, plaid_code, category_id) VALUES (?, ?, ?)
            ON CONFLICT(user_id, plaid_code) DO UPDATE SET category_id = excluded.category_id`).run(userId, code, utilities.id);
        }
      }
    }
    db.prepare('UPDATE users SET defaults_version = ? WHERE id = ?').run(DEFAULTS_VERSION, userId);
  });
}

module.exports = { openDb, ensureUser, transaction, defaultDbFile };
