// Uploading a statement: first a preview (nothing saved), then the real import.

const { parseStatement } = require('./statement-parser');
const { cleanMerchant, moneyMovement } = require('./bank-text');
const { makeCategorizer, recategorizeAll, merchantKey, labelFor } = require('./categorize');
const { transaction } = require('./db');
const { findSamePurchase } = require('./matching');

function toTx(row, userId) {
  const merchant = cleanMerchant(row.description);
  const code = moneyMovement(row.description, row.amount_cents);
  const a = row.account;
  const kind = a.type || 'depository';
  const accountId = a.name || a.mask ? `file:${userId}:${kind}:${(a.name || '').toLowerCase()}:${a.mask || ''}` : null;
  const tx = {
    source: 'manual', origin: 'statement', date: row.date, amount_cents: row.amount_cents, currency: row.currency,
    description: row.description, merchant_name: merchant,
    plaid_primary: code && (code.startsWith('TRANSFER_IN') ? 'TRANSFER_IN' : code.startsWith('TRANSFER_OUT') ? 'TRANSFER_OUT' : code === 'INCOME' ? 'INCOME' : 'LOAN_PAYMENTS'),
    plaid_detailed: code, plaid_confidence: null, account_id: accountId,
  };
  tx.merchant_key = merchantKey(labelFor(tx), null);
  return tx;
}

const exactKey = t => [t.date, t.amount_cents, t.currency, t.description, t.account_id || ''].join('|');

// Work out what each line in the file is. Nothing is saved here.
function planImport(db, userId, buffer, { flip = false, today } = {}) {
  const parsed = parseStatement(buffer, { today });
  const txs = parsed.rows.map(r => toTx(flip ? { ...r, amount_cents: -r.amount_cents } : r, userId));
  const dates = txs.map(t => t.date).sort();
  const existing = db.prepare(`
    SELECT * FROM transactions WHERE user_id = ? AND date BETWEEN date(?, '-6 days') AND date(?, '+2 days')`)
    .all(userId, dates[0], dates[dates.length - 1]);

  // Already uploaded before? Counted, so two identical coffees on one day both survive.
  const uploaded = new Map();
  for (const t of existing) if (t.origin === 'statement') uploaded.set(exactKey(t), (uploaded.get(exactKey(t)) || 0) + 1);
  // Already here some other way? Cash entries never match: they aren't on a statement.
  const others = existing
    .filter(t => t.origin !== 'statement' && t.payment_method !== 'cash' && t.excluded_source !== 'match')
    .map(t => ({ id: t.id, date: t.date, amount_cents: t.amount_cents, currency: t.currency, name: labelFor(t), origin: t.origin, source: t.source }));

  txs.forEach((t, index) => {
    t.index = index;
    const left = uploaded.get(exactKey(t)) || 0;
    if (left > 0) { uploaded.set(exactKey(t), left - 1); t.duplicate = 'Already uploaded'; }
  });
  // Best matches first, so a store match beats a same-price coincidence.
  const open = new Map(others.map(o => [o.id, o]));
  for (const needStore of [true, false]) {
    for (const t of txs) {
      if (t.duplicate) continue;
      const match = findSamePurchase({ ...t, name: labelFor(t) }, [...open.values()]);
      if (!match || (needStore && !match.sameStore)) continue;
      open.delete(match.id);
      const how = match.source === 'plaid' ? 'from your bank' : match.origin === 'phone' ? 'by your phone' : match.origin === 'bill' ? 'as a repeating bill' : 'by you';
      t.duplicate = `Already added ${how}: ${match.name}, ${match.date}`;
    }
  }

  const categorizer = makeCategorizer(db, userId);
  // Purchases in this same file count when deciding whether money back is a refund.
  const bought = t => txs.some(p => p.amount_cents >= -t.amount_cents && p.merchant_key === t.merchant_key && p.date <= t.date);
  for (const t of txs) {
    Object.assign(t, categorizer.decideCategory(t));
    let reason = categorizer.exclusionReason(t);
    if (reason === 'unmatched_refund' && bought(t)) reason = null;
    t.excluded_reason = reason;
    if (reason) t.needs_review = 0;
  }
  return { txs, warnings: parsed.warnings, bank: parsed.bank };
}

// Save the lines the user kept. `skip` and `include` are line numbers from the preview.
function runImport(db, userId, buffer, { filename, flip, skip = [], include = [], today } = {}) {
  const { txs } = planImport(db, userId, buffer, { flip, today });
  const skipped = new Set(skip.map(Number)), forced = new Set(include.map(Number));
  const chosen = txs.filter(t => !skipped.has(t.index) && (!t.duplicate || forced.has(t.index)));
  if (!chosen.length) return { import_id: null, added: 0 };

  return transaction(db, () => {
    const dates = chosen.map(t => t.date).sort();
    const importId = Number(db.prepare('INSERT INTO imports (user_id, filename, added, first_date, last_date) VALUES (?, ?, ?, ?, ?)')
      .run(userId, String(filename || 'Statement').slice(0, 120), chosen.length, dates[0], dates[dates.length - 1]).lastInsertRowid);

    const addAccount = db.prepare(`INSERT OR IGNORE INTO accounts (account_id, user_id, item_id, name, mask, type, currency) VALUES (?, ?, 'file', ?, ?, ?, ?)`);
    const insert = db.prepare(`
      INSERT INTO transactions (user_id, source, origin, import_id, account_id, date, amount_cents, currency, description,
        merchant_name, merchant_key, payment_method, plaid_primary, plaid_detailed, hint_code, category_id, category_source,
        needs_review, excluded, excluded_reason, excluded_source)
      VALUES (?, 'manual', 'statement', ?, ?, ?, ?, ?, ?, ?, ?, 'card', ?, ?, ?, ?, ?, ?, ?, ?, 'auto')`);
    for (const t of chosen) {
      if (t.account_id) {
        const [, , type, name, mask] = t.account_id.split(':');
        addAccount.run(t.account_id, userId, name ? name.replace(/\b[a-z]/g, c => c.toUpperCase()) : 'Account', mask || null, type, t.currency);
      }
      insert.run(userId, importId, t.account_id, t.date, t.amount_cents, t.currency, t.description, t.merchant_name, t.merchant_key,
        t.plaid_primary, t.plaid_detailed, t.hint_code, t.category_id, t.category_source, t.needs_review,
        t.excluded_reason ? 1 : 0, t.excluded_reason);
    }
    recategorizeAll(db, userId); // refunds can now see the purchases that came in with them
    return { import_id: importId, added: chosen.length };
  });
}

module.exports = { planImport, runImport };
