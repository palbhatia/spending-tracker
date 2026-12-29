// Known merchants, mostly Canadian, that Plaid may categorize poorly.
// A hint doesn't pick the user's category directly. It corrects the Plaid
// category code, and the user's own mapping then decides which bucket that is.
// So hints keep working after users rename or rearrange categories.
//
// Order matters: the first match wins. Add to this list freely.

const HINTS = [
  // --- Subscriptions ---
  { code: 'SUBSCRIPTION_SERVICE', names: [
    'netflix', 'spotify', 'crave', 'disney plus', 'disney+', 'disneyplus', 'apple.com/bill', 'apple com bill',
    'youtube premium', 'google youtube', 'amazon prime', 'amzn prime', 'prime video', 'primevideo', 'audible',
    'paramount+', 'paramount plus', 'xbox game pass', 'playstation network', 'nintendo online', 'icloud',
    'microsoft 365', 'adobe', 'dropbox', 'openai', 'chatgpt', 'claude.ai', 'anthropic', 'uber one', 'dashpass',
    'skip+', 'duolingo', 'patreon', 'twitch',
  ]},

  // --- Utilities (before gas stations, so "Enbridge Gas" is a bill, not a fill-up) ---
  { code: 'RENT_AND_UTILITIES_GAS_AND_ELECTRICITY', names: [
    'london hydro', 'hydro one', 'toronto hydro', 'alectra', 'hydro ottawa', 'elexicon', 'enova power',
    'oakville hydro', 'burlington hydro', 'hydro-quebec', 'hydro quebec', 'bc hydro', 'nova scotia power',
    'enmax', 'epcor', 'atco', 'fortisbc', 'enbridge', 'union gas', 'reliance home comfort', 'enercare',
  ]},
  { code: 'RENT_AND_UTILITIES_WATER', names: ['city of london water', 'water bill', 'region of peel water'] },
  { code: 'RENT_AND_UTILITIES_TELEPHONE', names: [
    'rogers', 'bell canada', 'bell mobility', 'bell mts', 'telus', 'fido', 'koodo', 'virgin plus', 'virgin mobile',
    'freedom mobile', 'public mobile', 'chatr', 'lucky mobile', 'videotron', 'fizz',
  ]},
  { code: 'RENT_AND_UTILITIES_INTERNET_AND_CABLE', names: ['cogeco', 'shaw', 'teksavvy', 'start.ca', 'eastlink', 'execulink'] },
  { code: 'GENERAL_SERVICES_INSURANCE', names: [
    'intact insurance', 'aviva', 'td insurance', 'desjardins insurance', 'belairdirect', 'sonnet', 'allstate',
    'cooperators', 'co-operators', 'economical insurance', 'square one insurance',
  ]},

  // --- Transit (before grocery so "Metrolinx" never matches "Metro") ---
  { code: 'TRANSPORTATION_PUBLIC_TRANSIT', names: [
    'presto', 'metrolinx', 'go transit', 'ttc', 'london transit', 'ltc', 'oc transpo', 'mississauga transit',
    'miway', 'stm', 'translink', 'compass card',
  ]},

  // --- Gas ---
  { code: 'TRANSPORTATION_GAS', names: [
    'petro-canada', 'petro canada', 'esso', 'shell', 'pioneer', 'ultramar', 'husky', 'mobil', 'gas+',
    'canadian tire gas', 'costco gas', 'fas gas', 'chevron', 'circle k',
  ]},

  // --- Groceries ---
  { code: 'FOOD_AND_DRINK_GROCERIES', names: [
    'no frills', 'nofrills', 'loblaws', 'food basics', 'freshco', 'metro', 'sobeys', 'zehrs', 'superstore',
    'real canadian superstore', 'fortinos', 'farm boy', 'longos', "longo's", 't&t supermarket', 'foodland',
    'valu-mart', 'your independent grocer', 'independent grocer', 'safeway', 'save-on-foods', 'iga', 'provigo',
    'maxi', 'fresh thyme', 'adonis', 'nations fresh foods', 'walmart supercentre grocery',
  ]},

  // --- Shopping ---
  { code: 'GENERAL_MERCHANDISE_OTHER_GENERAL_MERCHANDISE', names: [
    'shoppers drug mart', 'shoppers drug', 'pharmaprix', 'winners', 'marshalls', 'homesense', 'dollarama',
    'canadian tire', 'sephora', 'best buy', 'indigo', 'chapters', 'sport chek', 'mark\'s', 'hudson\'s bay',
    'simons', 'uniqlo', 'h&m', 'zara', 'lululemon', 'amazon', 'amzn mktp', 'walmart', 'costco', 'ikea', 'staples',
  ]},
];

// Build word-boundary regexes once, so "shell" doesn't match "shellfish"
// and "ltc" doesn't match "saltcreek".
function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const COMPILED = HINTS.map(h => ({
  code: h.code,
  names: h.names,
  regexes: h.names.map(n => new RegExp(`(^|[^a-z0-9])${escapeRegex(n.toLowerCase())}($|[^a-z0-9])`, 'i')),
}));

// "london hydro" -> "London Hydro", "petro-canada" -> "Petro-Canada"
const titleCase = s => s.replace(/(^|[\s\-&(])([a-z])/g, (_, a, b) => a + b.toUpperCase());

// The clean store name for messy bank text, e.g. "PREAUTHORIZED DEBIT LONDON HYDRO" -> "London Hydro".
function hintName(text) {
  if (!text) return null;
  for (const h of COMPILED) {
    // Prefer the longest matching name ("real canadian superstore" over "superstore")
    const matches = h.names.filter((n, i) => h.regexes[i].test(text));
    if (matches.length) return titleCase(matches.sort((a, b) => b.length - a.length)[0]);
  }
  return null;
}

// Returns a Plaid-style category code, or null if no hint matches.
function hintFor(...texts) {
  const haystack = texts.filter(Boolean).join(' | ').toLowerCase();
  if (!haystack) return null;
  for (const h of COMPILED) {
    if (h.regexes.some(r => r.test(haystack))) return h.code;
  }
  return null;
}

module.exports = { hintFor, hintName, HINTS };
