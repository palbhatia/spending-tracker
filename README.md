# Spending Tracker

A spending tracker for iPhone, Android and the web. It sorts purchases into categories, compares each month with the last, and finds subscriptions.

> **Prototype.** It is not deployed and has no login. The server is meant to run on your own computer: anyone who can reach it can see the data. Do not put it online as it is.

## Features

- **Dashboard:** the month's total by category, and what went up or down since last month
- **Bank connections:** through [Plaid](https://plaid.com), with a sandbox mode that uses fake banks
- **Statement upload:** CSV, OFX and QFX files, with a preview, duplicate checks and undo
- **Phone logging:** Apple's Shortcuts app can send purchases as you pay
- **Recurring charges:** finds likely subscriptions, and adds repeating bills on their due date
- **Your own categories:** rename, reorder, recolour, and remember a category for a store
- **Optional AI sorting:** asks Claude about stores Plaid was unsure of

## How it is built

| Folder | What it is |
|---|---|
| [`spending-tracker-app`](spending-tracker-app/README.md) | The app: Expo and React Native |
| [`spending-tracker-backend`](spending-tracker-backend/README.md) | The server: Node.js, Express, SQLite and Plaid |

## Run it

You need Node.js 22.13 or newer, and free sandbox keys from the [Plaid dashboard](https://dashboard.plaid.com) for the bank features.

**1. Start the server**

```bash
git clone https://github.com/palbhatia/spending-tracker.git
cd spending-tracker/spending-tracker-backend
npm install
cp .env.example .env
npm start
```

Add your Plaid keys to `.env` before `npm start` if you want bank connections.

**2. Start the app** in a second terminal, from the `spending-tracker` folder

```bash
cd spending-tracker-app
npm install
npx expo start --web
```

Plaid's bank-connect screen only opens in your own build of the app, not in the browser or Expo Go. See the [iPhone guide](spending-tracker-app/SETUP-IPHONE.md).

## Tests

```bash
cd spending-tracker-backend
npm test
```

The tests cover the server, using Plaid's fake sandbox data. The app's screens have no automated tests.

## Your data

Keys stay in `spending-tracker-backend/.env` and spending is saved in `spending-tracker-backend/data`. Git ignores both. Bank access tokens are not encrypted in the database yet.
