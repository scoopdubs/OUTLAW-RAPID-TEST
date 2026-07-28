// Staff only: add a new service ticket.
// POST /api/add  {"tag":"1234","item":"Skis, tune"}  (X-Staff-Key header)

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
  const tag = String((req.body && req.body.tag) || '').trim().slice(0, 20);
  const item = String((req.body && req.body.item) || '').trim().slice(0, 200);
  if (!tag || !item) return res.status(400).json({ error: 'Enter both a tag number and an item.' });

  try {
    const raw = await kv(['GET', 'tickets']);
    let tickets = raw ? JSON.parse(raw) : [];
    if (tickets.some((t) => t.tag === tag)) {
      return res.status(400).json({ error: 'That tag number is already in use.' });
    }

    // Auto-cleanup: any tag that reaches 22 days old deletes itself.
    // No count limit, staff can always add more tags.
    const MAX_AGE_MS = 22 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    tickets = tickets.filter((t) => t.added && now - t.added < MAX_AGE_MS);

    const dropped = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    tickets.push({ tag, item, dropped, status: 'in_progress', added: now });
    await kv(['SET', 'tickets', JSON.stringify(tickets)]);
    return res.status(200).json({ ok: true, tickets });
  } catch (e) {
    return res.status(500).json({ error: 'Ticket system error. Please try again.' });
  }
};
