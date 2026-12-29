// Run with: npm test
// Uses a fake Plaid that replays the real sandbox response, so no internet or keys needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fixture = require('./fixtures/sandbox-sync.json');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

function fakePlaid(pages) {
  const calls = { sync: [] };
  let i = 0;
  return {
    calls,
    link: { createToken: async () => ({ link_token: 'link-sandbox-test' }) },
    sandbox: { createPublicToken: async () => ({ public_token: 'public-sandbox-test' }) },
    item: { exchangePublicToken: async () => ({ access_token: 'access-sandbox-test', item_id: 'item-test' }) },
    transactions: {
      sync: async (req) => {
        calls.sync.push(req);
        const page = pages[Math.min(i++, pages.length - 1)];
        return typeof page === 'function' ? page(req) : page;
      },
    },
  };
}

async function start(plaid) {
  const db = openDb(':memory:');
  const app = createApp({ db, plaid });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, path, body) => {
    const res = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  return { db, api, close: () => server.close() };
}

const notReady = { added: [], modified: [], removed: [], accounts: [], has_more: false, next_cursor: '', transactions_update_status: 'NOT_READY' };
const byMerchant = (txs, m) => txs.filter(t => (t.merchant || '').toLowerCase().includes(m.toLowerCase()));

test('full flow with the real sandbox data', async (t) => {
  const plaid = fakePlaid([notReady, fixture]); // first call: Plaid still loading, then the data
  const { db, api, close } = await start(plaid);
  t.after(close);

  // Connect + first sync (should wait through the NOT_READY response)
  process.env.PLAID_ENV = 'sandbox';
  const conn = await api('POST', '/api/plaid/sandbox-connect', {});
  assert.equal(conn.status, 200, JSON.stringify(conn.body));
  assert.equal(conn.body.sync.added, 48);
  assert.equal(plaid.calls.sync.length, 2);
  assert.equal(plaid.calls.sync[1].options.personal_finance_category_version, 'v2');

  const accounts = await api('GET', '/api/accounts');
  assert.equal(accounts.body.length, 5);

  // Transfers and card payments are hidden from spending
  const all = (await api('GET', '/api/transactions?include_excluded=1')).body;
  assert.equal(all.length, 48);
  const excludedNames = [...new Set(all.filter(x => x.excluded).map(x => x.description))].sort();
  assert.deepEqual(excludedNames, [
    'ACH Electronic CreditGUSTO PAY 123456', 'AUTOMATIC PAYMENT - THANK', 'CD DEPOSIT .INITIAL.',
    'CREDIT CARD 3333 PAYMENT *//', 'INTRST PYMNT',
  ]);

  const spending = (await api('GET', '/api/transactions')).body;
  const cat = m => byMerchant(spending, m)[0].category.name;
  assert.equal(cat("McDonald's"), 'Food');
  assert.equal(cat('Starbucks'), 'Food');
  assert.equal(cat('Uber'), 'Gas/Transportation');
  assert.equal(cat('United Airlines'), 'Gas/Transportation');
  assert.equal(cat('Madison Bicycle'), 'Gas/Transportation');
  assert.equal(cat('FUN'), 'Shopping');          // SparkFun
  assert.equal(cat('Tectra'), 'Utilities');      // internet bill per Plaid
  assert.equal(byMerchant(spending, 'Tectra')[0].label, 'Tectra Inc');
  assert.equal(byMerchant(spending, 'FUN')[0].label, 'FUN');
  assert.equal(cat('Touchstone'), 'Other');      // gym -> personal care -> Other (until confirmed as subscription)
  assert.equal(byMerchant(spending, 'Uber')[0].needs_review, true);           // Plaid said LOW
  assert.equal(byMerchant(spending, "McDonald's")[0].needs_review, false);    // VERY_HIGH

  // Monthly summary: check against an independent calculation from the raw fixture
  const excludedCodes = ['TRANSFER_IN', 'TRANSFER_OUT', 'INCOME', 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT'];
  const expectedNov = fixture.added
    .filter(x => (x.authorized_date || x.date).startsWith('2026-11'))
    .filter(x => !excludedCodes.includes(x.personal_finance_category.primary)
      && !excludedCodes.includes(x.personal_finance_category.detailed)
      && !/PAYMENT - THANK/.test(x.name))
    .reduce((s, x) => s + Math.round(x.amount * 100), 0) / 100;
  const summary = (await api('GET', '/api/summary?month=2026-11')).body;
  assert.equal(summary.total_spent, expectedNov);
  assert.equal(summary.categories.reduce((s, c) => s + c.total, 0).toFixed(2), expectedNov.toFixed(2));
  assert.deepEqual(summary.categories.map(c => c.name),
    ['Gas/Transportation', 'Food', 'Subscriptions', 'Shopping', 'Grocery', 'Utilities', 'Other']);
  assert.ok(summary.last_month_total > 0);
  // Each category lists where the money went
  const foodPlaces = summary.categories.find(c => c.name === 'Food').places;
  assert.deepEqual(foodPlaces.map(p => p.name), ['KFC', "McDonald's", 'Starbucks']);
  assert.equal(foodPlaces[0].total, 500);
  for (const c of summary.categories) {
    assert.equal(c.places.reduce((s, p) => s + p.total, 0).toFixed(2), c.total.toFixed(2), c.name);
  }
  console.log('November summary:', summary.categories.map(c => `${c.name} $${c.total}`).join(', '), `| total $${summary.total_spent}`);

  // Fix a transaction and remember the merchant: every Uber charge moves
  const food = summary.categories.find(c => c.name === 'Food');
  const uber = byMerchant(spending, 'Uber')[0];
  const fixed = await api('PATCH', `/api/transactions/${uber.id}`, { category_id: food.id, remember_merchant: true });
  assert.equal(fixed.body.category.name, 'Food');
  assert.equal(fixed.body.category_source, 'user');
  const ubers = byMerchant((await api('GET', '/api/transactions')).body, 'Uber');
  assert.ok(ubers.every(u => u.category.name === 'Food'));
  assert.ok(ubers.filter(u => u.id !== uber.id).every(u => u.category_source === 'rule' && !u.needs_review));

  // Mark something as "not spending"
  const ex = await api('PATCH', `/api/transactions/${byMerchant(spending, 'KFC')[0].id}`, { excluded: true });
  assert.equal(ex.body.excluded, true);

  // Rename a category: past transactions follow; manual cash entry gets sorted by merchant hint
  const cats = (await api('GET', '/api/categories')).body;
  const grocery = cats.find(c => c.key === 'grocery');
  await api('PATCH', `/api/categories/${grocery.id}`, { name: 'Food at home' });
  const cash = await api('POST', '/api/transactions', { amount: 23.45, description: 'No Frills', date: '2026-11-20' });
  assert.equal(cash.status, 201);
  assert.equal(cash.body.category.name, 'Food at home');
  assert.equal(cash.body.payment_method, 'cash');
  const cash2 = await api('POST', '/api/transactions', { amount: 8, description: 'Haircut tip', date: '2026-11-21' });
  assert.equal(cash2.body.category.name, 'Other');
  assert.equal(cash2.body.needs_review, false);
  const shoppers = await api('POST', '/api/transactions', { amount: 15, description: 'Shoppers Drug Mart', date: '2026-11-21' });
  assert.equal(shoppers.body.category.name, 'Shopping');

  // Validation
  assert.equal((await api('POST', '/api/transactions', { amount: 'abc', description: 'x' })).status, 400);
  assert.equal((await api('POST', '/api/categories', { name: 'food' })).status, 409); // duplicate, case-insensitive
  const other = cats.find(c => c.is_fallback);
  assert.equal((await api('DELETE', `/api/categories/${other.id}`)).status, 400);

  // Add a custom category and point a Plaid category at it
  const travel = (await api('POST', '/api/categories', { name: 'Travel', icon: '✈️' })).body;
  const remap = await api('PUT', '/api/mappings/TRAVEL_FLIGHTS', { category_id: travel.id });
  assert.ok(remap.body.transactions_updated > 0);
  assert.ok(byMerchant((await api('GET', '/api/transactions')).body, 'United').every(u => u.category.name === 'Travel'));

  // Delete a category: its transactions move to Other
  const gas = cats.find(c => c.key === 'gas_transportation');
  const del = await api('DELETE', `/api/categories/${gas.id}`);
  assert.equal(del.body.moved_to, other.id);
  assert.equal(byMerchant((await api('GET', '/api/transactions')).body, 'Madison')[0].category.name, 'Other');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM category_mappings WHERE category_id = ?').get(gas.id).n, 0);

  // Subscriptions: gym and internet bill look monthly; fast food / flights are ignored
  const subs = (await api('GET', '/api/subscriptions')).body;
  const names = subs.map(s => s.name).sort();
  console.log('Detected recurring:', subs.map(s => `${s.name} $${s.amount} ${s.frequency} next ${s.next_date} (${s.confidence})`).join('; '));
  assert.ok(names.includes('Touchstone Climbing'));
  assert.ok(names.includes('Tectra Inc'));
  // Confirming a recurring BILL keeps it in Utilities instead of moving it to Subscriptions
  const internet = subs.find(s => s.name === 'Tectra Inc');
  await api('POST', `/api/subscriptions/${internet.id}/confirm`, {});
  assert.ok(byMerchant((await api('GET', '/api/transactions')).body, 'Tectra').every(x => x.category.name === 'Utilities'));
  assert.ok(!names.includes("McDonald's") && !names.includes('United Airlines') && !names.includes('KFC'));
  const gym = subs.find(s => s.name === 'Touchstone Climbing');
  assert.equal(gym.frequency, 'monthly');
  assert.equal(gym.amount, 78.5);
  const conf = await api('POST', `/api/subscriptions/${gym.id}/confirm`, {});
  assert.equal(conf.body.status, 'confirmed');
  assert.ok(byMerchant((await api('GET', '/api/transactions')).body, 'Touchstone').every(x => x.category.name === 'Subscriptions'));
  const madison = subs.find(s => s.name === 'Madison Bicycle Center');
  if (madison) {
    await api('POST', `/api/subscriptions/${madison.id}/dismiss`);
    assert.ok(!(await api('GET', '/api/subscriptions')).body.some(s => s.name === 'Madison Bicycle Center'));
  }
  const sum2 = (await api('GET', '/api/summary?month=2026-11')).body;
  assert.equal(sum2.subscriptions.confirmed_count, 2);
  assert.equal(sum2.subscriptions.estimated_monthly_cost, 578.5);

  // Give a transaction your own label, then clear it to go back to automatic
  const kfc = byMerchant((await api('GET', '/api/transactions?include_excluded=1')).body, 'KFC')[0];
  assert.equal((await api('PATCH', `/api/transactions/${kfc.id}`, { label: 'Team dinner' })).body.label, 'Team dinner');
  assert.equal((await api('PATCH', `/api/transactions/${kfc.id}`, { label: '' })).body.label, 'KFC');

  // Delete a manual entry; bank ones can't be deleted
  assert.equal((await api('DELETE', `/api/transactions/${cash2.body.id}`)).status, 204);
  assert.equal((await api('DELETE', `/api/transactions/${uber.id}`)).status, 400);
});

test('pending charge that posts keeps the user\'s fix; removed transactions disappear', async (t) => {
  const pending = {
    ...fixture.added.find(x => x.merchant_name === 'Starbucks'),
    transaction_id: 'pending-1', pending: true, amount: 5.75, authorized_date: '2026-11-22', date: '2026-11-22',
  };
  const posted = { ...pending, transaction_id: 'posted-1', pending: false, pending_transaction_id: 'pending-1', date: '2026-11-23' };
  const page = (added, removed = []) => ({ added, modified: [], removed, accounts: [], has_more: false, next_cursor: 'c' + Math.random() });
  const plaid = fakePlaid([page([pending]), page([posted], [{ transaction_id: 'pending-1' }])]);
  const { api, close } = await start(plaid);
  t.after(close);

  await api('POST', '/api/plaid/sandbox-connect', {});
  const tx = (await api('GET', '/api/transactions')).body[0];
  assert.equal(tx.pending, true);
  const shopping = (await api('GET', '/api/categories')).body.find(c => c.key === 'shopping');
  await api('PATCH', `/api/transactions/${tx.id}`, { category_id: shopping.id, note: 'gift card' });

  const sync = await api('POST', '/api/sync');
  assert.equal(sync.body.results[0].removed, 1);
  assert.equal(plaid.calls.sync[1].cursor.startsWith('c'), true); // used the saved cursor
  const after = (await api('GET', '/api/transactions')).body;
  assert.equal(after.length, 1);
  assert.equal(after[0].pending, false);
  assert.equal(after[0].category.name, 'Shopping');
  assert.equal(after[0].category_source, 'user');
  assert.equal(after[0].note, 'gift card');
});

test('paging restarts if Plaid data changes mid-sync', async (t) => {
  const half = n => ({ ...fixture, added: fixture.added.slice(n * 24, n * 24 + 24), has_more: n === 0, next_cursor: 'p' + n });
  let thrown = false;
  const { PlaidError } = require('plaid');
  const plaid = fakePlaid([
    half(0),
    () => { thrown = true; throw new PlaidError({ statusCode: 400, body: { error_code: 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION' } }); },
    half(0), half(1),
  ]);
  const { api, close } = await start(plaid);
  t.after(close);
  const res = await api('POST', '/api/plaid/sandbox-connect', {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.ok(thrown);
  assert.equal(res.body.sync.added, 48);
  assert.equal((await api('GET', '/api/transactions?include_excluded=1')).body.length, 48);
});

test('Plaid errors come back as readable JSON', async (t) => {
  const { PlaidError } = require('plaid');
  const plaid = fakePlaid([]);
  plaid.link.createToken = async () => { throw new PlaidError({ statusCode: 400, body: { error_code: 'INVALID_API_KEYS', error_message: 'invalid client_id or secret provided' } }); };
  const { api, close } = await start(plaid);
  t.after(close);
  const r = await api('POST', '/api/plaid/link-token');
  assert.equal(r.status, 400);
  assert.equal(r.body.plaid_error_code, 'INVALID_API_KEYS');
});

test('AI sorting (with a fake AI response)', async (t) => {
  const plaid = fakePlaid([fixture]);
  const { db, api, close } = await start(plaid);
  t.after(close);
  await api('POST', '/api/plaid/sandbox-connect', {});

  const { categorizeWithAI } = require('../src/ai');
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal((await categorizeWithAI(db, 1)).skipped, true);

  process.env.ANTHROPIC_API_KEY = 'test';
  let prompt = '';
  const fakeFetch = async (_url, init) => {
    prompt = JSON.parse(init.body).messages[0].content;
    const merchants = [...prompt.matchAll(/^(\d+)\. merchant="([^"]*)"/gm)];
    const answers = merchants.map(([, n, m]) => ({
      n: Number(n),
      category: /touchstone/i.test(m) ? 'Subscriptions' : 'Shopping',
      confidence: /touchstone/i.test(m) ? 0.9 : 0.3, // low-confidence answers are ignored
    }));
    return { ok: true, json: async () => ({ content: [{ type: 'text', text: JSON.stringify(answers) }] }) };
  };
  const result = await categorizeWithAI(db, 1, { fetchImpl: fakeFetch });
  delete process.env.ANTHROPIC_API_KEY;
  assert.ok(result.asked > 0);
  assert.equal(result.saved, 1);
  assert.match(prompt, /Gas\/Transportation, Food, Subscriptions, Shopping, Grocery, Utilities, Other/);
  const gym = byMerchant((await api('GET', '/api/transactions')).body, 'Touchstone');
  assert.ok(gym.every(g => g.category.name === 'Subscriptions' && g.category_source === 'ai' && !g.needs_review));
  // Asking again doesn't re-send merchants it already knows
  process.env.ANTHROPIC_API_KEY = 'test';
  const again = await categorizeWithAI(db, 1, { fetchImpl: fakeFetch });
  delete process.env.ANTHROPIC_API_KEY;
  assert.ok(again.asked < result.asked);
});

test('loan accounts, paycheques and deposits are not spending; store refunds are', async (t) => {
  const tx = (id, account_id, amount, merchant_name, primary, detailed, name = merchant_name || 'DEPOSIT') => ({
    transaction_id: id, account_id, amount, merchant_name, name, date: '2026-11-10', authorized_date: '2026-11-10',
    iso_currency_code: 'CAD', pending: false,
    personal_finance_category: { primary, detailed, confidence_level: 'HIGH', version: 'v2' },
  });
  const page = {
    accounts: [
      { account_id: 'chq', name: 'Chequing', type: 'depository', subtype: 'checking', balances: {} },
      { account_id: 'visa', name: 'Visa', type: 'credit', subtype: 'credit card', balances: {} },
      { account_id: 'car', name: 'Car loan', type: 'loan', subtype: 'auto', balances: {} },
    ],
    added: [
      tx('t1', 'chq', 549, 'Monthly payment', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT'),  // real money out
      tx('t2', 'car', -549, 'Monthly payment', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT'), // the loan's mirror copy
      tx('t3', 'car', -810, 'Sweetgreen', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'),
      tx('t4', 'chq', -2000, 'Gusto', 'INCOME', 'INCOME_SALARY'),
      tx('t5', 'chq', -50, null, 'TRANSFER_IN', 'TRANSFER_IN_ACCOUNT_TRANSFER', 'E-TRANSFER FROM MOM'),
      tx('t6', 'chq', -100, null, 'OTHER', 'OTHER_OTHER', 'BRANCH DEPOSIT'),
      tx('t7', 'visa', 80, 'Amazon', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES'),
      tx('t8', 'visa', -30, 'Amazon', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ONLINE_MARKETPLACES'), // refund
      tx('t9', 'visa', 15, 'Sweetgreen', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'),
      tx('t10', 'chq', -811, 'Sweetgreen', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_RESTAURANT'), // "refund" bigger than any purchase
      tx('t11', 'visa', -12, 'Pizza Pizza', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD'),  // refund with no purchase at all
    ],
    modified: [], removed: [], has_more: false, next_cursor: 'x',
  };
  const { api, close } = await start(fakePlaid([page]));
  t.after(close);
  await api('POST', '/api/plaid/sandbox-connect', {});

  const all = (await api('GET', '/api/transactions?include_excluded=1')).body;
  const byAmount = a => all.find(x => x.amount === a);
  assert.equal(byAmount(549).excluded, false);
  assert.equal(byAmount(-549).excluded_reason, 'not_a_spending_account');
  assert.equal(byAmount(-810).excluded_reason, 'not_a_spending_account');
  assert.equal(byAmount(-2000).excluded_reason, 'income');
  assert.equal(byAmount(-50).excluded_reason, 'transfer');
  assert.equal(byAmount(-100).excluded_reason, 'money_in');
  assert.equal(byAmount(-30).excluded, false);
  assert.equal(byAmount(-811).excluded_reason, 'unmatched_refund');
  assert.equal(byAmount(-12).excluded_reason, 'unmatched_refund');
  assert.equal(byAmount(-30).account.type, 'credit');

  const s = (await api('GET', '/api/summary?month=2026-11')).body;
  const total = n => s.categories.find(c => c.name === n).total;
  assert.equal(total('Shopping'), 50);  // 80 - 30 refund
  assert.equal(total('Food'), 15);
  assert.equal(total('Utilities'), 549); // the car payment itself
  assert.equal(byAmount(549).label, 'Car payment');
  assert.deepEqual(s.categories.find(c => c.name === 'Utilities').places, [{ name: 'Car payment', total: 549, count: 1 }]);
  assert.equal(byAmount(-30).label, 'Amazon');
  assert.equal(s.total_spent, 614);
});

test('older databases get upgraded automatically', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { DatabaseSync } = require('node:sqlite');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'st-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE transactions (id INTEGER PRIMARY KEY, user_id INTEGER, source TEXT, plaid_transaction_id TEXT,
    account_id TEXT, date TEXT, amount_cents INTEGER, currency TEXT, description TEXT, merchant_name TEXT,
    merchant_key TEXT, logo_url TEXT, payment_method TEXT, plaid_primary TEXT, plaid_detailed TEXT,
    plaid_confidence TEXT, hint_code TEXT, category_id INTEGER, category_source TEXT, needs_review INTEGER DEFAULT 0,
    excluded INTEGER DEFAULT 0, excluded_source TEXT, pending INTEGER DEFAULT 0, note TEXT,
    created_at TEXT, updated_at TEXT)`);
  old.close();
  const db = openDb(file);
  const cols = db.prepare('PRAGMA table_info(transactions)').all().map(c => c.name);
  assert.ok(cols.includes('excluded_reason'));
  createApp({ db }); // starts fine on the upgraded database
});

test('bills get readable labels and Canadian utility companies go to Utilities', async (t) => {
  const tx = (id, amount, merchant_name, name, primary, detailed) => ({
    transaction_id: id, account_id: 'chq', amount, merchant_name, name, date: '2026-11-03', authorized_date: '2026-11-03',
    iso_currency_code: 'CAD', pending: false,
    personal_finance_category: { primary, detailed, confidence_level: 'MEDIUM', version: 'v2' },
  });
  const page = {
    accounts: [{ account_id: 'chq', name: 'Chequing', type: 'depository', subtype: 'checking', balances: {} }],
    added: [
      tx('a', 549, 'Monthly payment', 'Monthly payment', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT'),
      tx('b', 1200, 'Monthly payment', 'Monthly payment', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_MORTGAGE_PAYMENT'),
      tx('c', 84.12, null, 'PREAUTHORIZED DEBIT LONDON HYDRO', 'GENERAL_SERVICES', 'GENERAL_SERVICES_OTHER_GENERAL_SERVICES'),
      tx('d', 65, 'Enbridge Gas', 'ENBRIDGE GAS ONT', 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY'),
      tx('e', 55, null, 'BILL PAYMENT', 'RENT_AND_UTILITIES', 'RENT_AND_UTILITIES_TELEPHONE'),
      tx('f', 45.5, 'Rogers', 'ROGERS *WIRELESS', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_ELECTRONICS'),
      tx('g', 12, 'Taco Bell', 'TACO BELL #123', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_FAST_FOOD'),
      tx('h', 30, 'No Frills', 'NO FRILLS #3021', 'FOOD_AND_DRINK', 'FOOD_AND_DRINK_GROCERIES'),
      tx('i', 15.25, 'Metro', 'METRO 512', 'GENERAL_MERCHANDISE', 'GENERAL_MERCHANDISE_SUPERSTORES'),
    ],
    modified: [], removed: [], has_more: false, next_cursor: 'x',
  };
  const { api, close } = await start(fakePlaid([page]));
  t.after(close);
  await api('POST', '/api/plaid/sandbox-connect', {});
  const txs = (await api('GET', '/api/transactions')).body;
  const one = amount => txs.find(x => x.amount === amount);
  assert.equal(one(549).label, 'Car payment');
  assert.equal(one(1200).label, 'Mortgage');
  assert.equal(one(55).label, 'Phone bill');
  assert.equal(one(65).label, 'Enbridge Gas');
  assert.equal(one(84.12).label, 'London Hydro');
  for (const a of [549, 1200, 84.12, 65, 55, 45.5]) assert.equal(one(a).category.name, 'Utilities', String(a));
  assert.equal(one(12).category.name, 'Food'); // "Taco Bell" is not Bell Canada
  assert.equal(one(15.25).category.name, 'Grocery');

  // Car payment and mortgage are separate: fixing one doesn't touch the other
  const other = (await api('GET', '/api/categories')).body.find(c => c.is_fallback);
  await api('PATCH', `/api/transactions/${one(549).id}`, { category_id: other.id, remember_merchant: true });
  const after = (await api('GET', '/api/transactions')).body;
  assert.equal(after.find(x => x.amount === 549).category.name, 'Other');
  assert.equal(after.find(x => x.amount === 1200).category.name, 'Utilities');

  const s = (await api('GET', '/api/summary?month=2026-11')).body;
  const grocery = s.categories.find(c => c.name === 'Grocery');
  assert.deepEqual(grocery.places.map(p => `${p.name} $${p.total}`), ['No Frills $30', 'Metro $15.25']);
});

test('existing users get Utilities once, without undoing their own changes', async () => {
  const db = openDb(':memory:');
  const { ensureUser } = require('../src/db');
  // Build a user the way the older version did: 6 categories, phone/internet in Subscriptions
  db.exec(`INSERT INTO users (id, defaults_version) VALUES (7, 1)`);
  const cats = ['Gas/Transportation:gas_transportation', 'Food:food', 'Subscriptions:subscriptions',
    'Shopping:shopping', 'Grocery:grocery', 'Other:other'];
  const id = {};
  cats.forEach((c, i) => {
    const [name, key] = c.split(':');
    id[key] = Number(db.prepare('INSERT INTO categories (user_id, key, name, sort_order, is_fallback) VALUES (7, ?, ?, ?, ?)')
      .run(key, name, i, key === 'other' ? 1 : 0).lastInsertRowid);
  });
  const map = (code, key) => db.prepare('INSERT INTO category_mappings VALUES (7, ?, ?)').run(code, id[key]);
  map('RENT_AND_UTILITIES_TELEPHONE', 'subscriptions');
  map('RENT_AND_UTILITIES_INTERNET_AND_CABLE', 'shopping'); // the user changed this one themselves
  map('LOAN_PAYMENTS', 'other');                            // and this one

  ensureUser(db, 7);
  const after = db.prepare('SELECT name, key, sort_order FROM categories WHERE user_id = 7 ORDER BY sort_order').all();
  assert.deepEqual(after.map(c => c.name), ['Gas/Transportation', 'Food', 'Subscriptions', 'Shopping', 'Grocery', 'Utilities', 'Other']);
  const util = db.prepare(`SELECT id FROM categories WHERE user_id = 7 AND key = 'utilities'`).get().id;
  const m = code => db.prepare('SELECT category_id FROM category_mappings WHERE user_id = 7 AND plaid_code = ?').get(code).category_id;
  assert.equal(m('RENT_AND_UTILITIES_TELEPHONE'), util);        // moved (was still the default)
  assert.equal(m('RENT_AND_UTILITIES_INTERNET_AND_CABLE'), id.shopping); // kept the user's choice
  assert.equal(m('LOAN_PAYMENTS'), id.other);                    // kept the user's choice
  assert.equal(m('RENT_AND_UTILITIES'), util);

  // If they delete Utilities later, it doesn't come back
  db.prepare(`DELETE FROM category_mappings WHERE category_id = ?`).run(util);
  db.prepare(`DELETE FROM categories WHERE id = ?`).run(util);
  ensureUser(db, 7);
  assert.equal(db.prepare(`SELECT COUNT(*) n FROM categories WHERE user_id = 7 AND key = 'utilities'`).get().n, 0);
});

test('profiles keep two people completely separate', async (t) => {
  const page = n => ({
    accounts: [{ account_id: `acct-${n}`, name: 'Chequing', type: 'depository', subtype: 'checking', balances: {} }],
    added: [{
      transaction_id: `tx-${n}`, account_id: `acct-${n}`, amount: n === 1 ? 20 : 75, merchant_name: n === 1 ? 'No Frills' : 'Esso',
      name: 'X', date: '2026-11-10', authorized_date: '2026-11-10', iso_currency_code: 'CAD', pending: false,
      personal_finance_category: { primary: 'FOOD_AND_DRINK', detailed: 'FOOD_AND_DRINK_GROCERIES', confidence_level: 'HIGH' },
    }],
    modified: [], removed: [], has_more: false, next_cursor: `c${n}`,
  });
  let call = 0;
  const plaid = fakePlaid([page(1), page(2)]);
  plaid.item.exchangePublicToken = async () => ({ access_token: `access-${++call}`, item_id: `item-${call}` });
  const db = openDb(':memory:');
  const app = createApp({ db, plaid });
  const server = await new Promise(r => { const s = app.listen(0, () => r(s)); });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, path, body, profile) => {
    const headers = { 'content-type': 'application/json' };
    if (profile) headers['X-Profile'] = String(profile);
    const r = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null };
  };

  assert.deepEqual((await api('GET', '/health')).body.plaid_env, 'sandbox');
  assert.deepEqual((await api('GET', '/api/profiles')).body, [{ id: 1, name: 'Me' }]);
  const friend = (await api('POST', '/api/profiles', { name: 'Sam' })).body;
  assert.equal(friend.id, 2);
  await api('PATCH', '/api/profiles/1', { name: 'David' });
  assert.deepEqual((await api('GET', '/api/profiles')).body.map(p => p.name), ['David', 'Sam']);

  await api('POST', '/api/plaid/sandbox-connect', {}, 1);
  await api('POST', '/api/plaid/sandbox-connect', {}, 2);
  const mine = (await api('GET', '/api/transactions', null, 1)).body;
  const theirs = (await api('GET', '/api/transactions', null, 2)).body;
  assert.deepEqual(mine.map(t => t.label), ['No Frills']);
  assert.deepEqual(theirs.map(t => t.label), ['Esso']);
  assert.equal((await api('GET', '/api/accounts', null, 2)).body.length, 1);
  assert.equal((await api('GET', '/api/summary?month=2026-11', null, 1)).body.total_spent, 20);
  assert.equal((await api('GET', '/api/summary?month=2026-11', null, 2)).body.total_spent, 75);

  // Each profile has its own categories: renaming mine doesn't touch theirs
  const myGrocery = (await api('GET', '/api/categories', null, 1)).body.find(c => c.key === 'grocery');
  await api('PATCH', `/api/categories/${myGrocery.id}`, { name: 'Food at home' }, 1);
  assert.ok((await api('GET', '/api/categories', null, 2)).body.some(c => c.name === 'Grocery'));
  // Someone else's category id can't be edited from another profile
  assert.equal((await api('PATCH', `/api/categories/${myGrocery.id}`, { name: 'x' }, 2)).status, 400);
  // Unknown profile falls back to the first one
  assert.equal((await api('GET', '/api/transactions', null, 99)).body[0].label, 'No Frills');
  // Syncing only touches that profile's banks
  const s2 = (await api('POST', '/api/sync', null, 2)).body;
  assert.equal(s2.results.length, 1);
});

test('real-bank mode uses its own database file', () => {
  const { defaultDbFile } = require('../src/db');
  const before = process.env.PLAID_ENV;
  process.env.PLAID_ENV = 'production';
  assert.match(defaultDbFile(), /app-production\.db$/);
  process.env.PLAID_ENV = 'sandbox';
  assert.match(defaultDbFile(), /app\.db$/);
  process.env.PLAID_ENV = before ?? 'sandbox';
});
