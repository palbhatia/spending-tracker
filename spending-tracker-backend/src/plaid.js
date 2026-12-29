// Everything that talks to Plaid lives here.

const { PlaidClient, PlaidEnvironment } = require('plaid');
const { makeCategorizer, merchantKey, recategorizeAll, labelFor } = require('./categorize');
const { transaction } = require('./db');
const { findSamePurchase } = require('./matching');

function createPlaidClient() {
  const env = (process.env.PLAID_ENV || 'sandbox').toLowerCase();
  if (!process.env.PLAID_CLIENT_ID || !process.env.PLAID_SECRET) {
    throw new Error('PLAID_CLIENT_ID and PLAID_SECRET must be set in .env');
  }
  return new PlaidClient({
    environment: env === 'production' ? PlaidEnvironment.Production : PlaidEnvironment.Sandbox,
    clientId: process.env.PLAID_CLIENT_ID,
    secret: process.env.PLAID_SECRET,
    timeoutInSeconds: 60,
  });
}

const COUNTRY_CODES = (process.env.PLAID_COUNTRY_CODES || 'CA,US').split(',').map(s => s.trim());

// Step 1 of connecting a bank: the phone app asks for a link_token, then opens Plaid Link with it.
async function createLinkToken(plaid, userId) {
  return plaid.link.createToken({
    user: { client_user_id: String(userId) },
    client_name: process.env.APP_NAME || 'Spending Tracker',
    products: ['transactions'],
    transactions: { days_requested: 365 },
    country_codes: COUNTRY_CODES,
    language: 'en',
  });
}

// Step 2: Plaid Link gives the phone app a public_token. We swap it for a permanent
// access_token and keep that on the server only.
async function exchangePublicToken(db, plaid, userId, publicToken, institutionName = null) {
  const res = await plaid.item.exchangePublicToken({ public_token: publicToken });
  db.prepare(
    `INSERT INTO plaid_items (user_id, item_id, access_token, institution_name) VALUES (?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET access_token = excluded.access_token`
  ).run(userId, res.item_id, res.access_token, institutionName);
  return db.prepare('SELECT * FROM plaid_items WHERE item_id = ?').get(res.item_id);
}

// Sandbox only: connect the fake "First Platypus Bank" without opening Plaid Link.
async function sandboxConnect(db, plaid, userId, username = 'user_transactions_dynamic') {
  const { public_token } = await plaid.sandbox.createPublicToken({
    institution_id: 'ins_109508', // First Platypus Bank
    initial_products: ['transactions'],
    options: { override_username: username, override_password: 'pass_good', transactions: { days_requested: 365 } },
  });
  return exchangePublicToken(db, plaid, userId, public_token, 'First Platypus Bank (sandbox)');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Turn a Plaid transaction into the fields we store.
function fromPlaid(t) {
  const pfc = t.personal_finance_category || {};
  const merchant = t.merchant_name || t.counterparties?.find(c => c.type === 'merchant')?.name || null;
  return {
    plaid_transaction_id: t.transaction_id,
    account_id: t.account_id,
    date: t.authorized_date || t.date, // the day you actually bought it
    amount_cents: Math.round(Number(t.amount) * 100),
    currency: t.iso_currency_code || t.unofficial_currency_code || 'CAD',
    description: t.original_description || t.name,
    merchant_name: merchant,
    // Keyed on the readable label, so "Monthly payment" for a car loan and a mortgage stay separate.
    merchant_key: merchantKey(labelFor({ merchant_name: merchant, description: t.name, plaid_detailed: pfc.detailed }), null),
    logo_url: t.logo_url || null,
    plaid_primary: pfc.primary || null,
    plaid_detailed: pfc.detailed || null,
    plaid_confidence: pfc.confidence_level || null,
    pending: t.pending ? 1 : 0,
    pending_transaction_id: t.pending_transaction_id || null,
    source: 'plaid',
  };
}

// Pull everything new since the last sync for one bank connection.
// `plaid` is passed in so tests can use a fake one.
async function syncItem(db, plaid, item, { pollDelayMs = 2000, maxPolls = 15 } = {}) {
  const startCursor = item.cursor || undefined;
  let added, modified, removed, accounts, cursor, restarts = 0, polls = 0;

  // Fetch all pages first, then save them in one go.
  // If the bank data changes mid-way, Plaid says to restart from the first cursor.
  for (;;) {
    added = []; modified = []; removed = []; accounts = []; cursor = startCursor;
    try {
      let hasMore = true;
      while (hasMore) {
        const res = await plaid.transactions.sync({
          access_token: item.access_token,
          cursor,
          count: 500,
          options: { personal_finance_category_version: 'v2' },
        });
        // Right after connecting, Plaid may still be fetching history. Wait and ask again.
        if (!res.next_cursor) {
          if (++polls > maxPolls) return { status: 'not_ready', added: 0, modified: 0, removed: 0 };
          await sleep(pollDelayMs);
          continue;
        }
        added.push(...res.added);
        modified.push(...res.modified);
        removed.push(...res.removed);
        if (res.accounts?.length) accounts = res.accounts;
        hasMore = res.has_more;
        cursor = res.next_cursor;
      }
      break;
    } catch (err) {
      const code = err?.body?.error_code;
      if (code === 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' && restarts++ < 3) continue;
      throw err;
    }
  }

  const userId = item.user_id;
  // Created after accounts are saved (below), so it knows which accounts are loans etc.
  let categorizer;

  const findByPlaidId = db.prepare('SELECT * FROM transactions WHERE plaid_transaction_id = ?');
  const keepLabel = db.prepare('UPDATE transactions SET custom_label = ? WHERE plaid_transaction_id = ?');
  const insertTx = db.prepare(`
    INSERT INTO transactions (user_id, source, plaid_transaction_id, account_id, date, amount_cents, currency,
      description, merchant_name, merchant_key, logo_url, payment_method, plaid_primary, plaid_detailed,
      plaid_confidence, hint_code, category_id, category_source, needs_review, excluded, excluded_reason, excluded_source, pending, note)
    VALUES (?, 'plaid', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'card', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const updateTx = db.prepare(`
    UPDATE transactions SET account_id = ?, date = ?, amount_cents = ?, currency = ?, description = ?,
      merchant_name = ?, merchant_key = ?, logo_url = ?, plaid_primary = ?, plaid_detailed = ?,
      plaid_confidence = ?, hint_code = ?, category_id = ?, category_source = ?, needs_review = ?,
      excluded = ?, excluded_reason = ?, excluded_source = ?, pending = ?, updated_at = datetime('now')
    WHERE id = ?`);
  const deleteTx = db.prepare('DELETE FROM transactions WHERE plaid_transaction_id = ? AND user_id = ?');

  // Purchases the phone logged, or repeating bills, that the bank is now reporting too.
  // The bank's version is kept and the earlier one is set aside (not deleted) so it isn't counted twice.
  const setAside = db.prepare(`UPDATE transactions SET excluded = 1, excluded_reason = 'duplicate', excluded_source = 'match', needs_review = 0 WHERE id = ?`);
  const waiting = db.prepare(`SELECT * FROM transactions WHERE user_id = ? AND origin IN ('phone', 'bill') AND excluded = 0
    AND amount_cents = ? AND date BETWEEN date(?, '-5 days') AND date(?, '+1 day')`);
  function takeOver(tx, name) {
    const rows = waiting.all(userId, tx.amount_cents, tx.date, tx.date).map(r => ({ ...r, name: labelFor(r) }));
    const match = findSamePurchase({ ...tx, name }, rows);
    // A bill must match by name; a phone purchase always shows up at the bank, so the amount and day are enough.
    if (!match || (match.origin === 'bill' && !match.sameStore)) return null;
    setAside.run(match.id);
    return match;
  }

  function save(t) {
    const tx = fromPlaid(t);
    const existing = findByPlaidId.get(tx.plaid_transaction_id);
    // When a pending charge posts, Plaid sends it as a new transaction. Carry over
    // anything the user already did to the pending one.
    const carry = existing || (tx.pending_transaction_id && findByPlaidId.get(tx.pending_transaction_id))
      || (tx.amount_cents > 0 && takeOver(tx, labelFor(tx))) || null;

    const auto = categorizer.decideCategory(tx);
    const userCat = carry && carry.category_source === 'user';
    const cat = userCat
      ? { category_id: carry.category_id, category_source: 'user', needs_review: 0, hint_code: null }
      : auto;
    const userExcl = carry && carry.excluded_source === 'user';
    const reason = userExcl ? carry.excluded_reason : categorizer.exclusionReason(tx);
    const excluded = userExcl ? carry.excluded : (reason ? 1 : 0);
    const excludedSource = userExcl ? 'user' : 'auto';
    const needsReview = excluded ? 0 : cat.needs_review;

    if (existing) {
      updateTx.run(tx.account_id, tx.date, tx.amount_cents, tx.currency, tx.description, tx.merchant_name,
        tx.merchant_key, tx.logo_url, tx.plaid_primary, tx.plaid_detailed, tx.plaid_confidence, cat.hint_code,
        cat.category_id, cat.category_source, needsReview, excluded, reason, excludedSource, tx.pending, existing.id);
    } else {
      insertTx.run(userId, tx.plaid_transaction_id, tx.account_id, tx.date, tx.amount_cents, tx.currency,
        tx.description, tx.merchant_name, tx.merchant_key, tx.logo_url, tx.plaid_primary, tx.plaid_detailed,
        tx.plaid_confidence, cat.hint_code, cat.category_id, cat.category_source, needsReview, excluded,
        reason, excludedSource, tx.pending, carry?.note ?? null);
      if (carry?.custom_label) keepLabel.run(carry.custom_label, tx.plaid_transaction_id);
    }
  }

  transaction(db, () => {
    const upsertAccount = db.prepare(`
      INSERT INTO accounts (account_id, user_id, item_id, name, official_name, mask, type, subtype, currency)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET name = excluded.name, official_name = excluded.official_name,
        mask = excluded.mask, type = excluded.type, subtype = excluded.subtype, currency = excluded.currency`);
    for (const a of accounts) {
      upsertAccount.run(a.account_id, userId, item.item_id, a.name, a.official_name ?? null, a.mask ?? null,
        a.type ?? null, a.subtype ?? null, a.balances?.iso_currency_code ?? null);
    }
    categorizer = makeCategorizer(db, userId);
    for (const t of added) save(t);
    for (const t of modified) save(t);
    for (const r of removed) deleteTx.run(r.transaction_id, userId); // after added, so pending->posted carry-over works
    // Second pass: refunds can arrive before their purchase in the same batch, so check them again now.
    recategorizeAll(db, userId);
    db.prepare(`UPDATE plaid_items SET cursor = ?, last_synced_at = datetime('now') WHERE id = ?`).run(cursor, item.id);
  });

  return { status: 'ok', added: added.length, modified: modified.length, removed: removed.length };
}

async function syncAllForUser(db, plaid, userId, opts) {
  const items = db.prepare('SELECT * FROM plaid_items WHERE user_id = ?').all(userId);
  const results = [];
  for (const item of items) {
    results.push({ item_id: item.item_id, institution: item.institution_name, ...(await syncItem(db, plaid, item, opts)) });
  }
  return results;
}

module.exports = { createPlaidClient, createLinkToken, exchangePublicToken, sandboxConnect, syncItem, syncAllForUser, fromPlaid };
