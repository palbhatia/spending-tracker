// Makes sense of raw bank text when there's no Plaid to do it for us:
// statement lines ("Contactless Interac purchase - 1234 NO FRILLS #55") and phone notifications.

const { hintName, hintFor } = require('./merchant-hints');

// Extra hints used only for spending that didn't come through Plaid (Plaid already recognises these).
const EXTRA = [
  ['FOOD_AND_DRINK', /\b(uber ?eats|doordash|skip ?the ?dishes|tim ?hortons?|starbucks|mcdonald'?s?|subway|wendy'?s|burger king|a&w|a & w|kfc|popeyes|harvey'?s|pizza|pizzeria|sushi|shawarma|ramen|pho|taco|burrito|grill|restaurant|resto|cafe|coffee|espresso|bakery|diner|bistro|kitchen|pub|brewery|dairy queen|chipotle|osmow'?s|mary brown'?s|swiss chalet|boston pizza|second cup|booster juice|freshii|dunkin|five guys|bubble tea)\b/i],
  ['TRANSPORTATION', /\b(uber|lyft|parking|impark|indigo park|via rail|taxi|407 ?etr|bike share)\b/i],
  ['LOAN_PAYMENTS_MORTGAGE_PAYMENT', /\bmortgage\b/i],
  ['LOAN_PAYMENTS_OTHER_PAYMENT', /\b(loan|lease|auto finance) (payment|pmt)\b/i],
  ['RENT_AND_UTILITIES_RENT', /\brent\b/i],
  ['GENERAL_SERVICES_INSURANCE', /\binsurance\b/i],
  ['RENT_AND_UTILITIES_OTHER_UTILITIES', /\bhydro\b/i],
  ['BANK_FEES', /\b(monthly fee|service charge|overdraft|nsf fee|interest charge|purchase interest|annual fee)\b/i],
];

// Text that says what kind of payment it was, not where. Removed before showing the store name.
const NOISE = [
  /\b(contactless )?(interac|visa debit|debit|pos|idp|point of sale) (purchase|pur|refund|return|payment)\b( ?- ?\d+)?/gi,
  /\b(misc(ellaneous)?|online|telephone|utility|bill|pre-?authori[sz]ed|preauth|recurring) (payment|debit|bill payment)\b/gi,
  /\bpos (merchandise|transaction)\b/gi,
  /^(sq|tst|sp|pp|paypal|ext|ls)\s*\*\s*/i,
];
const PROVINCE = '(ON|QC|BC|AB|MB|SK|NS|NB|NL|PE|YT|NT|NU)';

// Card purchases end with the city, e.g. "WINNERS 123 LONDON ON". Only removed when a province follows.
const CITY = '(TORONTO|LONDON|OTTAWA|MISSISSAUGA|BRAMPTON|HAMILTON|KITCHENER|WATERLOO|GUELPH|MARKHAM|VAUGHAN|SCARBOROUGH|NORTH YORK|ETOBICOKE|OAKVILLE|BURLINGTON|WINDSOR|KINGSTON|BARRIE|RICHMOND HILL|ST\\.? CATHARINES|MONTREAL|LAVAL|QUEBEC|GATINEAU|VANCOUVER|BURNABY|SURREY|RICHMOND|VICTORIA|CALGARY|EDMONTON|WINNIPEG|REGINA|SASKATOON|HALIFAX|MONCTON|FREDERICTON|ST\\.? JOHN\'?S)';

const titleCase = s => s.toLowerCase().replace(/(^|[\s\-&(/.])([a-z])/g, (_, a, b) => a + b.toUpperCase());

function cleanMerchant(text) {
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  let s = raw;
  for (const r of NOISE) s = s.replace(r, ' ');
  s = s.replace(/#\s*\d+/g, ' ').replace(/\b\d{4,}\b/g, ' ').replace(/\*+/g, ' ')
    .replace(new RegExp(`(\\s+${CITY})?\\s+${PROVINCE}(\\s+(CA|CAN|CANADA))?\\s*$`, 'i'), ' ')
    .replace(/\s+/g, ' ').replace(/^[\s\-:,.]+|[\s\-:,]+$/g, '');
  // "PRESTO" and "NO FRILLS" style names we know get their proper spelling, unless Uber Eats etc. should win
  const extra = EXTRA[0][1].exec(s);
  if (!extra) { const known = hintName(s); if (known) return known; }
  if (!s) return null;
  const letters = s.replace(/[^a-z]/gi, '');
  return (letters === letters.toUpperCase() && letters.length > 3 ? titleCase(s) : s).slice(0, 60);
}

// A Plaid-style category code from the text alone. Only the clear cases; the rest is left for the user to check.
function codeFor(...texts) {
  const s = texts.filter(Boolean).join(' ');
  if (EXTRA[0][1].test(s)) return EXTRA[0][0]; // "Uber Eats" before "Uber", "Metro Pizza" before "Metro"
  const hint = hintFor(...texts);
  if (hint) return hint;
  return EXTRA.find(([, r]) => r.test(s))?.[0] || null;
}

// Lines that move money around rather than spend it.
// E-transfers you SEND are kept as spending (they're often rent or splitting a bill) and flagged to check.
function moneyMovement(description, amountCents) {
  const s = String(description || '');
  if (/payment\s*-?\s*thank|paiement\s*-?\s*merci|payment received|\b(visa|mastercard|amex|credit card)\b.*\b(payment|pmt|pymt)\b|\b(payment|pmt|pymt)\b.*\b(visa|mastercard|amex|credit card)\b/i.test(s)
    && !/visa debit/i.test(s)) return 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT';
  if (/\b(atm|abm|cash) withdrawal\b|\bwithdrawal (at )?(atm|abm)\b/i.test(s)) return 'TRANSFER_OUT_WITHDRAWAL';
  if (/e-?transfer/i.test(s)) return amountCents < 0 ? 'TRANSFER_IN' : null;
  if (/\b(online )?(banking )?transfer\b|\btfr\b|\btransfer (to|from)\b/i.test(s)) return amountCents < 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
  if (/\b(contribution|investment|wealthsimple|questrade|tfsa|rrsp|fhsa)\b/i.test(s)) return amountCents < 0 ? 'TRANSFER_IN' : 'TRANSFER_OUT';
  if (amountCents < 0 && /\b(payroll|salary|pay ?cheque|direct deposit|deposit|interest paid|gst|canada (carbon|fed)|osap|ei canada|tax refund)\b/i.test(s)) return 'INCOME';
  return null;
}

module.exports = { cleanMerchant, codeFor, moneyMovement };
