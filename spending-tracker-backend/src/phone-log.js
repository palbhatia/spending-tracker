// Purchases your iPhone reports by itself, through the Shortcuts app.

const crypto = require('node:crypto');
const os = require('node:os');
const { makeCategorizer, merchantKey } = require('./categorize');
const { readPurchase } = require('./notification-parser');
const { sameStore } = require('./matching');

const MINUTE = 60 * 1000;

// Each person has their own secret address. It only allows adding purchases, never reading anything.
function phoneKey(db, userId) {
  const existing = db.prepare('SELECT phone_key FROM users WHERE id = ?').get(userId)?.phone_key;
  return existing || resetPhoneKey(db, userId);
}
function resetPhoneKey(db, userId) {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789'; // no look-alikes, since it may be typed by hand
  const key = Array.from({ length: 16 }, () => letters[crypto.randomInt(letters.length)]).join('');
  db.prepare('UPDATE users SET phone_key = ? WHERE id = ?').run(key, userId);
  return key;
}
const userForKey = (db, key) => (key ? db.prepare('SELECT id, name FROM users WHERE phone_key = ?').get(String(key).toLowerCase()) : null);

// This Mac's address on the Wi-Fi, so a phone can reach it.
function lanAddress() {
  const found = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => (list || []).map(a => ({ ...a, name })))
    .filter(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    .sort((a, b) => (/^en/.test(b.name) ? 1 : 0) - (/^en/.test(a.name) ? 1 : 0)); // Wi-Fi is en0 on a Mac
  return found[0]?.address || null;
}

// Hide long numbers (cards, codes) in anything kept for troubleshooting.
const mask = s => String(s).replace(/\d{4,}/g, m => '•'.repeat(m.length)).slice(0, 80);

function logPhonePurchase(db, userId, body, { now = Date.now() } = {}) {
  const purchase = readPurchase(body);
  const kind = body.amount !== undefined && body.amount !== '' ? 'tap' : 'notification';
  const remember = (outcome, detail, txId = null, fingerprint = null) => {
    db.prepare('INSERT INTO phone_log (user_id, outcome, detail, transaction_id, kind, fingerprint, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(userId, outcome, detail, txId, kind, fingerprint, now);
    db.prepare(`DELETE FROM phone_log WHERE user_id = ? AND id NOT IN (SELECT id FROM phone_log WHERE user_id = ? ORDER BY id DESC LIMIT 50)`).run(userId, userId);
  };
  if (purchase.skipped) {
    remember('skipped', mask(purchase.skipped));
    return { logged: false, reason: purchase.skipped };
  }

  const name = purchase.merchant || 'Card purchase';
  const fingerprint = `${purchase.amount_cents}|${name.toLowerCase()}`;
  // Apple Pay and the notification can both report one purchase, and a Shortcut can fire twice.
  // The same store and price twice from the SAME kind of report, more than 20 seconds apart, is two purchases.
  const recent = db.prepare(`SELECT p.*, t.amount_cents, t.merchant_name FROM phone_log p JOIN transactions t ON t.id = p.transaction_id
    WHERE p.user_id = ? AND p.outcome = 'added' AND p.created_ms > ? AND t.amount_cents = ? ORDER BY p.id DESC`)
    .all(userId, now - 15 * MINUTE, purchase.amount_cents);
  const alreadyPaired = new Set(db.prepare(`SELECT transaction_id FROM phone_log WHERE user_id = ? AND outcome = 'duplicate' AND kind = ? AND created_ms > ?`)
    .all(userId, kind, now - 15 * MINUTE).map(r => r.transaction_id));
  const twin = recent.find(r => (r.kind === kind
    ? r.fingerprint === fingerprint && now - r.created_ms < 20 * 1000
    : !alreadyPaired.has(r.transaction_id) && (!purchase.merchant || r.merchant_name === 'Card purchase' || sameStore(r.merchant_name, name))));
  if (twin) {
    // Fill in the store name if this report has it and the first one didn't.
    if (purchase.merchant && twin.merchant_name === 'Card purchase') saveName(db, userId, twin.transaction_id, purchase.merchant);
    remember('duplicate', name, twin.transaction_id, fingerprint);
    return { logged: false, reason: 'already added' };
  }

  const base = { source: 'manual', origin: 'phone', merchant_name: name, description: name, merchant_key: merchantKey(name, null) };
  const cat = makeCategorizer(db, userId).decideCategory(base);
  const date = new Date(now).toLocaleDateString('en-CA');
  const id = Number(db.prepare(`
    INSERT INTO transactions (user_id, source, origin, date, amount_cents, currency, description, merchant_name, merchant_key,
      payment_method, hint_code, category_id, category_source, needs_review)
    VALUES (?, 'manual', 'phone', ?, ?, ?, ?, ?, ?, 'card', ?, ?, ?, ?)`)
    .run(userId, date, purchase.amount_cents, purchase.currency, name, name, base.merchant_key, cat.hint_code, cat.category_id,
      cat.category_source, cat.needs_review).lastInsertRowid);
  remember('added', name, id, fingerprint);
  return { logged: true, transaction_id: id, merchant: name };
}

function saveName(db, userId, txId, merchant) {
  const base = { source: 'manual', origin: 'phone', merchant_name: merchant, description: merchant, merchant_key: merchantKey(merchant, null) };
  const cat = makeCategorizer(db, userId).decideCategory(base);
  db.prepare(`UPDATE transactions SET merchant_name = ?, description = ?, merchant_key = ? WHERE id = ?`).run(merchant, merchant, base.merchant_key, txId);
  db.prepare(`UPDATE transactions SET category_id = ?, category_source = ?, hint_code = ?, needs_review = ? WHERE id = ? AND category_source != 'user'`)
    .run(cat.category_id, cat.category_source, cat.hint_code, cat.needs_review, txId);
}

module.exports = { phoneKey, resetPhoneKey, userForKey, lanAddress, logPhonePurchase };
