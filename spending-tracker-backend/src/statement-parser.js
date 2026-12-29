// Turns a file downloaded from a bank's website into a list of transactions.
// Understands CSV (any bank, with or without column titles) and OFX/QFX/QBO files.
//
// Every row comes out as:
//   { date: 'YYYY-MM-DD', amount_cents, currency, description, account: { name, mask, type } }
// where amount_cents is positive for money OUT (spending) and negative for money IN.

class StatementError extends Error {}

// ---------- Reading the raw file ----------

function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(buffer); // older French/English bank exports
  }
}

function parseCsv(text) {
  // Pick the separator that appears most in the first lines (some banks use ; or tabs)
  const sample = text.split(/\r?\n/).slice(0, 15).join('\n').replace(/"[^"]*"/g, '');
  const delimiter = [',', ';', '\t'].map(d => [d, sample.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (ch === delimiter) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows.filter(r => r.some(c => c !== ''));
}

// ---------- Numbers and dates ----------

// "$1,234.56", "(45.00)", "45.00-", "-45", "1 234,56 $" -> cents. Anything else -> null.
function parseMoney(value) {
  let s = String(value ?? '').trim().replace(/[\u2212\u2013]/g, '-');
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/(CAD|USD|CA|US|C)?\s*\$|\b(CAD|USD)\b/gi, '').replace(/[\s\u00a0\u202f]/g, '');
  if (/^-|-$/.test(s)) { negative = !negative; s = s.replace(/^-|-$/g, ''); }
  s = s.replace(/^\+/, '');
  if (!/^\d[\d.,']*$|^[.,]\d+$/.test(s)) return null;
  if (/,\d{1,2}$/.test(s)) s = s.replace(/[.']/g, '').replace(',', '.'); // 1.234,56
  else s = s.replace(/[,']/g, '');
  if (!/^\d*(\.\d+)?$/.test(s)) return null;
  const cents = Math.round(Number(s) * 100);
  if (!Number.isFinite(cents)) return null;
  return negative ? -cents : cents;
}

const MONTHS = {
  jan: 1, feb: 2, fev: 2, mar: 3, apr: 4, avr: 4, may: 5, mai: 5, jun: 6, juin: 6, jul: 7, juil: 7,
  aug: 8, aou: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const plain = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const pad = n => String(n).padStart(2, '0');
function isoDate(y, m, d) {
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 1990 || y > 2100 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
// order: 'mdy' or 'dmy', only matters for dates like 03/04/2026
function parseDate(value, order = 'mdy') {
  const s = plain(value).replace(/\s+\d{1,2}:\d{2}.*$/, '').replace(/t\d{2}:\d{2}.*$/, '');
  let m;
  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s))) return isoDate(+m[1], +m[2], +m[3]);
  if ((m = /^(20\d{2})(\d{2})(\d{2})$/.exec(s))) return isoDate(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/.exec(s))) {
    return order === 'dmy' ? isoDate(+m[3], +m[2], +m[1]) : isoDate(+m[3], +m[1], +m[2]);
  }
  const month = w => MONTHS[w.slice(0, 4)] || MONTHS[w.slice(0, 3)];
  if ((m = /^(\d{1,2})[ -]([a-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/.exec(s)) && month(m[2])) return isoDate(+m[3], month(m[2]), +m[1]);
  if ((m = /^([a-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(s)) && month(m[1])) return isoDate(+m[3], month(m[1]), +m[2]);
  return null;
}

// 03/04/2026: March 4 or April 3? Look at the whole column. Dates in the future or a "month" above 12 rule one out.
function dateOrder(values, today) {
  const fits = order => values.every(v => { const d = parseDate(v, order); return d && d <= today; });
  const mdy = fits('mdy'), dmy = fits('dmy');
  if (mdy && !dmy) return { order: 'mdy', sure: true };
  if (dmy && !mdy) return { order: 'dmy', sure: true };
  const same = values.every(v => parseDate(v, 'mdy') === parseDate(v, 'dmy'));
  return { order: 'mdy', sure: same };
}

// ---------- Finding the columns ----------

const COLUMNS = {
  date: ['transaction date', 'date', 'trans date', 'trans. date', 'date posted', 'posted date', 'posting date', 'date de transaction', 'date de l\'operation'],
  amount: ['amount', 'transaction amount', 'cad$', 'amount (cad)', 'amount cad', 'montant', 'cad', 'amount ($)'],
  debit: ['debit', 'withdrawals', 'withdrawal', 'funds out', 'money out', 'retrait', 'retraits', 'debit amount', 'charge', 'charges', 'paid out', 'withdrawals ($)', 'debits', 'debit ($)'],
  credit: ['credit', 'deposits', 'deposit', 'funds in', 'money in', 'depot', 'depots', 'credit amount', 'payment', 'payments', 'paid in', 'deposits ($)', 'credits', 'credit ($)'],
  usd: ['usd$', 'usd'],
  type: ['type of transaction', 'debit/credit', 'credit/debit', 'transaction type', 'transaction'],
  accountType: ['account type'],
  accountNumber: ['account number', 'card number', 'card no.', 'card #', 'first bank card', 'account', 'account no.'],
  currency: ['currency', 'devise'],
  status: ['status'],
};
const DESCRIPTIONS = ['description', 'description 1', 'description 2', 'sub-description', 'sub description', 'merchant', 'merchant name',
  'name', 'memo', 'details', 'transaction details', 'payee', 'libelle', 'narrative', 'transaction description'];

function readHeader(row) {
  const cells = row.map(plain);
  const cols = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    for (const n of names) { // earlier names win: "transaction date" over "posting date"
      const i = cells.indexOf(n);
      if (i >= 0) { cols[key] = i; break; }
    }
  }
  cols.descriptions = cells.map((c, i) => (DESCRIPTIONS.includes(c) ? i : -1)).filter(i => i >= 0);
  const hasMoney = cols.amount !== undefined || cols.debit !== undefined || cols.credit !== undefined;
  return cols.date !== undefined && hasMoney ? cols : null;
}

// No column titles (TD, CIBC, older Scotiabank): work it out from what's in each column.
function guessColumns(rows) {
  const width = Math.max(...rows.map(r => r.length));
  const column = i => rows.map(r => r[i] ?? '');
  const all = [...Array(width).keys()];
  const date = all.find(i => column(i).every(v => parseDate(v, 'mdy') || parseDate(v, 'dmy')));
  if (date === undefined) return null;
  const empty = v => v === '' || v === '-';
  const isMoney = v => parseMoney(v) !== null && /[.,]\d{1,2}\D*$|^-?\d{1,6}$/.test(v);
  const moneyCols = all.filter(i => i !== date && column(i).some(v => !empty(v)) && column(i).every(v => empty(v) || isMoney(v)));
  const text = all.filter(i => i !== date && !moneyCols.includes(i) && column(i).some(v => /[a-z]{2}/i.test(v)));
  const cols = { date, descriptions: text };
  for (const a of moneyCols) {
    const b = a + 1;
    if (moneyCols.includes(b) && rows.every(r => empty(r[a] ?? '') !== empty(r[b] ?? ''))) return { ...cols, debit: a, credit: b };
  }
  // Only debits so far (no deposits in the file): date, description, debit, <empty>, balance
  const full = moneyCols.filter(i => column(i).every(v => !empty(v)));
  if (full.length >= 2 && all.includes(full[0] + 1) && column(full[0] + 1).every(empty)) return { ...cols, debit: full[0], credit: full[0] + 1 };
  if (full.length) return { ...cols, amount: full[0] };
  return null;
}

// ---------- Which way is money out? ----------

const CARD_PAYMENT = /payment\s*-?\s*thank|payment received|paiement\s*-?\s*merci|payment from|\bpreauth(orized)? payment\b/i;

// Some files show purchases as negative (most bank accounts), some as positive (many credit cards).
// Returns 1 if positive numbers are money out, -1 if negative numbers are.
function spendingSign(rows) {
  const payments = rows.filter(r => CARD_PAYMENT.test(r.description));
  if (payments.length) {
    const positive = payments.filter(r => r.raw > 0).length;
    if (positive !== payments.length - positive) return positive > payments.length / 2 ? -1 : 1;
  }
  const negative = rows.filter(r => r.raw < 0).length;
  return negative >= rows.length - negative ? -1 : 1; // most rows on a statement are purchases
}

function accountType(text) {
  const s = plain(text);
  if (/visa|master ?card|amex|credit/.test(s)) return 'credit';
  return 'depository';
}
const lastFour = v => { const d = String(v ?? '').replace(/\D/g, ''); return d.length >= 4 ? d.slice(-4) : null; };

function rowsFromCsv(text, today) {
  const table = parseCsv(text);
  let cols = null, body = table;
  for (let i = 0; i < Math.min(table.length, 25); i++) {
    cols = readHeader(table[i]);
    if (cols) { body = table.slice(i + 1); break; }
  }
  if (!cols) {
    // Skip any title lines above the data
    body = table.filter(r => r.length >= 3 && r.some(c => parseDate(c, 'mdy') || parseDate(c, 'dmy')));
    cols = body.length ? guessColumns(body) : null;
  }
  if (!cols) {
    throw new StatementError("Couldn't find dates and amounts in this file. Download it from your bank as CSV, OFX or QFX and try again.");
  }

  body = body.filter(r => parseDate(r[cols.date], 'mdy') || parseDate(r[cols.date], 'dmy'));
  const { order, sure } = dateOrder(body.map(r => r[cols.date]), today);
  const cell = (r, i) => (i === undefined ? '' : r[i] ?? '');
  const rows = [];
  let unreadable = 0;
  const bySign = new Map(); // rows whose direction depends on the +/- sign, grouped by account
  for (const r of body) {
    const date = parseDate(r[cols.date], order);
    const description = cols.descriptions.map(i => cell(r, i)).filter(v => v && v !== '-')
      .filter((v, i, a) => a.indexOf(v) === i).join(' ').replace(/\s+/g, ' ').trim();
    const typeText = cell(r, cols.type);
    const accountName = cell(r, cols.accountType);
    const mask = lastFour(cell(r, cols.accountNumber));
    const row = {
      date, description: description || typeText || 'Unknown', currency: /usd/i.test(cell(r, cols.currency)) ? 'USD' : 'CAD',
      account: { name: accountName || null, mask, type: accountName ? accountType(accountName) : null },
      pending: /pending/i.test(cell(r, cols.status)),
    };
    let cents = null;
    if (cols.debit !== undefined || cols.credit !== undefined) {
      const out = parseMoney(cell(r, cols.debit)), into = parseMoney(cell(r, cols.credit));
      if (out) cents = Math.abs(out);
      else if (into) cents = -Math.abs(into);
    }
    if (cents === null && cols.amount !== undefined) {
      let raw = parseMoney(cell(r, cols.amount));
      if (raw === null && cols.usd !== undefined) { raw = parseMoney(cell(r, cols.usd)); row.currency = 'USD'; }
      if (raw !== null) {
        if (/^(debit|retrait)$/i.test(plain(typeText))) cents = Math.abs(raw);
        else if (/^(credit|depot)$/i.test(plain(typeText))) cents = -Math.abs(raw);
        else {
          row.raw = raw;
          const key = `${accountName}|${mask}`;
          if (!bySign.has(key)) bySign.set(key, []);
          bySign.get(key).push(row);
        }
      }
    }
    if (!date || (cents === null && row.raw === undefined)) { unreadable++; continue; }
    if (cents !== null) row.amount_cents = cents;
    rows.push(row);
  }
  // RBC's file: money out is always negative, for both chequing and credit cards.
  const rbc = cols.accountType !== undefined && cols.usd !== undefined;
  for (const group of bySign.values()) {
    const sign = rbc ? -1 : spendingSign(group);
    for (const row of group) { row.amount_cents = row.raw * sign; delete row.raw; }
  }
  const warnings = [];
  if (!sure) warnings.push('The dates in this file could be read as month/day or day/month. Check that they look right below.');
  if (unreadable) warnings.push(`${unreadable} line${unreadable === 1 ? '' : 's'} couldn't be read and will be skipped.`);
  return { rows, warnings, bank: rbc ? 'RBC' : null };
}

// ---------- OFX / QFX / QBO (made for Quicken and QuickBooks) ----------

const unescapeXml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

function rowsFromOfx(text) {
  const tag = (block, name) => {
    const m = new RegExp(`<${name}>([^<\\r\\n]*)`, 'i').exec(block);
    return m ? unescapeXml(m[1]).trim() : '';
  };
  const rows = [];
  let unreadable = 0;
  // One file can hold several accounts; each has its own statement block.
  const statements = text.split(/(?=<(?:CC)?STMTTRNRS>)/i).filter(s => /<STMTTRN>/i.test(s));
  for (const s of statements) {
    const credit = /<CCSTMTRS>/i.test(s);
    const account = { name: credit ? 'Credit card' : ({ SAVINGS: 'Savings', CHECKING: 'Chequing' }[tag(s, 'ACCTTYPE').toUpperCase()] || 'Bank account'), mask: lastFour(tag(s, 'ACCTID')), type: credit ? 'credit' : 'depository' };
    const currency = tag(s, 'CURDEF').toUpperCase() || 'CAD';
    for (const block of s.split(/<STMTTRN>/i).slice(1).map(b => b.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0])) {
      const date = parseDate(tag(block, 'DTPOSTED').slice(0, 8));
      const amount = parseMoney(tag(block, 'TRNAMT'));
      const name = tag(block, 'NAME'), memo = tag(block, 'MEMO');
      if (!date || amount === null) { unreadable++; continue; }
      rows.push({
        date, amount_cents: -amount, currency, account, pending: false, // OFX: negative = money out
        description: [name, memo && !name.includes(memo) ? memo : ''].filter(Boolean).join(' ').trim() || 'Unknown',
      });
    }
  }
  return { rows, bank: tag(text, 'ORG') || null, warnings: unreadable ? [`${unreadable} transactions couldn't be read and will be skipped.`] : [] };
}

// ---------- Start here ----------

function parseStatement(buffer, { today = new Date().toLocaleDateString('en-CA') } = {}) {
  if (!buffer?.length) throw new StatementError('This file is empty.');
  if (buffer.subarray(0, 1024).includes('%PDF')) {
    throw new StatementError("PDF statements can't be read yet. On your bank's website, look for Download or Export and pick CSV, OFX or QFX instead.");
  }
  if (buffer[0] === 0x50 && buffer[1] === 0x4b) {
    throw new StatementError('This looks like an Excel or zip file. Download it as CSV instead, or open it in Excel or Numbers and export it as CSV.');
  }
  const text = decodeText(buffer);
  const result = /<OFX>/i.test(text) ? rowsFromOfx(text) : rowsFromCsv(text, today);
  const rows = result.rows.filter(r => r.amount_cents !== 0 && !r.pending);
  const pending = result.rows.filter(r => r.pending).length;
  if (pending) result.warnings.push(`${pending} pending purchase${pending === 1 ? ' was' : 's were'} left out. They'll be in your next download once they go through.`);
  if (!rows.length) throw new StatementError("There aren't any transactions in this file.");
  return { rows, warnings: result.warnings, bank: result.bank };
}

module.exports = { parseStatement, parseCsv, parseMoney, parseDate, StatementError };
