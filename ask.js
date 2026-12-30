// API keys stay on the server. Add them in Vercel > Settings > Environment Variables.
const PROVIDERS = {
  Gemini: ['GEMINI_API_KEY', 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', 'GEMINI_MODEL', 'gemini-3.8-flash'],
  Groq: ['GROQ_API_KEY', 'https://api.groq.com/openai/v1/chat/completions', 'GROQ_MODEL', 'openai/gpt-oss-120b'],
  Claude: ['ANTHROPIC_API_KEY', 'https://api.anthropic.com/v1/chat/completions', 'CLAUDE_MODEL', 'claude-sonnet-5-6'],
  ChatGPT: ['OPENAI_API_KEY', 'https://api.openai.com/v1/chat/completions', 'OPENAI_MODEL', ''],
};

const hits = new Map();

module.exports = async (req, res) => {
  const fail = (status, error) => res.status(status).json({ error });
  const env = process.env;
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  // Public access: a basic per-visitor limit. It resets when Vercel restarts the function.
  const who = String(req.headers['x-forwarded-for'] || 'unknown').split(',')[0];
  const now = Date.now();
  const recent = (hits.get(who) || []).filter((t) => now - t < 600000);
  if (recent.length >= 60) return fail(429, 'Too many questions. Please wait a few minutes.');
  if (hits.size > 5000) hits.clear();
  hits.set(who, [...recent, now]);

  // A provider is ready when it has a key and a model name.
  const ready = Object.keys(PROVIDERS).filter((n) => {
    const [key, , model, fallback] = PROVIDERS[n];
    return env[key] && (env[model] || fallback);
  });
  if (!ready.length) return fail(500, 'No AI key is set in Vercel.');
  const { provider, messages, tools } = req.body || {};
  if (provider === 'list') return res.status(200).json({ providers: ready });
  if (!ready.includes(provider)) return fail(400, 'That AI is not set up.');
  if (!Array.isArray(messages) || JSON.stringify(req.body).length > 150000) return fail(400, 'Request is missing or too large.');

  const [key, url, modelName, fallback] = PROVIDERS[provider];
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env[key] },
      body: JSON.stringify({ model: env[modelName] || fallback, messages, ...(tools ? { tools } : {}) }),
      signal: AbortSignal.timeout(50000),
    });
    const data = await r.json();
    if (!r.ok) {
      const e = Array.isArray(data) ? data[0]?.error : data.error;
      return fail(r.status === 401 ? 502 : r.status, `${provider}: ${e?.message || 'returned an error.'}`);
    }
    res.status(200).json({ message: data.choices[0].message });
  } catch {
    fail(502, `${provider}: no reply. Try again.`);
  }
};
