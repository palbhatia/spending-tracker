# Spending Tracker — Backend

The server for the spending tracker app. It connects to banks through Plaid, pulls transactions, sorts
them into categories, works out monthly totals, and finds subscriptions. The phone app (coming next)
will talk to this server; it never talks to Plaid directly.

Starting categories: **Gas/Transportation, Food, Subscriptions, Shopping, Grocery, Utilities, Other**.
Utilities covers bills: hydro, gas, water, rent, phone, internet, insurance, and car/mortgage/loan payments.
Every user can rename, recolour, add or delete them, and change which Plaid categories go where.

---

## Run it on your Mac

You need Node.js 22.13 or newer (`node -v`).

**1. Put the folder in Documents and install**

Unzip `spending-tracker-backend.zip` into Documents, then in Terminal:

```bash
cd ~/Documents/spending-tracker-backend
npm install
```

**2. Add your Plaid keys**

```bash
cp .env.example .env
open -e .env
```

Paste the same `PLAID_CLIENT_ID` and Sandbox `PLAID_SECRET` you used for the quickstart. No quotes. Save.

**3. (Optional) Run the tests**

```bash
npm test
```

You should see `# pass 11` and `# fail 0`. The tests use saved sandbox data, so they don't need internet.

**4. Start the server**

```bash
npm start
```

You should see `✅ Spending tracker backend running at http://localhost:8080`. Leave this window open.

**5. Connect the fake bank and look at your data**

Open a second Terminal window (Cmd + N) and run:

```bash
curl -X POST http://localhost:8080/api/plaid/sandbox-connect
```

This connects First Platypus Bank and pulls its transactions. It can take 10–30 seconds the first time.

Then open these in your browser:

- http://localhost:8080/api/summary — this month's totals per category (the dashboard)
- http://localhost:8080/api/transactions — every transaction with its category
- http://localhost:8080/api/subscriptions — recurring charges it found
- http://localhost:8080/api/categories — your categories

To stop the server: click its Terminal window and press **Ctrl + C**.

---

## Try the other features (in the second Terminal window)

Log a cash expense (the category is picked automatically from the name, or pass `category_id`):

```bash
curl -X POST http://localhost:8080/api/transactions -H "Content-Type: application/json" \
  -d '{"amount": 12.50, "description": "No Frills", "payment_method": "cash"}'
```

Fix a transaction's category and remember it for that merchant (replace `5` with a transaction id and
`2` with a category id from the lists above):

```bash
curl -X PATCH http://localhost:8080/api/transactions/5 -H "Content-Type: application/json" \
  -d '{"category_id": 2, "remember_merchant": true}'
```

Give a transaction your own label (send `"label": ""` to go back to the automatic one):

```bash
curl -X PATCH http://localhost:8080/api/transactions/5 -H "Content-Type: application/json" \
  -d '{"label": "Groceries for the week"}'
```

Rename a category:

```bash
curl -X PATCH http://localhost:8080/api/categories/5 -H "Content-Type: application/json" \
  -d '{"name": "Groceries"}'
```

Add a category:

```bash
curl -X POST http://localhost:8080/api/categories -H "Content-Type: application/json" \
  -d '{"name": "Fun", "icon": "🎉", "color": "#EAB308"}'
```

Pull new transactions from all connected banks:

```bash
curl -X POST http://localhost:8080/api/sync
```

Start over with an empty database: stop the server, delete the `data` folder, start again.

---

## How sorting works

For each transaction, the first rule that applies wins:

1. **You changed it by hand.** That's never overwritten.
2. **Your merchant rule** ("always put Shoppers in Shopping"), created when you fix a transaction with
   `remember_merchant: true`.
3. **Built-in merchant hints** for common Canadian stores and services (No Frills, Loblaws, Petro-Canada,
   Presto, Netflix, Crave...). Edit the list in `src/merchant-hints.js`.
4. **AI** (optional), only for merchants Plaid wasn't confident about.
5. **Your Plaid mapping**: Plaid's category (like `FOOD_AND_DRINK_GROCERIES`) → your category. Defaults
   are in `src/defaults.js`.
6. **Other.**

Low-confidence guesses get `needs_review: true` so the app can ask the user to check them.

**Not counted as spending** (each gets an `excluded_reason`):
- `transfer`: moving money between your own accounts, and credit card payments
- `income`: paycheques and other income
- `not_a_spending_account`: anything on a loan or investment account. Only chequing, savings and
  credit card transactions count. A loan account just mirrors the payment you made from chequing.
- `money_in`: deposits and e-transfers in. Money coming in only counts as a refund when it's from a store.
- `unmatched_refund`: a "refund" with no purchase at least that big from the same store in the 120 days before it.

They're still stored and visible (`?include_excluded=1`), just left out of totals, so money isn't
counted twice. A user can override this on any transaction.

**Labels:** every transaction has a `label` saying where the money went: the store name ("No Frills"),
a clean name for messy bank text ("PREAUTHORIZED DEBIT LONDON HYDRO" → "London Hydro"), or a readable
bill name when the bank only says "Monthly payment" ("Car payment", "Mortgage", "Phone bill").
Users can set their own label on any transaction.

**Where the money went:** in `/api/summary`, each category has `places`: the stores or bills inside it
with their totals, biggest first (e.g. Grocery → No Frills $30, Metro $15.25).

**Amounts:** positive = money spent, negative = refund (refunds reduce that category's total).

---

## All endpoints

| Method | Path | What it does |
|---|---|---|
| POST | `/api/plaid/link-token` | Get a token to open Plaid's bank-connect screen (used by the phone app) |
| POST | `/api/plaid/exchange` | `{public_token}` from Plaid → saves the bank connection and syncs |
| POST | `/api/plaid/sandbox-connect` | Sandbox only: connect the fake bank with no app needed |
| POST | `/api/sync` | Pull new transactions for all connected banks |
| GET | `/api/accounts` | Connected bank accounts |
| GET | `/api/transactions` | `?month=2026-11` `&category_id=` `&needs_review=1` `&include_excluded=1` |
| POST | `/api/transactions` | Add a manual/cash expense `{amount, description, date?, category_id?, payment_method?, note?}` |
| PATCH | `/api/transactions/:id` | `{category_id, remember_merchant}`, `{label}`, `{excluded}`, `{note}`, `{reset_category: true}`; manual entries also `{amount, date, description}` |
| DELETE | `/api/transactions/:id` | Delete a manual entry |
| GET | `/api/summary` | `?month=2026-11` totals per category, the places inside each, and last month for comparison |
| GET/POST | `/api/categories` | List / add categories |
| PATCH | `/api/categories/:id` | Rename, change icon, colour, order |
| DELETE | `/api/categories/:id` | `?move_to=<id>` where its transactions go (default Other). Other can't be deleted |
| GET | `/api/mappings` | Which Plaid category goes to which of your categories |
| PUT/DELETE | `/api/mappings/:plaid_code` | Change or remove one mapping `{category_id}` |
| GET | `/api/merchant-rules` | Your saved merchant rules |
| DELETE | `/api/merchant-rules/:merchant_key` | Remove a rule |
| GET | `/api/subscriptions` | Recurring charges (suggested + confirmed) with next expected date |
| POST | `/api/subscriptions/:id/confirm` | It's recurring. Moves its charges to Subscriptions (bills stay in Utilities) |
| POST | `/api/subscriptions/:id/dismiss` | Not a subscription, stop suggesting it |
| POST | `/api/ai/categorize` | Ask AI about low-confidence merchants (needs `ANTHROPIC_API_KEY`) |

---

## Spending from any bank

| Method | Path | What it does |
|---|---|---|
| POST | `/api/imports/preview` | `{filename, content_base64, flip?}` reads a CSV/OFX/QFX file, saves nothing |
| POST | `/api/imports` | Same, plus `skip` / `include` line numbers. Saves the transactions |
| GET / DELETE | `/api/imports`, `/api/imports/:id` | List uploads / undo one |
| GET | `/api/phone-log` | Your private address for the Shortcuts app, and what the phone sent lately |
| POST | `/log/<your key>` | Used by the Shortcut: `{amount, merchant}` or `{title, text}` |
| GET / POST / PATCH / DELETE | `/api/bills` | Repeating bills |

## Files

```
src/server.js          starts the server
src/app.js             all the API routes
src/db.js              database tables + default setup for new users
src/defaults.js        starting categories, Plaid mapping, what counts as a transfer
src/merchant-hints.js  known Canadian merchants
src/categorize.js      the sorting rules above
src/plaid.js           talking to Plaid (connect, sync)
src/subscriptions.js   recurring charge detection
src/ai.js              optional AI sorting
src/statement-parser.js     reads bank files
src/imports.js              preview, duplicates, saving
src/bank-text.js            store names from raw bank text
src/notification-parser.js  reads purchases out of notifications
src/phone-log.js            purchases sent by the phone
src/matching.js             spots the same purchase arriving twice
src/bills.js                repeating bills
test/                  automated tests using real sandbox data
```

## Real banks (Plaid Trial plan)

1. In `.env`, set `PLAID_ENV=production` and replace `PLAID_SECRET` with your **Production** secret.
2. Restart the server. It now says `Plaid environment: production` and uses `data/app-production.db`,
   so none of the fake test transactions come along. Switch back to `sandbox` any time; both are kept.
3. Connect banks from the app's custom build (Settings → Connect a bank). The Trial plan allows 10 bank
   connections in total, and removing one doesn't give the slot back, so only connect real accounts.

## Profiles (you and a friend)

Each profile has its own banks, transactions, categories and settings. The app picks a profile in
Settings, and sends it to the server as an `X-Profile` header. This is only for testing on your own Mac:
it is not a login, and anyone who can reach the server could switch profiles. Real accounts come later.

## Not built yet (on purpose)

- **Login / multiple users.** Everyone is user 1 for now. The database is already set up per user.
- **Webhooks.** Plaid can tell the server when new transactions arrive. For now, call `/api/sync`.
- **Going online.** This runs on your Mac. Before real users, it moves to a host (e.g. Render or
  Railway), switches SQLite to Postgres, and encrypts the stored bank access tokens.
