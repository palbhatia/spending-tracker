// Finds recurring charges: same merchant, similar amount, regular timing.
// Results are suggestions. The user confirms or dismisses each one.

const { primaryOf, labelFor } = require('./categorize');

const FREQUENCIES = [
  { name: 'weekly',   days: 7,   tolerance: 2 },
  { name: 'biweekly', days: 14,  tolerance: 3 },
  { name: 'monthly',  days: 30,  tolerance: 4 },
  { name: 'yearly',   days: 365, tolerance: 12 },
];

// Places where buying at a similar time every month is normal but isn't a subscription.
const RARELY_RECURRING = new Set([
  'FOOD_AND_DRINK', 'TRANSPORTATION_GAS', 'TRANSPORTATION_TAXIS_AND_RIDE_SHARES', 'TRAVEL_FLIGHTS',
  'GENERAL_MERCHANDISE',
]);

const DAY = 24 * 60 * 60 * 1000;
const toDate = s => new Date(s + 'T00:00:00Z');
const daysBetween = (a, b) => Math.round((toDate(b) - toDate(a)) / DAY);
const addDays = (s, n) => new Date(toDate(s).getTime() + n * DAY).toISOString().slice(0, 10);
const median = xs => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

function detectRecurring(transactions) {
  const groups = new Map();
  for (const t of transactions) {
    if (t.excluded || t.amount_cents <= 0 || !t.merchant_key || t.origin === 'bill') continue; // bills you set up are already known
    if (!groups.has(t.merchant_key)) groups.set(t.merchant_key, []);
    groups.get(t.merchant_key).push(t);
  }

  const found = [];
  for (const [key, txs] of groups) {
    if (txs.length < 2) continue;
    const knownSubscription = txs.some(t => t.hint_code === 'SUBSCRIPTION_SERVICE');
    const plaidCode = txs[0].plaid_detailed;
    if (!knownSubscription && (RARELY_RECURRING.has(plaidCode) || RARELY_RECURRING.has(primaryOf(plaidCode)))) continue;

    txs.sort((a, b) => a.date.localeCompare(b.date));
    // Same-day duplicates (e.g. two charges on one day) count once for timing.
    const dates = [...new Set(txs.map(t => t.date))];
    if (dates.length < 2) continue;
    const gaps = dates.slice(1).map((d, i) => daysBetween(dates[i], d));
    const freq = FREQUENCIES.find(f => gaps.every(g => Math.abs(g - f.days) <= f.tolerance));
    if (!freq) continue;

    const amounts = txs.map(t => t.amount_cents);
    const typical = median(amounts);
    const steady = amounts.every(a => Math.abs(a - typical) <= Math.max(200, typical * 0.15)); // within 15% or $2
    if (!steady) continue;

    const last = txs[txs.length - 1];
    found.push({
      merchant_key: key,
      display_name: labelFor({ ...last, custom_label: null }),
      amount_cents: last.amount_cents,
      currency: last.currency,
      frequency: freq.name,
      last_date: last.date,
      next_date: addDays(last.date, freq.days),
      occurrences: dates.length,
      // Two charges could be a coincidence. Three or more, or a known service, is a strong signal.
      confidence: knownSubscription || dates.length >= 3 ? 'high' : 'low',
    });
  }
  return found;
}

// Re-run detection and store results, keeping the user's confirm/dismiss decisions.
function refreshSubscriptions(db, userId) {
  const txs = db.prepare('SELECT * FROM transactions WHERE user_id = ?').all(userId);
  const detected = detectRecurring(txs);
  const existing = new Map(
    db.prepare('SELECT * FROM subscriptions WHERE user_id = ?').all(userId).map(s => [s.merchant_key, s])
  );
  const upsert = db.prepare(`
    INSERT INTO subscriptions (user_id, merchant_key, display_name, amount_cents, currency, frequency,
      last_date, next_date, occurrences, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'suggested')
    ON CONFLICT(user_id, merchant_key) DO UPDATE SET display_name = excluded.display_name,
      amount_cents = excluded.amount_cents, currency = excluded.currency, frequency = excluded.frequency,
      last_date = excluded.last_date, next_date = excluded.next_date, occurrences = excluded.occurrences,
      updated_at = datetime('now')`);
  const confidence = new Map();
  for (const d of detected) {
    upsert.run(userId, d.merchant_key, d.display_name, d.amount_cents, d.currency, d.frequency,
      d.last_date, d.next_date, d.occurrences);
    confidence.set(d.merchant_key, d.confidence);
  }
  // Drop old suggestions that no longer look recurring (confirmed ones stay).
  const stillDetected = new Set(detected.map(d => d.merchant_key));
  for (const [key, s] of existing) {
    if (s.status === 'suggested' && !stillDetected.has(key)) {
      db.prepare('DELETE FROM subscriptions WHERE id = ?').run(s.id);
    }
  }
  return db.prepare(`SELECT * FROM subscriptions WHERE user_id = ? AND status != 'dismissed' ORDER BY next_date`)
    .all(userId)
    .map(s => ({ ...s, confidence: confidence.get(s.merchant_key) ?? (s.status === 'confirmed' ? 'high' : 'low') }));
}

module.exports = { detectRecurring, refreshSubscriptions };
