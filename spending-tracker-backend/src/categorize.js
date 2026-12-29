// Decides which category each transaction goes in, and whether it counts as spending.
//
// Priority (first one that applies wins):
//   1. The user changed THIS transaction by hand        -> never overwritten
//   2. The user's "always use this for <merchant>" rule
//   3. A built-in merchant hint (No Frills, Netflix, Petro-Canada...)
//   4. An earlier AI answer for this merchant (only used when Plaid wasn't confident)
//   5. The user's mapping of Plaid's category (detailed code first, then primary)
//   6. "Other"

const { EXCLUDED_PLAID_CODES, CARD_PAYMENT_PATTERNS } = require('./defaults');
const { hintFor, hintName } = require('./merchant-hints');
const { codeFor } = require('./bank-text');

// Plaid's top-level categories, used to find the primary code of a detailed one.
const PLAID_PRIMARIES = [
  'INCOME', 'TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'LOAN_DISBURSEMENTS', 'BANK_FEES', 'ENTERTAINMENT',
  'FOOD_AND_DRINK', 'GENERAL_MERCHANDISE', 'HOME_IMPROVEMENT', 'MEDICAL', 'PERSONAL_CARE', 'GENERAL_SERVICES',
  'GOVERNMENT_AND_NON_PROFIT', 'TRANSPORTATION', 'TRAVEL', 'RENT_AND_UTILITIES', 'OTHER',
];
function primaryOf(code) {
  if (!code) return null;
  let best = null;
  for (const p of PLAID_PRIMARIES) {
    if ((code === p || code.startsWith(p + '_')) && (!best || p.length > best.length)) best = p;
  }
  return best;
}

const LOW_CONFIDENCE = new Set(['LOW', 'UNKNOWN']);
// Money-in with these categories is never a store refund.
const MONEY_IN_CODES = new Set(['INCOME', 'TRANSFER_IN', 'TRANSFER_OUT', 'LOAN_PAYMENTS', 'LOAN_DISBURSEMENTS', 'BANK_FEES']);

// "SQ *Joe's Coffee #123 London ON" -> "joe s coffee london on"
function merchantKey(merchantName, description) {
  let s = (merchantName || description || '').toLowerCase();
  s = s.replace(/^(sq|tst|pp|paypal|sp|ext|pos|visa debit|interac)\s*\*\s*/i, '');
  s = s.replace(/\*+/g, ' ').replace(/#\s*\d+/g, ' ').replace(/\d+/g, ' ');
  s = s.replace(/[^a-z&+' ]+/g, ' ').replace(/'/g, ' ').replace(/\s+/g, ' ').trim();
  return s.slice(0, 40) || null;
}

function makeCategorizer(db, userId) {
  const fallback = db.prepare('SELECT id FROM categories WHERE user_id = ? AND is_fallback = 1').get(userId);
  const mappings = new Map(
    db.prepare('SELECT plaid_code, category_id FROM category_mappings WHERE user_id = ?').all(userId)
      .map(r => [r.plaid_code, r.category_id])
  );
  const rules = new Map(
    db.prepare('SELECT merchant_key, category_id FROM merchant_rules WHERE user_id = ?').all(userId)
      .map(r => [r.merchant_key, r.category_id])
  );
  const aiCache = new Map(
    db.prepare('SELECT merchant_key, category_id FROM ai_merchant_cache WHERE user_id = ?').all(userId)
      .map(r => [r.merchant_key, r.category_id])
  );

  function mapCode(code) {
    if (!code) return null;
    return mappings.get(code) ?? mappings.get(primaryOf(code)) ?? null;
  }

  // tx needs: merchant_key, merchant_name, description, plaid_primary, plaid_detailed, plaid_confidence, source
  function decideCategory(tx) {
    if (tx.merchant_key && rules.has(tx.merchant_key)) {
      return { category_id: rules.get(tx.merchant_key), category_source: 'rule', needs_review: 0, hint_code: null };
    }
    // Statement and phone entries have no Plaid category, so they get a few extra hints (restaurants, parking...).
    const hint = tx.origin ? codeFor(tx.merchant_name, tx.description) : hintFor(tx.merchant_name, tx.description);
    if (hint) {
      const cat = mapCode(hint);
      return { category_id: cat ?? fallback.id, category_source: 'hint', needs_review: 0, hint_code: hint };
    }
    const lowConfidence = tx.source === 'plaid' && (!tx.plaid_confidence || LOW_CONFIDENCE.has(tx.plaid_confidence));
    if (lowConfidence && tx.merchant_key && aiCache.has(tx.merchant_key)) {
      return { category_id: aiCache.get(tx.merchant_key), category_source: 'ai', needs_review: 0, hint_code: null };
    }
    const mapped = mapCode(tx.plaid_detailed) ?? mapCode(tx.plaid_primary);
    if (mapped) {
      return { category_id: mapped, category_source: 'mapping', needs_review: lowConfidence ? 1 : 0, hint_code: null };
    }
    // Manual cash entries with no category picked just go to Other without nagging.
    return {
      category_id: fallback.id,
      category_source: 'fallback',
      needs_review: tx.source === 'plaid' || tx.origin ? 1 : 0,
      hint_code: null,
    };
  }

  const accountTypes = new Map(
    db.prepare('SELECT account_id, type FROM accounts WHERE user_id = ?').all(userId).map(a => [a.account_id, a.type])
  );

  // A refund only counts if you actually bought something at least that big from the
  // same store in the 120 days before it (or the same day).
  const findPurchase = db.prepare(`
    SELECT 1 FROM transactions
    WHERE user_id = ? AND merchant_key = ? AND amount_cents >= ? AND date BETWEEN date(?, '-120 days') AND ?
    LIMIT 1`);

  // Returns why a transaction isn't counted as spending, or null if it is spending.
  function exclusionReason(tx) {
    if (tx.source === 'manual' && tx.origin !== 'statement') return null; // whatever the user typed in counts

    // Only chequing/savings ("depository") and credit card accounts count. A loan or investment
    // account just mirrors money moving from your chequing account, so counting it would double up.
    const accountType = accountTypes.get(tx.account_id);
    if (accountType && !['depository', 'credit'].includes(accountType)) return 'not_a_spending_account';

    const codes = [tx.plaid_primary, tx.plaid_detailed];
    if (codes.some(c => c && EXCLUDED_PLAID_CODES.includes(c))) {
      return tx.plaid_primary === 'INCOME' ? 'income' : 'transfer';
    }
    if (tx.description && CARD_PAYMENT_PATTERNS.some(r => r.test(tx.description))) return 'transfer';

    // Money coming IN only counts (as a refund, lowering that category) when it's from a store.
    // Paycheques, e-transfers, loan money and other deposits are left out.
    if (tx.amount_cents < 0) {
      if (MONEY_IN_CODES.has(tx.plaid_primary)) return 'money_in';
      if (!tx.merchant_name) return 'money_in';
      if (!tx.merchant_key || !findPurchase.get(userId, tx.merchant_key, -tx.amount_cents, tx.date, tx.date)) {
        return 'unmatched_refund';
      }
    }
    return null;
  }
  const decideExcluded = tx => (exclusionReason(tx) ? 1 : 0);

  return { decideCategory, decideExcluded, exclusionReason };
}

// ---------- Labels: the readable "where was this" name shown on each transaction ----------

// Bank text that says nothing about where the money went.
const GENERIC_NAMES = /^(monthly |recurring |scheduled )?(bill )?(payment|pymt|pmt|debit|withdrawal|purchase|pos purchase|pre-?authori[sz]ed (debit|payment)|pad|online (banking )?(payment|transfer)|transfer)s?$/i;

// Friendly names for bills when the bank only says "Monthly payment".
const FRIENDLY_NAMES = {
  LOAN_PAYMENTS_CAR_PAYMENT: 'Car payment',
  LOAN_PAYMENTS_MORTGAGE_PAYMENT: 'Mortgage',
  LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT: 'Student loan',
  LOAN_PAYMENTS_PERSONAL_LOAN_PAYMENT: 'Personal loan',
  LOAN_PAYMENTS_OTHER_PAYMENT: 'Loan payment',
  RENT_AND_UTILITIES_GAS_AND_ELECTRICITY: 'Hydro & gas',
  RENT_AND_UTILITIES_WATER: 'Water',
  RENT_AND_UTILITIES_RENT: 'Rent',
  RENT_AND_UTILITIES_TELEPHONE: 'Phone bill',
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'Internet',
  RENT_AND_UTILITIES_SEWAGE_AND_WASTE_MANAGEMENT: 'Waste collection',
  RENT_AND_UTILITIES_OTHER_UTILITIES: 'Utilities',
  GENERAL_SERVICES_INSURANCE: 'Insurance',
  BANK_FEES: 'Bank fee',
};

function labelFor(t) {
  if (t.custom_label) return t.custom_label;
  const merchant = (t.merchant_name || '').trim();
  const desc = (t.description || '').trim();
  if (merchant && !GENERIC_NAMES.test(merchant)) return merchant;          // "No Frills"
  if (!merchant && desc && !GENERIC_NAMES.test(desc)) return hintName(desc) || desc; // "London Hydro", "Tectra Inc"
  const friendly = FRIENDLY_NAMES[t.plaid_detailed] || FRIENDLY_NAMES[t.hint_code] || FRIENDLY_NAMES[primaryOf(t.plaid_detailed)];
  if (friendly) return friendly;                                            // "Monthly payment" -> "Car payment"
  return merchant || desc || 'Unknown';
}

// Re-sort every transaction the user hasn't fixed by hand. Run after the user
// changes categories, mappings or merchant rules.
function recategorizeAll(db, userId) {
  const { decideCategory, exclusionReason } = makeCategorizer(db, userId);
  const rows = db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(userId);
  const updCat = db.prepare(
    `UPDATE transactions SET category_id = ?, category_source = ?, needs_review = ?, hint_code = ?,
       updated_at = datetime('now') WHERE id = ?`
  );
  const updExcl = db.prepare(`UPDATE transactions SET excluded = ?, excluded_reason = ?, excluded_source = 'auto' WHERE id = ?`);
  const updKey = db.prepare('UPDATE transactions SET merchant_key = ? WHERE id = ?');
  let changed = 0;
  for (const tx of rows) {
    // Keep merchant keys in step with how labels work (older data used the raw bank text).
    const key = merchantKey(labelFor({ ...tx, custom_label: null }), null);
    if (key && key !== tx.merchant_key) { updKey.run(key, tx.id); tx.merchant_key = key; }
    let excluded = tx.excluded;
    if (!['user', 'match'].includes(tx.excluded_source)) {
      const reason = exclusionReason(tx);
      excluded = reason ? 1 : 0;
      if (excluded !== tx.excluded || reason !== tx.excluded_reason) updExcl.run(excluded, reason, tx.id);
    }
    if (tx.category_source !== 'user') {
      const d = decideCategory(tx);
      const needsReview = excluded ? 0 : d.needs_review;
      if (d.category_id !== tx.category_id || d.category_source !== tx.category_source || needsReview !== tx.needs_review) {
        updCat.run(d.category_id, d.category_source, needsReview, d.hint_code, tx.id);
        changed++;
      }
    }
  }
  return changed;
}

module.exports = { makeCategorizer, recategorizeAll, merchantKey, primaryOf, labelFor };
