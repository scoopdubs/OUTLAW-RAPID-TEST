// Staff login check for the dashboard.
// POST /api/login  {"password":"..."}  ->  {"ok":true} or 401
//
// Up to 3 staff passwords can be active at once: set STAFF_PASSWORDS to a
// comma separated list (e.g. "alpine1,summit2,ridge3"). Falls back to the
// single STAFF_PASSWORD variable, then to "1234" if nothing is set.

function staffPasswords() {
  const raw = process.env.STAFF_PASSWORDS || process.env.STAFF_PASSWORD || '1234';
  return raw.split(',').map((p) => p.trim()).filter(Boolean).slice(0, 3);
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const password = String((req.body && req.body.password) || '');
  if (staffPasswords().includes(password)) return res.status(200).json({ ok: true });
  return res.status(401).json({ error: 'Incorrect password.' });
};
