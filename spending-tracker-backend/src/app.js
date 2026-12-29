// All the API routes the phone app will call.

const express = require('express');
const cors = require('cors');
const { PlaidError } = require('plaid');
const { ensureUser, transaction } = require('./db');
const { makeCategorizer, recategorizeAll, merchantKey, labelFor } = require('./categorize');
const plaidApi = require('./plaid');
const { refreshSubscriptions } = require('./subscriptions');
const { categorizeWithAI } = require('./ai');
const { planImport, runImport } = require('./imports');
const { StatementError } = require('./statement-parser');
const { addDueBills, dueDate } = require('./bills');
const phone = require('./phone-log');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const MONTH_RE = /^\d{4}-\d{2}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function currentMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
function previousMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
function toCents(value, field = 'amount') {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) {
    throw new HttpError(400, `${field} must be a number`);
  }
  return Math.round(n * 100);
}
const dollars = cents => Math.round(cents) / 100;

function createApp({ db, plaid = null, userId = 1 }) {
  ensureUser(db, userId);
  // Re-apply the sorting rules on every start, so rule changes in a new version reach old data.
  recategorizeAll(db, userId);
  const app = express();
  app.use(cors());
  app.use('/api/imports', express.json({ limit: '15mb' })); // statement files are bigger than normal requests
  app.use(express.json());

  // No login yet. The app says which profile it's using with an "X-Profile" header
  // (1 = the first profile). This keeps you and a friend separate while testing on your
  // own Mac, but it is NOT security: anyone who can reach the server can pick any profile.
  // Real accounts with login replace this before anyone else uses the app.
  const readyProfiles = new Set([userId]);
  app.use((req, _res, next) => {
    const asked = Number.parseInt(req.get('X-Profile'), 10);
    const known = Number.isInteger(asked) && asked > 0 && db.prepare('SELECT 1 FROM users WHERE id = ?').get(asked);
    req.userId = known ? asked : userId;
    if (!readyProfiles.has(req.userId)) { ensureUser(db, req.userId); readyProfiles.add(req.userId); }
    next();
  });

  const needPlaid = () => {
    if (!plaid) throw new HttpError(500, 'Plaid is not configured. Check PLAID_CLIENT_ID and PLAID_SECRET in .env');
    return plaid;
  };
  const getCategory = (uid, id) => {
    const c = db.prepare('SELECT * FROM categories WHERE id = ? AND user_id = ?').get(Number(id), uid);
    if (!c) throw new HttpError(400, `Category ${id} doesn't exist`);
    return c;
  };
  const getTx = (uid, id) => {
    const t = db.prepare('SELECT * FROM transactions WHERE id = ? AND user_id = ?').get(Number(id), uid);
    if (!t) throw new HttpError(404, 'Transaction not found');
    return t;
  };

  function shapeTx(t, catById) {
    const c = catById.get(t.category_id);
    const a = t.account_id ? accountById.get(t.account_id) : null;
    return {
      id: t.id,
      date: t.date,
      amount: dollars(t.amount_cents),
      currency: t.currency,
      label: labelFor(t),               // what to show: "No Frills", "Car payment", "London Hydro"...
      merchant: t.merchant_name || t.description,
      description: t.description,
      logo_url: t.logo_url,
      category: c ? { id: c.id, name: c.name, icon: c.icon, color: c.color } : null,
      category_source: t.category_source,
      needs_review: !!t.needs_review,
      excluded: !!t.excluded,
      excluded_reason: t.excluded ? t.excluded_reason : null,
      pending: !!t.pending,
      source: t.source,
      origin: t.origin || null,         // 'phone' | 'statement' | 'bill', or null
      payment_method: t.payment_method,
      account: a ? { id: a.account_id, name: a.name, mask: a.mask, type: a.type, subtype: a.subtype } : null,
      note: t.note,
      plaid_category: t.plaid_detailed,
      plaid_confidence: t.plaid_confidence,
    };
  }
  const accountById = new Map();
  const loadAccounts = uid => {
    accountById.clear();
    for (const a of db.prepare('SELECT * FROM accounts WHERE user_id = ?').all(uid)) accountById.set(a.account_id, a);
  };
  const categoryMap = uid => (loadAccounts(uid), new Map(db.prepare('SELECT * FROM categories WHERE user_id = ?').all(uid).map(c => [c.id, c])));

  const plaidEnv = (process.env.PLAID_ENV || 'sandbox').toLowerCase();
  app.get('/health', (_req, res) => res.json({ ok: true, plaid_env: plaidEnv, plaid_configured: !!plaid }));

  // ---------- Profiles (separate people sharing this server while testing) ----------

  const nameOf = u => u.name || (u.id === userId ? 'Me' : `Profile ${u.id}`);
  app.get('/api/profiles', (_req, res) => {
    res.json(db.prepare('SELECT id, name FROM users ORDER BY id').all().map(u => ({ id: u.id, name: nameOf(u) })));
  });

  app.post('/api/profiles', (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, 'name is required');
    const id = db.prepare('SELECT COALESCE(MAX(id), 0) + 1 AS id FROM users').get().id;
    ensureUser(db, id); // gives them the starting categories
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id);
    readyProfiles.add(id);
    res.status(201).json({ id, name });
  });

  app.patch('/api/profiles/:id', (req, res) => {
    const id = Number(req.params.id);
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, 'name is required');
    const r = db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, id);
    if (!r.changes) throw new HttpError(404, 'Profile not found');
    res.json({ id, name });
  });

  // ---------- Connecting banks ----------

  app.post('/api/plaid/link-token', async (req, res) => {
    res.json(await plaidApi.createLinkToken(needPlaid(), req.userId));
  });

  app.post('/api/plaid/exchange', async (req, res) => {
    const { public_token, institution_name } = req.body || {};
    if (!public_token) throw new HttpError(400, 'public_token is required');
    const item = await plaidApi.exchangePublicToken(db, needPlaid(), req.userId, public_token, institution_name);
    const sync = await plaidApi.syncItem(db, plaid, item);
    res.json({ item_id: item.item_id, institution: item.institution_name, sync });
  });

  // Sandbox shortcut: connect the fake bank without any app UI.
  app.post('/api/plaid/sandbox-connect', async (req, res) => {
    if ((process.env.PLAID_ENV || 'sandbox') !== 'sandbox') throw new HttpError(403, 'Only available in sandbox');
    const item = await plaidApi.sandboxConnect(db, needPlaid(), req.userId, req.body?.username);
    const sync = await plaidApi.syncItem(db, plaid, item);
    res.json({ item_id: item.item_id, institution: item.institution_name, sync });
  });

  app.post('/api/sync', async (req, res) => {
    res.json({ results: await plaidApi.syncAllForUser(db, needPlaid(), req.userId) });
  });

  app.get('/api/accounts', (req, res) => {
    res.json(db.prepare(`
      SELECT a.account_id, a.name, a.official_name, a.mask, a.type, a.subtype, a.currency, i.institution_name
      FROM accounts a JOIN plaid_items i ON i.item_id = a.item_id WHERE a.user_id = ?`).all(req.userId));
  });

  // ---------- Uploading a statement ----------

  const fileFrom = body => {
    if (!body?.content_base64) throw new HttpError(400, 'content_base64 is required');
    return Buffer.from(String(body.content_base64), 'base64');
  };

  // Look at a file without saving anything.
  app.post('/api/imports/preview', (req, res) => {
    addDueBills(db, req.userId);
    const { txs, warnings, bank } = planImport(db, req.userId, fileFrom(req.body), { flip: !!req.body.flip });
    const cats = categoryMap(req.userId);
    res.json({
      bank, warnings,
      rows: txs.map(t => {
        const c = cats.get(t.category_id);
        return {
          index: t.index, date: t.date, amount: dollars(t.amount_cents), currency: t.currency, label: labelFor(t),
          description: t.description, category: c ? { id: c.id, name: c.name, icon: c.icon, color: c.color } : null,
          needs_review: !!t.needs_review, excluded_reason: t.excluded_reason, duplicate: t.duplicate || null,
        };
      }),
    });
  });

  app.post('/api/imports', (req, res) => {
    const b = req.body || {};
    const list = v => (Array.isArray(v) ? v : []);
    res.status(201).json(runImport(db, req.userId, fileFrom(b), {
      filename: b.filename, flip: !!b.flip, skip: list(b.skip), include: list(b.include),
    }));
  });

  app.get('/api/imports', (req, res) => {
    res.json(db.prepare(`SELECT i.id, i.filename, i.first_date, i.last_date, i.created_at,
        (SELECT COUNT(*) FROM transactions t WHERE t.import_id = i.id) AS count
      FROM imports i WHERE i.user_id = ? ORDER BY i.id DESC`).all(req.userId));
  });

  // Undo an upload: removes only what that file added.
  app.delete('/api/imports/:id', (req, res) => {
    const i = db.prepare('SELECT id FROM imports WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.userId);
    if (!i) throw new HttpError(404, 'Upload not found');
    const removed = transaction(db, () => {
      const r = db.prepare('DELETE FROM transactions WHERE import_id = ? AND user_id = ?').run(i.id, req.userId);
      db.prepare('DELETE FROM imports WHERE id = ?').run(i.id);
      return Number(r.changes);
    });
    recategorizeAll(db, req.userId);
    res.json({ removed });
  });

  // ---------- Purchases logged by the phone (Shortcuts app) ----------

  const phoneInfo = req => {
    const host = phone.lanAddress();
    return {
      path: `/log/${phone.phoneKey(db, req.userId)}`,
      url: host ? `http://${host}:${req.socket.localPort}/log/${phone.phoneKey(db, req.userId)}` : null,
      recent: db.prepare('SELECT id, outcome, detail, kind, created_ms FROM phone_log WHERE user_id = ? ORDER BY id DESC LIMIT 10').all(req.userId),
    };
  };
  app.get('/api/phone-log', (req, res) => res.json(phoneInfo(req)));
  app.post('/api/phone-log/reset', (req, res) => { phone.resetPhoneKey(db, req.userId); res.json(phoneInfo(req)); });

  // The secret address the Shortcut sends to. Opening it in a browser just says it works.
  app.get('/log/:key', (req, res) => {
    const u = phone.userForKey(db, req.params.key);
    if (!u) throw new HttpError(404, 'This address isn\'t valid any more. Copy the new one from the app.');
    res.type('text/plain').send('It works! Your phone can reach Spending Tracker. Now finish the Shortcut in the Shortcuts app.');
  });
  app.post('/log/:key', express.urlencoded({ extended: false }), (req, res) => {
    const u = phone.userForKey(db, req.params.key);
    if (!u) throw new HttpError(404, 'This address isn\'t valid any more. Copy the new one from the app.');
    ensureUser(db, u.id);
    res.json(phone.logPhonePurchase(db, u.id, req.body || {}));
  });

  // ---------- Repeating bills ----------

  const shapeBill = b => ({
    id: b.id, name: b.name, amount: dollars(b.amount_cents), category_id: b.category_id, frequency: b.frequency,
    start_date: b.start_date, next_date: dueDate(b, b.next_index),
  });
  const getBill = (uid, id) => {
    const b = db.prepare('SELECT * FROM recurring_bills WHERE id = ? AND user_id = ?').get(Number(id), uid);
    if (!b) throw new HttpError(404, 'Bill not found');
    return b;
  };
  const readBill = (uid, b) => {
    const name = String(b.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'Give the bill a name');
    const amount_cents = toCents(b.amount);
    if (amount_cents <= 0) throw new HttpError(400, 'The amount must be more than zero');
    if (!['weekly', 'biweekly', 'monthly', 'yearly'].includes(b.frequency)) throw new HttpError(400, 'Pick how often it repeats');
    const date = String(b.next_date || '');
    if (!DATE_RE.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) {
      throw new HttpError(400, 'The date must look like 2026-12-01');
    }
    const oldest = new Date(Date.now() - 366 * 864e5).toISOString().slice(0, 10);
    if (date < oldest) throw new HttpError(400, 'The date can be at most a year ago');
    if (b.category_id != null) getCategory(uid, b.category_id);
    return { name, amount_cents, frequency: b.frequency, date, category_id: b.category_id ?? null };
  };

  app.get('/api/bills', (req, res) => {
    addDueBills(db, req.userId);
    res.json(db.prepare('SELECT * FROM recurring_bills WHERE user_id = ?').all(req.userId).map(shapeBill)
      .sort((a, b) => a.next_date.localeCompare(b.next_date)));
  });

  app.post('/api/bills', (req, res) => {
    const b = readBill(req.userId, req.body || {});
    const r = db.prepare('INSERT INTO recurring_bills (user_id, name, amount_cents, category_id, frequency, start_date) VALUES (?, ?, ?, ?, ?, ?)')
      .run(req.userId, b.name, b.amount_cents, b.category_id, b.frequency, b.date);
    addDueBills(db, req.userId);
    res.status(201).json(shapeBill(getBill(req.userId, r.lastInsertRowid)));
  });

  // Changes only affect future ones. Bills already added stay as they were.
  app.patch('/api/bills/:id', (req, res) => {
    const old = getBill(req.userId, req.params.id);
    const now = shapeBill(old);
    const b = readBill(req.userId, { ...now, ...req.body });
    const sameSchedule = b.date === now.next_date && b.frequency === old.frequency;
    db.prepare('UPDATE recurring_bills SET name = ?, amount_cents = ?, category_id = ?, frequency = ?, start_date = ?, next_index = ? WHERE id = ?')
      .run(b.name, b.amount_cents, b.category_id, b.frequency, sameSchedule ? old.start_date : b.date, sameSchedule ? old.next_index : 0, old.id);
    addDueBills(db, req.userId);
    res.json(shapeBill(getBill(req.userId, old.id)));
  });

  app.delete('/api/bills/:id', (req, res) => {
    db.prepare('DELETE FROM recurring_bills WHERE id = ?').run(getBill(req.userId, req.params.id).id);
    res.status(204).end();
  });

  // ---------- Transactions ----------

  app.get('/api/transactions', (req, res) => {
    addDueBills(db, req.userId);
    const { month, category_id, needs_review, include_excluded } = req.query;
    const where = ['user_id = ?'];
    const params = [req.userId];
    if (month) {
      if (!MONTH_RE.test(month)) throw new HttpError(400, 'month must look like 2026-11');
      where.push('date LIKE ?'); params.push(`${month}-%`);
    }
    if (category_id) { where.push('category_id = ?'); params.push(Number(category_id)); }
    if (needs_review === '1' || needs_review === 'true') where.push('needs_review = 1');
    if (!(include_excluded === '1' || include_excluded === 'true')) where.push('excluded = 0');
    const rows = db.prepare(`SELECT * FROM transactions WHERE ${where.join(' AND ')} ORDER BY date DESC, id DESC`).all(...params);
    const cats = categoryMap(req.userId);
    res.json(rows.map(t => shapeTx(t, cats)));
  });

  // Log a cash (or any other) expense by hand.
  app.post('/api/transactions', (req, res) => {
    const b = req.body || {};
    const date = b.date || new Date().toLocaleDateString('en-CA'); // today, in your time zone
    if (!DATE_RE.test(date)) throw new HttpError(400, 'date must look like 2026-11-23');
    const amount_cents = toCents(b.amount);
    const description = String(b.description || b.merchant || '').trim();
    if (!description) throw new HttpError(400, 'description is required (e.g. "Coffee")');
    const payment_method = ['cash', 'card', 'other'].includes(b.payment_method) ? b.payment_method : 'cash';

    const base = {
      source: 'manual', merchant_name: description, description, merchant_key: merchantKey(description, null),
      plaid_primary: null, plaid_detailed: null, plaid_confidence: null,
    };
    let cat;
    if (b.category_id) {
      getCategory(req.userId, b.category_id);
      cat = { category_id: Number(b.category_id), category_source: 'user', needs_review: 0, hint_code: null };
    } else {
      cat = makeCategorizer(db, req.userId).decideCategory(base);
    }
    const r = db.prepare(`
      INSERT INTO transactions (user_id, source, date, amount_cents, currency, description, merchant_name,
        merchant_key, payment_method, hint_code, category_id, category_source, needs_review, note)
      VALUES (?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      req.userId, date, amount_cents, b.currency || 'CAD', description, description, base.merchant_key,
      payment_method, cat.hint_code, cat.category_id, cat.category_source, cat.needs_review, b.note ?? null);
    res.status(201).json(shapeTx(getTx(req.userId, r.lastInsertRowid), categoryMap(req.userId)));
  });

  // Fix a transaction: change category (optionally for every future one from this merchant),
  // mark it as not-spending, add a note, or edit a manual entry.
  app.patch('/api/transactions/:id', (req, res) => {
    const t = getTx(req.userId, req.params.id);
    const b = req.body || {};
    transaction(db, () => {
      if (b.reset_category) {
        db.prepare(`UPDATE transactions SET category_source = NULL WHERE id = ?`).run(t.id);
      } else if (b.category_id !== undefined) {
        getCategory(req.userId, b.category_id);
        db.prepare(`UPDATE transactions SET category_id = ?, category_source = 'user', needs_review = 0,
          updated_at = datetime('now') WHERE id = ?`).run(Number(b.category_id), t.id);
        if (b.remember_merchant && t.merchant_key) {
          db.prepare(`INSERT INTO merchant_rules (user_id, merchant_key, category_id) VALUES (?, ?, ?)
            ON CONFLICT(user_id, merchant_key) DO UPDATE SET category_id = excluded.category_id`)
            .run(req.userId, t.merchant_key, Number(b.category_id));
        }
      }
      if (b.excluded !== undefined) {
        db.prepare(`UPDATE transactions SET excluded = ?, excluded_source = 'user', excluded_reason = 'user',
          needs_review = CASE WHEN ? = 1 THEN 0 ELSE needs_review END WHERE id = ?`)
          .run(b.excluded ? 1 : 0, b.excluded ? 1 : 0, t.id);
      }
      if (b.note !== undefined) db.prepare('UPDATE transactions SET note = ? WHERE id = ?').run(b.note, t.id);
      if (b.label !== undefined) {
        const label = b.label === null ? null : String(b.label).trim() || null; // empty = back to automatic
        db.prepare('UPDATE transactions SET custom_label = ? WHERE id = ?').run(label, t.id);
      }
      // Statement lines keep the bank's date, amount and text, so uploading the same dates again still spots them.
      if (t.source === 'manual' && t.origin !== 'statement') {
        if (b.date !== undefined) {
          if (!DATE_RE.test(b.date)) throw new HttpError(400, 'date must look like 2026-11-23');
          db.prepare('UPDATE transactions SET date = ? WHERE id = ?').run(b.date, t.id);
        }
        if (b.amount !== undefined) db.prepare('UPDATE transactions SET amount_cents = ? WHERE id = ?').run(toCents(b.amount), t.id);
        if (b.description !== undefined) {
          const d = String(b.description).trim();
          if (!d) throw new HttpError(400, 'description cannot be empty');
          db.prepare('UPDATE transactions SET description = ?, merchant_name = ?, merchant_key = ? WHERE id = ?')
            .run(d, d, merchantKey(d, null), t.id);
        }
      }
      if (b.reset_category || b.remember_merchant || b.excluded !== undefined) recategorizeAll(db, req.userId);
    });
    res.json(shapeTx(getTx(req.userId, t.id), categoryMap(req.userId)));
  });

  app.delete('/api/transactions/:id', (req, res) => {
    const t = getTx(req.userId, req.params.id);
    if (t.source !== 'manual') throw new HttpError(400, 'Bank transactions can\'t be deleted. Mark them excluded instead.');
    db.prepare('DELETE FROM transactions WHERE id = ?').run(t.id);
    res.status(204).end();
  });

  // ---------- Monthly summary (the dashboard) ----------

  app.get('/api/summary', (req, res) => {
    addDueBills(db, req.userId);
    const month = req.query.month || currentMonth();
    if (!MONTH_RE.test(month)) throw new HttpError(400, 'month must look like 2026-11');
    const prev = previousMonth(month);
    const totals = m => new Map(db.prepare(`
      SELECT category_id, SUM(amount_cents) AS cents, COUNT(*) AS n FROM transactions
      WHERE user_id = ? AND excluded = 0 AND date LIKE ? GROUP BY category_id`).all(req.userId, `${m}-%`)
      .map(r => [r.category_id, r]));
    const now = totals(month);
    const before = totals(prev);
    // Where the money went inside each category: "Grocery: No Frills $30, Metro $15"
    const breakdown = new Map();
    for (const t of db.prepare('SELECT * FROM transactions WHERE user_id = ? AND excluded = 0 AND date LIKE ?').all(req.userId, `${month}-%`)) {
      const label = labelFor(t);
      if (!breakdown.has(t.category_id)) breakdown.set(t.category_id, new Map());
      const byLabel = breakdown.get(t.category_id);
      const row = byLabel.get(label) || { name: label, cents: 0, count: 0 };
      row.cents += t.amount_cents; row.count++;
      byLabel.set(label, row);
    }
    const MAX_PLACES = 8;
    const cats = db.prepare('SELECT * FROM categories WHERE user_id = ? ORDER BY sort_order, id').all(req.userId);
    const categories = cats.map(c => {
      const places = [...(breakdown.get(c.id)?.values() || [])].sort((a, b) => b.cents - a.cents);
      return {
        id: c.id, name: c.name, icon: c.icon, color: c.color,
        total: dollars(now.get(c.id)?.cents || 0),
        count: now.get(c.id)?.n || 0,
        last_month_total: dollars(before.get(c.id)?.cents || 0),
        places: places.slice(0, MAX_PLACES).map(p => ({ name: p.name, total: dollars(p.cents), count: p.count })),
        more_places: Math.max(0, places.length - MAX_PLACES),
      };
    });
    const sum = m => [...m.values()].reduce((s, r) => s + r.cents, 0);
    const extra = db.prepare(`
      SELECT SUM(needs_review) AS review, GROUP_CONCAT(DISTINCT currency) AS currencies
      FROM transactions WHERE user_id = ? AND excluded = 0 AND date LIKE ?`).get(req.userId, `${month}-%`);
    const subs = db.prepare(`SELECT amount_cents, frequency FROM subscriptions WHERE user_id = ? AND status = 'confirmed'`).all(req.userId);
    const bills = db.prepare('SELECT amount_cents, frequency FROM recurring_bills WHERE user_id = ?').all(req.userId);
    const perMonth = { weekly: 52 / 12, biweekly: 26 / 12, monthly: 1, yearly: 1 / 12 };
    res.json({
      month,
      total_spent: dollars(sum(now)),
      last_month_total: dollars(sum(before)),
      currencies: extra.currencies ? extra.currencies.split(',') : [],
      needs_review_count: extra.review || 0,
      categories,
      subscriptions: {
        confirmed_count: subs.length + bills.length,
        estimated_monthly_cost: dollars([...subs, ...bills].reduce((s, x) => s + x.amount_cents * (perMonth[x.frequency] || 1), 0)),
      },
    });
  });

  // ---------- Categories (users can change all of these) ----------

  app.get('/api/categories', (req, res) => {
    res.json(db.prepare('SELECT id, key, name, icon, color, sort_order, is_fallback FROM categories WHERE user_id = ? ORDER BY sort_order, id').all(req.userId));
  });

  app.post('/api/categories', (req, res) => {
    const { name, icon = '🏷️', color = '#64748B' } = req.body || {};
    if (!name || !String(name).trim()) throw new HttpError(400, 'name is required');
    const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order), -1) AS m FROM categories WHERE user_id = ?').get(req.userId).m;
    try {
      const r = db.prepare('INSERT INTO categories (user_id, name, icon, color, sort_order) VALUES (?, ?, ?, ?, ?)')
        .run(req.userId, String(name).trim(), icon, color, maxOrder + 1);
      res.status(201).json(getCategory(req.userId, r.lastInsertRowid));
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, `You already have a category called "${name}"`);
      throw e;
    }
  });

  app.patch('/api/categories/:id', (req, res) => {
    const c = getCategory(req.userId, req.params.id);
    const b = req.body || {};
    try {
      db.prepare('UPDATE categories SET name = ?, icon = ?, color = ?, sort_order = ? WHERE id = ?').run(
        b.name !== undefined ? String(b.name).trim() || c.name : c.name,
        b.icon ?? c.icon, b.color ?? c.color, b.sort_order ?? c.sort_order, c.id);
    } catch (e) {
      if (/UNIQUE/.test(e.message)) throw new HttpError(409, `You already have a category called "${b.name}"`);
      throw e;
    }
    res.json(getCategory(req.userId, c.id));
  });

  // Delete a category. Its transactions, rules and mappings move to ?move_to=<id> (default: Other).
  app.delete('/api/categories/:id', (req, res) => {
    const c = getCategory(req.userId, req.params.id);
    if (c.is_fallback) throw new HttpError(400, `"${c.name}" is the catch-all category and can't be deleted (you can rename it).`);
    const target = req.query.move_to
      ? getCategory(req.userId, req.query.move_to)
      : db.prepare('SELECT * FROM categories WHERE user_id = ? AND is_fallback = 1').get(req.userId);
    if (target.id === c.id) throw new HttpError(400, 'move_to must be a different category');
    transaction(db, () => {
      db.prepare('UPDATE transactions SET category_id = ? WHERE category_id = ?').run(target.id, c.id);
      db.prepare('UPDATE merchant_rules SET category_id = ? WHERE category_id = ?').run(target.id, c.id);
      db.prepare('UPDATE category_mappings SET category_id = ? WHERE category_id = ?').run(target.id, c.id);
      db.prepare('UPDATE recurring_bills SET category_id = ? WHERE category_id = ?').run(target.id, c.id);
      db.prepare('UPDATE ai_merchant_cache SET category_id = ? WHERE category_id = ?').run(target.id, c.id);
      db.prepare('DELETE FROM categories WHERE id = ?').run(c.id);
    });
    res.json({ deleted: c.id, moved_to: target.id });
  });

  // ---------- Plaid mapping: which Plaid category goes in which bucket ----------

  app.get('/api/mappings', (req, res) => {
    res.json(db.prepare(`
      SELECT m.plaid_code, m.category_id, c.name AS category_name FROM category_mappings m
      JOIN categories c ON c.id = m.category_id WHERE m.user_id = ? ORDER BY m.plaid_code`).all(req.userId));
  });

  app.put('/api/mappings/:plaid_code', (req, res) => {
    const code = String(req.params.plaid_code).toUpperCase();
    if (!/^[A-Z_]+$/.test(code)) throw new HttpError(400, 'Invalid Plaid category code');
    const c = getCategory(req.userId, req.body?.category_id);
    db.prepare(`INSERT INTO category_mappings (user_id, plaid_code, category_id) VALUES (?, ?, ?)
      ON CONFLICT(user_id, plaid_code) DO UPDATE SET category_id = excluded.category_id`).run(req.userId, code, c.id);
    const updated = recategorizeAll(db, req.userId);
    res.json({ plaid_code: code, category_id: c.id, transactions_updated: updated });
  });

  app.delete('/api/mappings/:plaid_code', (req, res) => {
    db.prepare('DELETE FROM category_mappings WHERE user_id = ? AND plaid_code = ?')
      .run(req.userId, String(req.params.plaid_code).toUpperCase());
    res.json({ transactions_updated: recategorizeAll(db, req.userId) });
  });

  // ---------- Merchant rules ("always put Shoppers in Shopping") ----------

  app.get('/api/merchant-rules', (req, res) => {
    res.json(db.prepare(`
      SELECT r.merchant_key, r.category_id, c.name AS category_name, r.created_at FROM merchant_rules r
      JOIN categories c ON c.id = r.category_id WHERE r.user_id = ? ORDER BY r.created_at DESC`).all(req.userId));
  });

  app.delete('/api/merchant-rules/:merchant_key', (req, res) => {
    db.prepare('DELETE FROM merchant_rules WHERE user_id = ? AND merchant_key = ?').run(req.userId, req.params.merchant_key);
    res.json({ transactions_updated: recategorizeAll(db, req.userId) });
  });

  // ---------- Subscriptions / recurring payments ----------

  const shapeSub = s => ({
    id: s.id, name: s.display_name, amount: dollars(s.amount_cents), currency: s.currency, frequency: s.frequency,
    last_date: s.last_date, next_date: s.next_date, occurrences: s.occurrences, status: s.status,
    confidence: s.confidence, merchant_key: s.merchant_key,
  });

  app.get('/api/subscriptions', (req, res) => {
    res.json(refreshSubscriptions(db, req.userId).map(shapeSub));
  });

  // Confirm: it's a subscription. By default its charges also move into the Subscriptions category.
  app.post('/api/subscriptions/:id/confirm', (req, res) => {
    const s = db.prepare('SELECT * FROM subscriptions WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.userId);
    if (!s) throw new HttpError(404, 'Subscription not found');
    transaction(db, () => {
      db.prepare(`UPDATE subscriptions SET status = 'confirmed', updated_at = datetime('now') WHERE id = ?`).run(s.id);
      const subsCat = db.prepare(`SELECT id FROM categories WHERE user_id = ? AND key = 'subscriptions'`).get(req.userId);
      // Recurring bills (hydro, phone, car payment) stay in Utilities.
      const isBill = db.prepare(`
        SELECT 1 FROM transactions t JOIN categories c ON c.id = t.category_id
        WHERE t.user_id = ? AND t.merchant_key = ? AND c.key = 'utilities' LIMIT 1`).get(req.userId, s.merchant_key);
      if (req.body?.move_to_subscriptions !== false && subsCat && !isBill) {
        db.prepare(`INSERT INTO merchant_rules (user_id, merchant_key, category_id) VALUES (?, ?, ?)
          ON CONFLICT(user_id, merchant_key) DO UPDATE SET category_id = excluded.category_id`)
          .run(req.userId, s.merchant_key, subsCat.id);
        recategorizeAll(db, req.userId);
      }
    });
    res.json(shapeSub({ ...db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(s.id), confidence: 'high' }));
  });

  app.post('/api/subscriptions/:id/dismiss', (req, res) => {
    const r = db.prepare(`UPDATE subscriptions SET status = 'dismissed', updated_at = datetime('now') WHERE id = ? AND user_id = ?`)
      .run(Number(req.params.id), req.userId);
    if (!r.changes) throw new HttpError(404, 'Subscription not found');
    res.json({ dismissed: Number(req.params.id) });
  });

  // ---------- Optional AI sorting for low-confidence transactions ----------

  app.post('/api/ai/categorize', async (req, res) => {
    res.json(await categorizeWithAI(db, req.userId));
  });

  // ---------- Errors ----------

  app.use((req, res) => res.status(404).json({ error: `No route for ${req.method} ${req.path}` }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof StatementError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That file is too big. Try a shorter date range.' });
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err instanceof PlaidError) {
      const body = err.body || {};
      if (!err.statusCode) {
        console.error('Could not reach Plaid:', err.message, err.cause?.message || '');
        return res.status(502).json({ error: `Couldn't reach Plaid (${err.cause?.message || err.message}). Check your internet connection.` });
      }
      console.error('Plaid error:', body.error_code, body.error_message);
      return res.status(err.statusCode || 500).json({
        error: body.error_message || err.message, plaid_error_code: body.error_code, request_id: body.request_id,
      });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server', detail: err.message });
  });

  return app;
}

module.exports = { createApp };
