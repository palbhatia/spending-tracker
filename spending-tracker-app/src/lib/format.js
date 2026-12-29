// Small helpers for money and dates.

export function money(amount, currency = 'CAD', { signed = false } = {}) {
  const n = Number(amount) || 0;
  let text;
  try {
    text = new Intl.NumberFormat('en-CA', { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(Math.abs(n));
  } catch {
    text = `$${Math.abs(n).toFixed(2)}`;
  }
  if (n < 0) return `+${text}`; // money back (refund)
  return signed ? `−${text}` : text;
}

const pad = n => String(n).padStart(2, '0');
export const toISODate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => toISODate(new Date());
export const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return toISODate(d); };
export const currentMonth = () => today().slice(0, 7);

export function shiftMonth(month, by) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + by, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function monthLabel(month) {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

// "2026-11-23" -> "Today", "Yesterday", or "Mon, Nov 23"
export function dayLabel(iso) {
  if (iso === today()) return 'Today';
  if (iso === yesterday()) return 'Yesterday';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return `${DAYS[date.getDay()]}, ${MONTHS[m - 1].slice(0, 3)} ${d}${sameYear ? '' : `, ${y}`}`;
}

export function shortDate(iso) {
  if (!iso) return '';
  const [, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ${d}`;
}

// Where a transaction came from, when it wasn't Plaid
export const ORIGINS = { phone: 'Logged by phone', statement: 'From a statement', bill: 'Repeating bill' };

export function percentChange(now, before) {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}

export const EXCLUDED_REASONS = {
  transfer: 'Transfer between your accounts or a credit card payment',
  income: 'Income, like a paycheque',
  money_in: 'Money coming in (deposit or e-transfer)',
  not_a_spending_account: 'On a loan or investment account',
  unmatched_refund: 'A refund with no matching purchase',
  duplicate: 'Same purchase as one your bank reported, so it only counts once',
  user: 'You marked this as not spending',
};
