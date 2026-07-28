# Outlaw Sports & Rapid Rent

Website + service ticket system for Outlaw Sports & Rapid Rent, Calgary.

What's in here:

- `index.html` - the customer site (rentals, JR Trade-In, service, shop). The chat bubble in the corner lets customers check if their service ticket is ready.
- `staff.html` - the staff dashboard (add tickets, mark them ready). Password protected.
- `api/` - the small server functions Vercel runs (ticket lookup, staff login, add, mark ready). Ticket data cleans itself up automatically: any tag that reaches 22 days old deletes itself. There is no limit on how many tags can be added.
- `server.py` - local testing only. Lets you run the whole site on your own computer. Vercel ignores it.

## Deploying on Vercel

1. Push this folder's contents to GitHub.
2. In Vercel: **Add New -> Project**, import the GitHub repo, click **Deploy**. No build settings needed.
3. Attach storage: in the Vercel project, go to **Storage -> Create Database -> Upstash for Redis** (free plan), accept the defaults. This gives the ticket system a database and adds the connection settings automatically.
4. Set the staff password(s): **Settings -> Environment Variables**, add `STAFF_PASSWORDS` with up to 3 real passwords separated by commas, e.g. `alpine92,summit47,ridge18` (until then it defaults to 1234). Any one of the passwords unlocks the dashboard, so each staff member can be given their own.
5. **Redeploy** (Deployments -> three-dot menu -> Redeploy) so steps 3-4 take effect.

The live site is then at `your-project.vercel.app`, staff dashboard at `your-project.vercel.app/staff.html`.

## Local testing

Run `python3 server.py` in this folder, then open http://localhost:8765/ and http://localhost:8765/staff. Local password is 1234. Local test data stays in `tickets.db`, which is ignored by git on purpose - it may contain real customer info once the system is in use.
