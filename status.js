// Public: check the status of ONE service tag. Used by the site's chat bubble.
// GET /api/status?tag=4820  ->  {"tag":"4820","status":"ready"}

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function kv(command) {
  const r = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + KV_TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify(command),
  });
  const data = await r.json();
  return data.result;
}

module.exports = async (req, res) => {
  if (!KV_URL || !KV_TOKEN) {
    return res.status(500).json({ error: 'Ticket storage is not connected yet.' });
  }
  const tag = String(req.query.tag || '').trim();
  if (!tag) return res.status(400).json({ error: 'Missing tag.' });

  try {
    const raw = await kv(['GET', 'tickets']);
    const tickets = raw ? JSON.parse(raw) : [];
    const t = tickets.find((t) => t.tag === tag);
    // Tags 22+ days old are expired and treated as gone.
    const MAX_AGE_MS = 22 * 24 * 60 * 60 * 1000;
    if (!t || !t.added || Date.now() - t.added >= MAX_AGE_MS) {
      return res.status(404).json({ error: 'not found' });
    }
    // Public endpoint: only reveal what the customer needs
    return res.status(200).json({ tag: t.tag, status: t.status });
  } catch (e) {
    return res.status(500).json({ error: 'Ticket system error. Please try again.' });
  }
};
