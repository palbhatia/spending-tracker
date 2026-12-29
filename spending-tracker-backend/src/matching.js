// The same purchase can reach the app twice: once from the phone the moment you pay,
// and again from the bank (Plaid or a statement) days later. This finds those pairs.

const DAY = 24 * 60 * 60 * 1000;
const dayNumber = iso => Date.parse(iso + 'T00:00:00Z') / DAY;

const words = s => new Set(String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, '').split(' ').filter(w => w.length > 2));
function sameStore(a, b) {
  const x = words(a), y = words(b);
  for (const w of x) if (y.has(w)) return true;
  const flat = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const fa = flat(a), fb = flat(b); // "NOFRILLS" vs "No Frills"
  return fa.length > 3 && fb.length > 3 && (fa.includes(fb) || fb.includes(fa));
}

// Banks can take a few days to post a purchase, but never post it much before it happens.
const DAYS_BEFORE = 1, DAYS_AFTER = 5;

// Find the entry in `candidates` that looks like the same purchase as `bankTx`.
// Each candidate: { id, date, amount_cents, currency, name }. bankTx: { date, amount_cents, currency, name }.
function findSamePurchase(bankTx, candidates) {
  let best = null;
  for (const c of candidates) {
    if (c.amount_cents !== bankTx.amount_cents || c.currency !== bankTx.currency) continue;
    const gap = dayNumber(bankTx.date) - dayNumber(c.date);
    if (gap < -DAYS_BEFORE || gap > DAYS_AFTER) continue;
    const score = (sameStore(c.name, bankTx.name) ? 100 : 0) - Math.abs(gap);
    if (!best || score > best.score) best = { ...c, score, sameStore: score > 50 };
  }
  return best;
}

module.exports = { findSamePurchase, sameStore };
