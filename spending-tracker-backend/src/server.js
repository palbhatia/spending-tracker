// Start the server: `npm start`
require('dotenv').config({ quiet: true });
const { openDb } = require('./db');
const { createApp } = require('./app');
const { createPlaidClient } = require('./plaid');

let plaid = null;
try {
  plaid = createPlaidClient();
} catch (err) {
  console.warn(`⚠️  ${err.message}. Bank features are off until you fix .env (manual entries still work).`);
}

const db = openDb();
const app = createApp({ db, plaid });
const port = Number(process.env.PORT || 8080);

app.listen(port, () => {
  console.log(`✅ Spending tracker backend running at http://localhost:${port}`);
  console.log(`   Plaid environment: ${process.env.PLAID_ENV || 'sandbox'}`);
});
