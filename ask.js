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
  const { provider, messages, tools, search, image, shape, photo } = req.body || {};
  if (image) {
    if (!env.POLLINATIONS_API_KEY) return fail(500, 'Image Studio needs POLLINATIONS_API_KEY in Vercel.');
    if (photo) {
      const found = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(photo));
      if (!found || photo.length > 3000000) return fail(400, 'That photo is too large or not supported.');
      const form = new FormData();
      form.append('image', new Blob([Buffer.from(found[1], 'base64')], { type: 'image/jpeg' }), 'photo.jpg');
      form.append('prompt', String(image).slice(0, 600));
      form.append('model', env.IMAGE_EDIT_MODEL || 'black-forest-labs/flux.1-kontext-pro');
      form.append('safe', 'nsfw'); // set here so visitors cannot turn it off
      try {
        const r = await fetch('https://gen.pollinations.ai/v1/images/edits', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + env.POLLINATIONS_API_KEY, 'Pollinations-Safe': 'nsfw' },
          body: form,
          signal: AbortSignal.timeout(55000),
        });
        const data = await r.json();
        const out = data.data?.[0];
        if (!r.ok || !out) return fail(502, ({ 401: 'Pollinations key is wrong.', 402: 'Not enough Pollinations credits for photo editing.' })[r.status] || data.error?.message || 'The photo could not be edited (' + r.status + ').');
        if (out.b64_json) return res.status(200).json({ image: 'data:image/jpeg;base64,' + out.b64_json });
        const pic = await fetch(out.url);
        return res.status(200).json({ image: `data:${pic.headers.get('content-type')};base64,` + Buffer.from(await pic.arrayBuffer()).toString('base64') });
      } catch {
        return fail(502, 'The photo editing service did not reply.');
      }
    }
    try {
      const r = await fetch(`https://gen.pollinations.ai/image/${encodeURIComponent(String(image).slice(0, 600))}?model=flux&safe=nsfw&width=${shape === 'wide' ? 1280 : 768}&height=${shape === 'tall' ? 1280 : shape === 'wide' ? 720 : 768}&seed=${Math.floor(Math.random() * 1e6)}&key=${env.POLLINATIONS_API_KEY}`, { signal: AbortSignal.timeout(55000) });
      const type = r.headers.get('content-type') || '';
      if (!r.ok || !type.startsWith('image/')) return fail(502, ({ 401: 'Pollinations key is wrong.', 402: 'Pollinations free credits are used up.', 429: 'Too many images. Wait a minute.' })[r.status] || 'The image service refused the request (' + r.status + ').');
      return res.status(200).json({ image: `data:${type};base64,` + Buffer.from(await r.arrayBuffer()).toString('base64') });
    } catch {
      return fail(502, 'The image service did not reply.');
    }
  }
  if (search) {
    if (!env.GROQ_API_KEY) return fail(500, 'Web Search needs GROQ_API_KEY in Vercel.');
    if (!Array.isArray(messages) || JSON.stringify(messages).length > 30000) return fail(400, 'Request is missing or too large.');
    try {
      const r = await fetch(PROVIDERS.Groq[1], {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.GROQ_API_KEY },
        body: JSON.stringify({ model: 'groq/compound-mini', messages }),
        signal: AbortSignal.timeout(50000),
      });
      const data = await r.json();
      if (!r.ok) return fail(502, data.error?.message || 'Web search failed.');
      const m = data.choices[0].message;
      const found = (m.executed_tools || []).flatMap((t) => t.search_results?.results || []);
      return res.status(200).json({ message: { content: m.content }, sources: found.slice(0, 6).map(({ title, url }) => ({ title, url })) });
    } catch {
      return fail(502, 'Web search did not reply.');
    }
  }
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
