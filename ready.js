// Staff only: mark a service ticket ready for pickup.
// POST /api/ready  {"tag":"1234"}  (X-Staff-Key header)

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
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  if (!staffPasswords().includes(req.headers['x-staff-key'])) {
    return res.status(401).json({ error: 'Staff login required.' });
  }
  if (!KV_URL || !KV_TOKEN) {
    return res.status(500).json({ error: 'Ticket storage is not connected yet.' });
  }
  const tag = String((req.body && req.body.tag) || '').trim();
  if (!tag) return res.status(400).json({ error: 'Missing tag.' });

  try {
    const raw = await kv(['GET', 'tickets']);
    const tickets = raw ? JSON.parse(raw) : [];
    const t = tickets.find((t) => t.tag === tag);
    if (!t) return res.status(404).json({ error: 'Tag not found.' });
    t.status = 'ready';
    await kv(['SET', 'tickets', JSON.stringify(tickets)]);
    return res.status(200).json({ ok: true, tickets });
  } catch (e) {
    return res.status(500).json({ error: 'Ticket system error. Please try again.' });
  }
};
