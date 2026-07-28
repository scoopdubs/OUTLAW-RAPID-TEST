// Staff only: full ticket list.
// GET /api/list  (X-Staff-Key header)  ->  [ {tag,item,dropped,status}, ... ]

const KV_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
function staffPasswords() {
  const raw = process.env.STAFF_PASSWORDS || process.env.STAFF_PASSWORD || '1234';
  return raw.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 3);
}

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
  if (!staffPasswords().includes(req.headers['x-staff-key'])) {
    return res.status(401).json({ error: 'Staff login required.' });
  }
  if (!KV_URL || !KV_TOKEN) {
    return res.status(500).json({ error: 'Ticket storage is not connected yet.' });
  }
  try {
    const raw = await kv(['GET', 'tickets']);
    const tickets = raw ? JSON.parse(raw) : [];
    // Tags 22+ days old are expired: hidden here, deleted on next add.
    const MAX_AGE_MS = 22 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    return res.status(200).json(tickets.filter((t) => t.added && now - t.added < MAX_AGE_MS));
  } catch (e) {
    return res.status(500).json({ error: 'Ticket system error. Please try again.' });
  }
};
