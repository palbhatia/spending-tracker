// Starting setup that every new user gets. Users can change ALL of this later
// (rename, recolour, add, delete categories, and re-point the Plaid mapping).
// Nothing in the rest of the code refers to a category by its name.

// Each category has a stable `key` so the code can find a default category
// even after the user renames it. Users' own new categories have key = null.
const DEFAULT_CATEGORIES = [
  { key: 'gas_transportation', name: 'Gas/Transportation', icon: '⛽', color: '#3B82F6' },
  { key: 'food',               name: 'Food',               icon: '🍔', color: '#F97316' },
  { key: 'subscriptions',      name: 'Subscriptions',      icon: '🔁', color: '#8B5CF6' },
  { key: 'shopping',           name: 'Shopping',           icon: '🛍️', color: '#EC4899' },
  { key: 'grocery',            name: 'Grocery',            icon: '🛒', color: '#22C55E' },
  { key: 'utilities',          name: 'Utilities',          icon: '💡', color: '#EAB308' },
  { key: 'other',              name: 'Other',              icon: '📦', color: '#6B7280' }, // can't be deleted
];

// Plaid category code -> default category key.
// A transaction is matched on Plaid's DETAILED code first, then its PRIMARY
// code, then falls back to "Other". Codes are Plaid's personal_finance_category.
const DEFAULT_MAPPING = {
  // Food
  FOOD_AND_DRINK: 'food',
  FOOD_AND_DRINK_GROCERIES: 'grocery',

  // Shopping
  GENERAL_MERCHANDISE: 'shopping',
  HOME_IMPROVEMENT: 'shopping',

  // Gas / Transportation (gas, transit, Uber, parking, bikes...)
  TRANSPORTATION: 'gas_transportation',
  TRAVEL_FLIGHTS: 'gas_transportation',
  TRAVEL_RENTAL_CARS: 'gas_transportation',

  // Subscriptions (streaming and apps, found by merchant hints, plus anything you confirm as recurring)
  SUBSCRIPTION_SERVICE: 'subscriptions', // our own code, set by merchant hints (Netflix, Spotify...)

  // Utilities and bills: hydro, gas, water, rent, phone, internet, insurance, car/mortgage/loan payments
  RENT_AND_UTILITIES: 'utilities',
  RENT_AND_UTILITIES_TELEPHONE: 'utilities',
  RENT_AND_UTILITIES_INTERNET_AND_CABLE: 'utilities',
  LOAN_PAYMENTS: 'utilities',            // credit card payments are left out separately (see below)
  GENERAL_SERVICES_INSURANCE: 'utilities',

  // Everything else (entertainment, medical, personal care, fees, hotels...) -> Other
};

// Bumped whenever the starting setup changes, so existing users get the new
// defaults once (see upgradeDefaults in db.js) without undoing their own changes.
const DEFAULTS_VERSION = 2;

// Money that moves between your own accounts isn't spending. Counting it would
// double-count (e.g. buying on a credit card, then paying the card off).
// These are stored and visible, just left out of totals. Users can override.
const EXCLUDED_PLAID_CODES = [
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'INCOME',
  'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT',
];

// Bank descriptions that mean "credit card payment" even when Plaid's category misses it.
const CARD_PAYMENT_PATTERNS = [
  /\bpayment\s*-\s*thank/i,
  /\bpayment\s+received\b/i,
  /\bautopay\b/i,
  /\bcredit card .*payment\b/i,
  /\bpymt\b.*\b(visa|mastercard|mc|amex)\b/i,
];

module.exports = { DEFAULT_CATEGORIES, DEFAULT_MAPPING, DEFAULTS_VERSION, EXCLUDED_PLAID_CODES, CARD_PAYMENT_PATTERNS };
