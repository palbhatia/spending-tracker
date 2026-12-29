// Repeating bills: rent, phone, insurance... The app adds each one on the day it's due.

const { makeCategorizer, merchantKey } = require('./categorize');
const { transaction } = require('./db');
const { findSamePurchase } = require('./matching');

const pad = n => String(n).padStart(2, '0');

// The nth due date, always counted from the first one, so "the 31st" stays the 31st after February.
function dueDate(bill, n) {
  const [y, m, d] = bill.start_date.split('-').map(Number);
  if (bill.frequency === 'weekly' || bill.frequency === 'biweekly') {
    const step = bill.frequency === 'weekly' ? 7 : 14;
    return new Date(Date.UTC(y, m - 1, d + n * step)).toISOString().slice(0, 10);
  }
  const months = (y * 12 + m - 1) + n * (bill.frequency === 'yearly' ? 12 : 1);
  const year = Math.floor(months / 12), month = months % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(d, lastDay))}`;
}

// Add every bill that has come due. Runs whenever the dashboard or transactions load.
function addDueBills(db, userId, today = new Date().toLocaleDateString('en-CA')) {
  const due = db.prepare('SELECT * FROM recurring_bills WHERE user_id = ?').all(userId).filter(b => dueDate(b, b.next_index) <= today);
  if (!due.length) return 0;
  let added = 0;
  transaction(db, () => {
    const categorizer = makeCategorizer(db, userId);
    const nearby = db.prepare(`SELECT id, date, amount_cents, currency, COALESCE(custom_label, merchant_name, description) AS name FROM transactions
      WHERE user_id = ? AND amount_cents = ? AND (origin IS NULL OR origin != 'bill') AND payment_method != 'cash'
        AND date BETWEEN date(?, '-5 days') AND date(?, '+5 days')`);
    const insert = db.prepare(`
      INSERT INTO transactions (user_id, source, origin, date, amount_cents, currency, description, merchant_name, merchant_key,
        payment_method, hint_code, category_id, category_source, needs_review)
      VALUES (?, 'manual', 'bill', ?, ?, 'CAD', ?, ?, ?, 'other', ?, ?, ?, 0)`);
    for (const bill of due) {
      let n = bill.next_index;
      for (; dueDate(bill, n) <= today; n++) {
        const date = dueDate(bill, n);
        // The bank may have sent it already. Only skip when the name matches too.
        const match = findSamePurchase({ date, amount_cents: bill.amount_cents, currency: 'CAD', name: bill.name },
          nearby.all(userId, bill.amount_cents, date, date));
        if (match?.sameStore) continue;
        const base = { source: 'manual', origin: 'bill', merchant_name: bill.name, description: bill.name, merchant_key: merchantKey(bill.name, null) };
        const cat = bill.category_id
          ? { category_id: bill.category_id, category_source: 'user', hint_code: null }
          : categorizer.decideCategory(base);
        insert.run(userId, date, bill.amount_cents, bill.name, bill.name, base.merchant_key, cat.hint_code, cat.category_id, cat.category_source);
        added++;
      }
      db.prepare('UPDATE recurring_bills SET next_index = ? WHERE id = ?').run(n, bill.id);
    }
  });
  return added;
}

module.exports = { addDueBills, dueDate };
