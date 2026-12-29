// Reads one purchase out of what an iPhone Shortcut sends: either separate fields
// (tap to pay gives Amount and Merchant) or the text of a notification from Wallet or a bank app.

const { parseMoney } = require('./statement-parser');
const { cleanMerchant } = require('./bank-text');

const MONEY = /(?:(?:CA|US|C)?\$|\b(?:CAD|USD)\b\s*\$?)\s?(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d\s,]*[.,]\d{2})\s?(?:\$|CAD\b|USD\b)/i;

// Notifications that mention money but aren't a purchase.
const NOT_A_PURCHASE = [
  [/\b(declined|refused|unsuccessful|not approved|couldn'?t be completed|cancell?ed)\b/i, 'the payment didn’t go through'],
  [/\b(refund(ed)?|returned|credited)\b/i, 'a refund, not a purchase'],
  [/\b(verification|security|one[- ]time|pass) ?code\b|\bpasscode\b|\bOTP\b/i, 'a security code'],
];
// These words also show up at the end of real purchase alerts ("Available credit: $900"),
// so they only count when nothing says it was a purchase.
const PURCHASE = /\b(purchase|spent|charged|you paid|transaction of|achat)\b/i;
const PROBABLY_NOT = [
  [/\b(received|deposit(ed)?|sent you|has been accepted|payroll)\b/i, 'money coming in'],
  [/\b(payment (is )?due|minimum payment|statement (is )?(ready|available)|available credit|low balance|balance (is|below|alert)|credit limit|offer|save \$|earn)\b/i, 'an account reminder, not a purchase'],
  [/\b(payment (received|posted)|thank you for your payment)\b/i, 'a card payment, not a purchase'],
];

const GENERIC_TITLE = /^(wallet|apple pay|rbc.*|td.*|cibc.*|bmo.*|scotia.*|tangerine.*|simplii.*|amex.*|american express.*|visa.*|mastercard.*|(credit |debit )?card.*|.*\b(alert|notification|purchase|transaction|transactions|payment)\b.*)$/i;

const text = v => (v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim());

// Returns { amount_cents, merchant, currency } or { skipped: 'why' }
function readPurchase(body) {
  const amountField = text(body.amount), merchantField = text(body.merchant);
  const title = text(body.title), message = text(body.text ?? body.body);
  const all = [title, message].filter(Boolean).join(' ');

  let amount = null, currency = null;
  if (amountField) {
    const m = MONEY.exec(amountField);
    amount = parseMoney(m ? m[1] || m[2] : amountField);
    currency = /US\$|USD/i.test(amountField) ? 'USD' : null;
  } else {
    if (!all) return { skipped: 'nothing was sent' };
    const rules = PURCHASE.test(all) ? NOT_A_PURCHASE : [...NOT_A_PURCHASE, ...PROBABLY_NOT];
    for (const [pattern, why] of rules) if (pattern.test(all)) return { skipped: why };
    const m = MONEY.exec(message) || MONEY.exec(title);
    if (!m) return { skipped: 'no amount in the notification' };
    amount = parseMoney(m[1] || m[2]);
    currency = /US\$|USD/i.test(m[0]) ? 'USD' : null;
  }
  if (amount === null) return { skipped: `couldn’t read the amount “${amountField.slice(0, 20)}”` };
  if (amount <= 0) return { skipped: 'the amount was zero or negative' };

  let merchant = merchantField;
  if (!merchant && all) {
    // "...at NO FRILLS on card 1234", "...chez METRO", "...to Netflix."
    const m = /\b(?:at|chez|to|from|@)\s+(.+?)(?=\s+(?:on|with|using|from|for|was|ending|card|via|le)\b|\s*[.;|(]\s|\s*[.;]?$)/i.exec(message);
    if (m && !MONEY.test(m[1]) && !/^(your|card|account|\d)/i.test(m[1])) merchant = m[1];
    else if (title && !GENERIC_TITLE.test(title) && !MONEY.test(title)) merchant = title; // Wallet puts the store on top
  }
  return { amount_cents: amount, currency: currency || 'CAD', merchant: cleanMerchant(merchant) || null };
}

module.exports = { readPurchase };
