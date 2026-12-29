// Spending from any bank: uploaded statements, purchases the phone logs, and repeating bills.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const { parseStatement } = require('../src/statement-parser');
const { readPurchase } = require('../src/notification-parser');
const { cleanMerchant } = require('../src/bank-text');
const { logPhonePurchase } = require('../src/phone-log');
const { addDueBills, dueDate } = require('../src/bills');
const { syncItem } = require('../src/plaid');

const TODAY = '2026-12-28';
const parse = text => parseStatement(Buffer.from(text), { today: TODAY });
const brief = r => r.rows.map(x => [x.date, x.amount_cents]);

async function start() {
  const db = openDb(':memory:');
  const server = await new Promise(r => { const s = createApp({ db }).listen(0, () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, path, body, profile) => {
    const res = await fetch(base + path, {
      method, headers: { 'content-type': 'application/json', ...(profile ? { 'X-Profile': String(profile) } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  };
  return { db, api, close: () => server.close() };
}
const b64 = s => Buffer.from(s).toString('base64');

const RBC = `"Account Type","Account Number","Transaction Date","Cheque Number","Description 1","Description 2","CAD$","USD$"
Chequing,01234-5678901,12/1/2026,,"Contactless Interac purchase - 1234","NO FRILLS #55 LONDON ON",-45.20,,
Chequing,01234-5678901,12/2/2026,,"e-Transfer sent","SAM ROOMMATE",-600.00,,
Chequing,01234-5678901,12/3/2026,,"Payroll Deposit","ACME INC",1500.00,,
Chequing,01234-5678901,12/5/2026,,"Online Banking payment - 5555","RBC VISA",-120.00,,
Chequing,01234-5678901,12/6/2026,,"ATM withdrawal - AB123456","",-40.00,,
Visa,4510123412349876,12/4/2026,,"TIM HORTONS #1234 LONDON ON",,-4.50,,
Visa,4510123412349876,12/4/2026,,"TIM HORTONS #1234 LONDON ON",,-4.50,,
Visa,4510123412349876,12/5/2026,,"PAYMENT - THANK YOU / PAIEMENT - MERCI",,120.00,,
Visa,4510123412349876,12/8/2026,,"WINNERS 123 LONDON ON",,-60.00,,
Visa,4510123412349876,12/10/2026,,"WINNERS 123 LONDON ON",,20.00,,
`;

test('reads the files different banks give you', () => {
  // With titles, negative = money out
  assert.equal(parse(RBC).bank, 'RBC');
  assert.deepEqual(brief(parse(RBC)).slice(0, 3), [['2026-12-01', 4520], ['2026-12-02', 60000], ['2026-12-03', -150000]]);
  assert.deepEqual(parse(RBC).rows[5].account, { name: 'Visa', mask: '9876', type: 'credit' });
  // No titles: date, description, debit, credit, balance (TD style)
  assert.deepEqual(brief(parse('12/20/2026,NO FRILLS,30.10,,969.90\n12/21/2026,PAYROLL,,500.00,1469.90\n')), [['2026-12-20', 3010], ['2026-12-21', -50000]]);
  // ...even when nothing was deposited
  assert.deepEqual(brief(parse('12/20/2026,NO FRILLS,30.10,,969.90\n12/21/2026,ESSO,20.00,,949.90\n')), [['2026-12-20', 3010], ['2026-12-21', 2000]]);
  // No titles, no balance (CIBC style)
  assert.deepEqual(brief(parse('2026-12-20,"METRO, LONDON",12.00,\n2026-12-19,REFUND,,5.00\n')), [['2026-12-20', 1200], ['2026-12-19', -500]]);
  // Title lines above, dates like 20261220 (BMO style)
  assert.deepEqual(brief(parse('Following data is valid as of 20261228\n\nFirst Bank Card,Transaction Type,Date Posted, Transaction Amount,Description\n\'500766\',DEBIT,20261220,-15.25,[SO]SUBWAY\n\'500766\',CREDIT,20261221,100.0,DEPOSIT\n')), [['2026-12-20', 1525], ['2026-12-21', -10000]]);
  // Credit card files where purchases are positive (Amex style)
  assert.deepEqual(brief(parse('Date,Description,Amount\n20 Dec 2026,UBER EATS,25.00\n21 Dec 2026,PAYMENT RECEIVED - THANK YOU,-200.00\n')), [['2026-12-20', 2500], ['2026-12-21', -20000]]);
  // Semicolons, French titles and number style
  assert.deepEqual(brief(parse('Date;Description;Débit;Crédit\n2026-12-20;Métro;1 234,56;\n2026-12-21;Paie;;10,00\n')), [['2026-12-20', 123456], ['2026-12-21', -1000]]);
  // Day/month dates, worked out from the 25th
  assert.deepEqual(brief(parse('Date,Description,Amount\n03/12/2026,ESSO,-10.00\n25/12/2026,ESSO,-11.00\n')), [['2026-12-03', 1000], ['2026-12-25', 1100]]);
  // Pending ones are left out
  assert.equal(parse('Date,Description,Status,Type of Transaction,Amount\n2026-12-20,ESSO,Posted,Debit,10.00\n2026-12-21,ESSO,Pending,Debit,12.00\n').rows.length, 1);
});

test('reads OFX/QFX files', () => {
  const ofx = `OFXHEADER:100\n<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CURDEF>CAD<CCACCTFROM><ACCTID>4510123412349876</CCACCTFROM><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261220120000[-5:EST]<TRNAMT>-19.99<FITID>1<NAME>NETFLIX.COM<MEMO>A &amp; B</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261221<TRNAMT>50.00<FITID>2<NAME>PAYMENT - THANK YOU</STMTTRN></BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></OFX>`;
  const r = parse(ofx);
  assert.deepEqual(brief(r), [['2026-12-20', 1999], ['2026-12-21', -5000]]);
  assert.deepEqual(r.rows[0].account, { name: 'Credit card', mask: '9876', type: 'credit' });
  assert.equal(r.rows[0].description, 'NETFLIX.COM A & B');
});

test('files it cannot read give a helpful message', () => {
  assert.throws(() => parse('%PDF-1.7 ...'), /PDF statements can't be read yet/);
  assert.throws(() => parse('PK\u0003\u0004'), /CSV/);
  assert.throws(() => parse('hello,world\nfoo,bar\n'), /Couldn't find dates and amounts/);
  assert.throws(() => parse(''), /empty/);
});

test('upload: preview, import, duplicates, undo', async t => {
  const { db, api, close } = await start();
  t.after(close);
  const file = { filename: 'rbc.csv', content_base64: b64(RBC) };

  const preview = (await api('POST', '/api/imports/preview', file)).body;
  assert.equal(preview.rows.length, 10);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions').get().n, 0, 'preview saves nothing');
  const row = i => preview.rows[i];
  assert.deepEqual([row(0).label, row(0).category.name], ['No Frills', 'Grocery']);
  assert.equal(row(1).excluded_reason, null);          // e-transfer sent counts...
  assert.equal(row(1).needs_review, true);             // ...but you're asked to check it
  assert.equal(row(2).excluded_reason, 'income');
  assert.equal(row(3).excluded_reason, 'transfer');    // paying off the Visa
  assert.equal(row(4).excluded_reason, 'transfer');    // cash withdrawal
  assert.deepEqual([row(5).label, row(5).category.name], ['Tim Hortons', 'Food']);
  assert.equal(row(7).excluded_reason, 'transfer');
  assert.equal(row(9).excluded_reason, null, 'refund with a matching purchase in the same file counts');

  const done = (await api('POST', '/api/imports', file)).body;
  assert.equal(done.added, 10);
  const summary = (await api('GET', '/api/summary?month=2026-12')).body;
  assert.equal(summary.total_spent, 45.2 + 600 + 4.5 + 4.5 + 60 - 20);

  // Same file again: nothing new. An overlapping longer file: only the new line.
  assert.ok((await api('POST', '/api/imports/preview', file)).body.rows.every(r => r.duplicate === 'Already uploaded'));
  assert.equal((await api('POST', '/api/imports', file)).body.added, 0);
  const longer = { filename: 'rbc2.csv', content_base64: b64(RBC + 'Visa,4510123412349876,12/11/2026,,"TIM HORTONS #1234 LONDON ON",,-4.50,,\n') };
  assert.equal((await api('POST', '/api/imports', longer)).body.added, 1);

  // Full account numbers are never stored in the accounts list
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM accounts').all()).includes('451012341234'));

  // Undo removes only that upload
  const list = (await api('GET', '/api/imports')).body;
  assert.equal(list.length, 2);
  assert.equal((await api('DELETE', `/api/imports/${done.import_id}`)).body.removed, 10);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions').get().n, 1);

  // Flip swaps money in and out; bad files come back as a readable 400
  assert.equal((await api('POST', '/api/imports/preview', { ...file, flip: true })).body.rows[0].amount, -45.2);
  const bad = await api('POST', '/api/imports/preview', { content_base64: b64('nope') });
  assert.equal(bad.status, 400);
  // Another person can't undo it
  await api('POST', '/api/profiles', { name: 'Sam' });
  assert.equal((await api('DELETE', `/api/imports/${list[0].id}`, null, 2)).status, 404);
});

test('a statement does not double up what the phone already logged', async t => {
  const { db, api, close } = await start();
  t.after(close);
  logPhonePurchase(db, 1, { amount: '$45.20', merchant: 'No Frills' }, { now: Date.parse('2026-11-30T18:00:00') });
  await api('POST', '/api/transactions', { amount: 4.5, description: 'Coffee', payment_method: 'cash', date: '2026-12-04' });
  const file = { filename: 'rbc.csv', content_base64: b64(RBC) };
  const rows = (await api('POST', '/api/imports/preview', file)).body.rows;
  assert.match(rows[0].duplicate, /by your phone: No Frills/);
  assert.equal(rows[5].duplicate, null, 'a cash coffee is not the same as a card coffee');
  assert.equal((await api('POST', '/api/imports', file)).body.added, 9);
  // Skip one, force the duplicate in
  const again = await api('POST', '/api/imports', { ...file, include: [0] });
  assert.equal(again.body.added, 1);
});

test('reads purchases from tap-to-pay and notifications', () => {
  const ok = (body, cents, merchant) => {
    const r = readPurchase(body);
    assert.deepEqual([r.amount_cents, r.merchant], [cents, merchant], JSON.stringify([body, r]));
  };
  ok({ amount: '$12.50', merchant: 'NO FRILLS #12' }, 1250, 'No Frills');
  ok({ amount: 'CA$1,012.50', merchant: 'IKEA' }, 101250, 'Ikea');
  ok({ amount: '12,50 $', merchant: 'Café Olé' }, 1250, 'Café Olé');
  ok({ amount: 8, merchant: 'Presto' }, 800, 'Presto');
  ok({ title: 'NO FRILLS', text: '$45.20 with RBC Visa' }, 4520, 'No Frills');
  ok({ title: 'RBC', text: 'A purchase of $23.10 was made at SHOPPERS DRUG MART on your card ending in 1234. Available credit: $900.00' }, 2310, 'Shoppers Drug Mart');
  ok({ title: 'Purchase alert', text: 'You spent $5.00 at Bob\'s Diner.' }, 500, "Bob's Diner");
  ok({ text: '$9.99 card purchase' }, 999, null);
  for (const text of ['Your payment of $200.00 was received', 'Purchase of $20.00 at ESSO was declined', 'Your security code is 123456',
    'Sam sent you $50.00', 'Refund of $20.00 from ZARA', 'Low balance: you have $12.00', 'Your statement is ready']) {
    assert.ok(readPurchase({ title: 'RBC', text }).skipped, text);
  }
  assert.ok(readPurchase({}).skipped);
  assert.ok(readPurchase({ amount: '$0.00', merchant: 'x' }).skipped);
});

test('phone logging: secret address, sorting, and no double reports', async t => {
  const { db, api, close } = await start();
  t.after(close);
  const { path } = (await api('GET', '/api/phone-log')).body;
  assert.match(path, /^\/log\/[a-z2-9]{16}$/);
  assert.match((await api('GET', path)).body, /It works/);
  assert.equal((await api('POST', '/log/wrongwrongwrong1', { amount: '$1', merchant: 'x' })).status, 404);

  assert.equal((await api('POST', path, { amount: '$12.50', merchant: 'NO FRILLS' })).body.logged, true);
  assert.equal((await api('POST', path, { title: 'No Frills', text: '$12.50 RBC Visa' })).body.logged, false, 'tap + notification = one purchase');
  let txs = (await api('GET', '/api/transactions')).body;
  assert.equal(txs.length, 1);
  assert.deepEqual([txs[0].label, txs[0].category.name, txs[0].origin], ['No Frills', 'Grocery', 'phone']);

  // Two real purchases, each reported twice, minutes apart
  const at = m => ({ now: Date.now() + m * 60000 });
  const bus = [logPhonePurchase(db, 1, { amount: '$3.30', merchant: 'Presto' }, at(1)), logPhonePurchase(db, 1, { title: 'Presto', text: '$3.30' }, at(1.1)),
    logPhonePurchase(db, 1, { amount: '$3.30', merchant: 'Presto' }, at(5)), logPhonePurchase(db, 1, { title: 'Presto', text: '$3.30' }, at(5.1))];
  assert.deepEqual(bus.map(b => b.logged), [true, false, true, false]);

  // Long numbers are never kept in the log, and a new address turns the old one off
  await api('POST', path, { text: 'Card 4510123412341234 security code 998877 $5.00' });
  assert.ok(!/\d{6}/.test(JSON.stringify(db.prepare('SELECT detail FROM phone_log').all())));
  await api('POST', '/api/phone-log/reset');
  assert.equal((await api('POST', path, { amount: '$1', merchant: 'x' })).status, 404);

  // A friend's address adds to the friend's profile
  await api('POST', '/api/profiles', { name: 'Sam' });
  const sam = (await api('GET', '/api/phone-log', null, 2)).body;
  await api('POST', sam.path, { amount: '$7', merchant: 'Subway' });
  assert.equal((await api('GET', '/api/transactions', null, 2)).body.length, 1);
});

test('when Plaid reports a purchase the phone already logged, it counts once', async () => {
  const db = openDb(':memory:');
  createApp({ db });
  logPhonePurchase(db, 1, { amount: '$20.00', merchant: 'ESSO' }, { now: Date.parse('2026-12-10T12:00:00') });
  const food = db.prepare(`SELECT id FROM categories WHERE key = 'food' AND user_id = 1`).get().id;
  db.prepare(`UPDATE transactions SET category_id = ?, category_source = 'user', custom_label = 'Road snacks', note = 'trip'`).run(food);
  db.prepare(`INSERT INTO plaid_items (user_id, item_id, access_token) VALUES (1, 'i', 'a')`).run();
  const tx = (id, amount, date, name) => ({ transaction_id: id, account_id: 'acc', amount, date, name, merchant_name: name, iso_currency_code: 'CAD',
    personal_finance_category: { primary: 'TRANSPORTATION', detailed: 'TRANSPORTATION_GAS', confidence_level: 'HIGH' } });
  const plaid = { transactions: { sync: async () => ({ added: [tx('a', 20, '2026-12-12', 'Esso'), tx('b', 20, '2026-12-13', 'Shell')], modified: [], removed: [],
    accounts: [{ account_id: 'acc', name: 'Visa', type: 'credit' }], has_more: false, next_cursor: 'c' }) } };
  await syncItem(db, plaid, db.prepare('SELECT * FROM plaid_items').get());
  const counted = db.prepare('SELECT * FROM transactions WHERE excluded = 0 ORDER BY date').all();
  assert.equal(counted.length, 2);
  assert.deepEqual([counted[0].custom_label, counted[0].note, counted[0].category_id], ['Road snacks', 'trip', food]);
  assert.equal(db.prepare(`SELECT excluded_reason r FROM transactions WHERE origin = 'phone'`).get().r, 'duplicate');
  createApp({ db }); // re-sorting on restart must not bring the duplicate back
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions WHERE excluded = 0').get().n, 2);
});

test('repeating bills', async t => {
  assert.deepEqual([0, 1, 2, 3].map(n => dueDate({ start_date: '2027-01-31', frequency: 'monthly' }, n)), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  assert.equal(dueDate({ start_date: '2026-12-25', frequency: 'biweekly' }, 1), '2027-01-08');
  assert.equal(dueDate({ start_date: '2028-02-29', frequency: 'yearly' }, 1), '2029-02-28');

  const { db, api, close } = await start();
  t.after(close);
  const today = new Date().toLocaleDateString('en-CA');
  const rent = (await api('POST', '/api/bills', { name: 'Rent', amount: 900, frequency: 'monthly', next_date: today })).body;
  assert.ok(rent.next_date > today);
  let txs = (await api('GET', '/api/transactions')).body;
  assert.deepEqual(txs.map(x => [x.label, x.amount, x.origin, x.category.name]), [['Rent', 900, 'bill', 'Utilities']]);
  await api('GET', '/api/summary');
  assert.equal((await api('GET', '/api/transactions')).body.length, 1, 'only added once');
  assert.equal((await api('GET', '/api/summary')).body.subscriptions.estimated_monthly_cost, 900);

  // Months later it catches up, once per month
  const twoMonths = dueDate({ start_date: today, frequency: 'monthly' }, 2);
  assert.equal(addDueBills(db, 1, twoMonths), 2);
  assert.equal(addDueBills(db, 1, twoMonths), 0);

  // Editing the amount keeps the schedule and doesn't re-add anything
  const before = db.prepare('SELECT COUNT(*) n FROM transactions').get().n;
  const edited = (await api('PATCH', `/api/bills/${rent.id}`, { amount: 950 })).body;
  assert.equal(edited.amount, 950);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions').get().n, before);

  assert.equal((await api('POST', '/api/bills', { name: 'X', amount: 5, frequency: 'monthly', next_date: '2026-13-45' })).status, 400);
  assert.equal((await api('POST', '/api/bills', { name: '', amount: 5, frequency: 'monthly', next_date: today })).status, 400);
  assert.equal((await api('DELETE', `/api/bills/${rent.id}`)).status, 204);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions').get().n, before, 'past ones stay');
});

test('store names are cleaned up', () => {
  assert.equal(cleanMerchant('Contactless Interac purchase - 1234 NO FRILLS #55 LONDON ON'), 'No Frills');
  assert.equal(cleanMerchant('SQ *JOES COFFEE'), 'Joes Coffee');
  assert.equal(cleanMerchant('UBER EATS TORONTO ON'), 'Uber Eats');
  assert.equal(cleanMerchant('   '), null);
});
