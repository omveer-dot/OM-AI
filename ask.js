// Keeps your API key on the server. Set the key and APP_PASSWORD in Vercel.
module.exports = async (req, res) => {
  const fail = (status, error) => res.status(status).json({ error });
  if (req.method !== 'POST') return fail(405, 'Use POST.');
  const { GEMINI_API_KEY, GROQ_API_KEY, APP_PASSWORD, AI_MODEL } = process.env;
  if (!APP_PASSWORD) return fail(500, 'APP_PASSWORD is not set in Vercel.');
  if (req.headers['x-app-password'] !== APP_PASSWORD) return fail(401, 'Wrong access code.');
  const key = GEMINI_API_KEY || GROQ_API_KEY;
  if (!key) return fail(500, 'No GEMINI_API_KEY or GROQ_API_KEY is set in Vercel.');
  const { messages, tools } = req.body || {};
  if (!Array.isArray(messages) || JSON.stringify(req.body).length > 100000) return fail(400, 'Request is missing or too large.');
  const url = GEMINI_API_KEY
    ? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    : 'https://api.groq.com/openai/v1/chat/completions';
  const model = AI_MODEL || (GEMINI_API_KEY ? 'gemini-3.8-flash' : 'openai/gpt-oss-120b');
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ model, messages, ...(tools ? { tools } : {}) }),
    });
    const data = await r.json();
    if (!r.ok) {
      const e = Array.isArray(data) ? data[0]?.error : data.error;
      return fail(r.status === 401 ? 502 : r.status, e?.message || 'The AI provider returned an error.');
    }
    res.status(200).json({ message: data.choices[0].message });
  } catch {
    fail(502, 'Could not reach the AI provider.');
  }
};
