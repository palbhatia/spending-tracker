# Spending tracker

A spending tracker for iPhone, Android and the web.

- [`spending-tracker-app`](spending-tracker-app/README.md): the app (Expo / React Native)
- [`spending-tracker-backend`](spending-tracker-backend/README.md): the server (Node, SQLite, Plaid)

Start the backend first, then the app. Each folder's README has the steps.

Plaid keys go in `spending-tracker-backend/.env`, and spending is saved in `spending-tracker-backend/data`.
Neither is ever uploaded here.
