// Optional: ask an AI model to sort merchants Plaid wasn't sure about.
// Only runs if ANTHROPIC_API_KEY is set in .env. Answers are cached per merchant,
// so each merchant is only ever asked about once.

const { recategorizeAll } = require('./categorize');

const API_URL = 'https://api.anthropic.com/v1/messages';

async function askModel(merchants, categories, { fetchImpl = fetch } = {}) {
  const list = merchants.map((m, i) =>
    `${i + 1}. merchant="${m.merchant_name || ''}" bank_text="${m.description || ''}" plaid_guess="${m.plaid_detailed || 'none'}"`
  ).join('\n');
  const prompt = `You sort Canadian card transactions into a user's spending categories.
Categories (use one of these names exactly): ${categories.map(c => c.name).join(', ')}

For each merchant below, reply with ONLY a JSON array, one object per merchant, in order:
[{"n": 1, "category": "<category name>", "confidence": <0 to 1>}]
If you don't recognise the merchant, use the fallback category "${categories.find(c => c.is_fallback).name}" with low confidence.

${list}`;

  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: process.env.AI_MODEL || 'claude-haiku-5-5',
      max_tokens: 2000,
      messages: [{ role: 'user', content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`AI request failed: ${res.status} ${await res.text()}`);
  const data = await res.json();
  const text = data.content?.map(b => b.text || '').join('') || '';
  const json = text.slice(text.indexOf('['), text.lastIndexOf(']') + 1);
  return JSON.parse(json);
}

// Look at transactions flagged needs_review, ask about each unknown merchant once.
async function categorizeWithAI(db, userId, opts = {}) {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { skipped: true, reason: 'ANTHROPIC_API_KEY not set in .env' };
  }
  const categories = db.prepare('SELECT * FROM categories WHERE user_id = ? ORDER BY sort_order, id').all(userId);
  const byName = new Map(categories.map(c => [c.name.toLowerCase(), c]));
  const merchants = db.prepare(`
    SELECT t.merchant_key, MAX(t.merchant_name) AS merchant_name, MAX(t.description) AS description,
           MAX(t.plaid_detailed) AS plaid_detailed
    FROM transactions t
    LEFT JOIN ai_merchant_cache c ON c.user_id = t.user_id AND c.merchant_key = t.merchant_key
    WHERE t.user_id = ? AND t.needs_review = 1 AND t.merchant_key IS NOT NULL AND c.merchant_key IS NULL
    GROUP BY t.merchant_key
    LIMIT 100`).all(userId);
  if (!merchants.length) return { asked: 0, updated: 0 };

  const save = db.prepare(
    'INSERT OR REPLACE INTO ai_merchant_cache (user_id, merchant_key, category_id, confidence) VALUES (?, ?, ?, ?)'
  );
  let saved = 0;
  for (let i = 0; i < merchants.length; i += 25) {
    const batch = merchants.slice(i, i + 25);
    const answers = await askModel(batch, categories, opts);
    for (const a of answers) {
      const m = batch[a.n - 1];
      const cat = byName.get(String(a.category || '').toLowerCase());
      // Only trust answers the model is fairly sure about; the rest stay flagged for the user.
      if (m && cat && Number(a.confidence) >= 0.6) {
        save.run(userId, m.merchant_key, cat.id, Number(a.confidence));
        saved++;
      }
    }
  }
  const updated = recategorizeAll(db, userId);
  return { asked: merchants.length, saved, updated };
}

module.exports = { categorizeWithAI };
