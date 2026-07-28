#!/usr/bin/env python3
"""
Local test server. Serves the site and the ticket API on your own
computer using a local SQLite database. The hosted version of the API
lives in the /api folder; this file is for local testing only.

Run it:  python3 server.py

Endpoints:
  GET  /            -> customer site (index.html)
  GET  /staff       -> staff dashboard (staff.html)
  GET  /api/status?tag=4820      public single-tag status
  POST /api/login   {"password"} -> ok / 401
  GET  /api/list    staff only (X-Staff-Key header)
  POST /api/add     staff only  {"tag","item"}
  POST /api/ready   staff only  {"tag"}
  GET  /api/snow    public live resort conditions (Open-Meteo, no key)

Settings (environment variables, optional):
  PORT (default 8765) · STAFF_PASSWORDS (comma separated, up to 3, default 1234) · DATA_DIR
"""

import http.server
import socketserver
import json
import os
import sqlite3
import threading
import time
import urllib.request
from datetime import date, datetime
from urllib.parse import urlparse, parse_qs

# ---- Snow tracker: same resort facts and logic as api/snow.js ----
# Open-Meteo needs no API key and has no billing tier, so this can't run up
# a bill no matter how much traffic hits it. Update the open/close dates
# once a year when Outlaw confirms the next season's calendar.
SNOW_RESORTS = [
    {"name": "Banff Sunshine Village", "lat": 51.2064, "lon": -115.7631, "vertical": 535, "open": (10, 31), "close": (5, 16)},
    {"name": "Lake Louise", "lat": 51.4341, "lon": -116.1745, "vertical": 991, "open": (11, 3), "close": (5, 3)},
    {"name": "Mount Norquay", "lat": 51.2028, "lon": -115.6019, "vertical": 820, "open": (11, 14), "close": (4, 18)},
]

SNOW_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

SNOW_WEATHER_TEXT = {
    0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
    45: 'Fog', 48: 'Rime fog',
    51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle',
    56: 'Freezing drizzle', 57: 'Freezing drizzle',
    61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
    66: 'Freezing rain', 67: 'Freezing rain',
    71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
    80: 'Rain showers', 81: 'Rain showers', 82: 'Heavy rain showers',
    85: 'Snow showers', 86: 'Heavy snow showers',
    95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with hail',
}


def snow_is_open_today(resort, now):
    open_date = datetime(now.year, resort["open"][0], resort["open"][1])
    close_date = datetime(now.year, resort["close"][0], resort["close"][1])
    return now >= open_date or now <= close_date


def snow_format_month_day(month_day):
    m, d = month_day
    return "%s %d" % (SNOW_MONTHS[m - 1], d)


def snow_fetch_weather(resort):
    url = ("https://api.open-meteo.com/v1/forecast?latitude=%s&longitude=%s&current_weather=true"
           % (resort["lat"], resort["lon"]))
    with urllib.request.urlopen(url, timeout=6) as r:
        data = json.loads(r.read().decode('utf-8'))
    return data.get('current_weather')


def build_snow_report():
    now = datetime.now()
    resorts = []
    for resort in SNOW_RESORTS:
        is_open = snow_is_open_today(resort, now)
        entry = {
            "name": resort["name"],
            "vertical": resort["vertical"],
            "isOpen": is_open,
            "statusText": "Open" if is_open else "Closed",
            "meta": ("Lifts running. Check the resort site for today's hours."
                     if is_open else
                     "No snow yet. Season starts %s." % snow_format_month_day(resort["open"])),
        }
        try:
            weather = snow_fetch_weather(resort)
        except Exception:
            weather = None
        if weather:
            entry["tempC"] = round(weather.get("temperature", 0), 1)
            entry["conditions"] = SNOW_WEATHER_TEXT.get(weather.get("weathercode"), "Conditions unavailable")
        else:
            entry["tempC"] = None
            entry["conditions"] = None
        resorts.append(entry)
    return {"resorts": resorts}

# Auto-cleanup: any tag that reaches this age deletes itself.
# No count limit, staff can always add more tags.
MAX_AGE_SECONDS = 22 * 24 * 60 * 60  # 22 days

PORT = int(os.environ.get('PORT', '8765'))
def _load_staff_passwords():
    raw = os.environ.get('STAFF_PASSWORDS') or os.environ.get('STAFF_PASSWORD') or '1234'
    return [p.strip() for p in raw.split(',') if p.strip()][:3]


STAFF_PASSWORDS = _load_staff_passwords()
HERE = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get('DATA_DIR', HERE)
DB_FILE = os.path.join(DATA_DIR, 'tickets.db')
LOCK = threading.Lock()

SEED_TICKETS = [
    ("4820", "Skis, full tune", "Jul 21", "ready"),
    ("2170", "Snowboard, base repair", "Jul 22", "in_progress"),
    ("3980", "Boot fitting", "Jul 23", "in_progress"),
    ("5550", "Skate sharpening x4", "Jul 23", "ready"),
    ("6400", "Skis, binding mount", "Jul 24", "in_progress"),
]


def db():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    os.makedirs(DATA_DIR, exist_ok=True)
    with LOCK, db() as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS tickets (
                tag TEXT PRIMARY KEY,
                item TEXT NOT NULL,
                dropped TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'in_progress',
                added INTEGER
            )
        """)
        # migrate older databases that predate the 'added' column
        cols = [r[1] for r in conn.execute("PRAGMA table_info(tickets)").fetchall()]
        if 'added' not in cols:
            conn.execute("ALTER TABLE tickets ADD COLUMN added INTEGER")
        conn.execute("UPDATE tickets SET added = ? WHERE added IS NULL", (int(time.time()),))
        if conn.execute("SELECT COUNT(*) FROM tickets").fetchone()[0] == 0:
            now = int(time.time())
            conn.executemany(
                "INSERT INTO tickets (tag, item, dropped, status, added) VALUES (?,?,?,?,?)",
                [(t + (now,)) for t in [tuple(s) for s in SEED_TICKETS]],
            )


def prune_tickets():
    """Delete any tag that has reached 22 days old."""
    cutoff = int(time.time()) - MAX_AGE_SECONDS
    with LOCK, db() as conn:
        conn.execute("DELETE FROM tickets WHERE added < ?", (cutoff,))


def all_tickets():
    with LOCK, db() as conn:
        rows = conn.execute("SELECT tag, item, dropped, status FROM tickets ORDER BY rowid").fetchall()
    return [dict(r) for r in rows]


def one_ticket(tag):
    with LOCK, db() as conn:
        row = conn.execute("SELECT tag, item, dropped, status FROM tickets WHERE tag = ?", (tag,)).fetchone()
    return dict(row) if row else None


def add_ticket(tag, item):
    prune_tickets()
    dropped = date.today().strftime('%b %d')
    with LOCK, db() as conn:
        conn.execute("INSERT INTO tickets (tag, item, dropped, status, added) VALUES (?,?,?,?,?)",
                     (tag, item, dropped, 'in_progress', int(time.time())))


def mark_ready(tag):
    with LOCK, db() as conn:
        cur = conn.execute("UPDATE tickets SET status = 'ready' WHERE tag = ?", (tag,))
        return cur.rowcount > 0


class Handler(http.server.SimpleHTTPRequestHandler):

    def _json(self, data, status=200):
        body = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get('Content-Length', 0))
        raw = self.rfile.read(length) if length else b'{}'
        try:
            return json.loads(raw.decode('utf-8')) if raw.strip() else {}
        except Exception:
            return {}

    def _is_staff(self):
        return self.headers.get('X-Staff-Key', '') in STAFF_PASSWORDS

    def _db_error(self):
        return self._json({
            "error": "Storage problem: this folder doesn't support the ticket database "
                     "(this happens on network drives and some synced folders). "
                     "Move the whole folder to your local disk, e.g. Desktop, and restart."
        }, 500)

    def _serve_page(self, name):
        path = os.path.join(HERE, name)
        if os.path.exists(path):
            self.path = '/' + name
            return super().do_GET()
        self.send_error(404)

    def log_message(self, fmt, *args):
        pass

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path

        if path in ('/', '/index.html'):
            return self._serve_page('index.html')
        if path in ('/staff', '/staff.html'):
            return self._serve_page('staff.html')

        if path == '/api/snow':
            try:
                report = build_snow_report()
            except Exception:
                return self._json({"error": "Snow report unavailable right now."}, 500)
            return self._json(report)

        if path == '/api/status':
            tag = (parse_qs(parsed.query).get('tag') or [''])[0].strip()
            if not tag:
                return self._json({"error": "Missing tag."}, 400)
            try:
                prune_tickets()
                t = one_ticket(tag)
            except sqlite3.OperationalError:
                return self._db_error()
            if t:
                return self._json({"tag": t["tag"], "status": t["status"]})
            return self._json({"error": "not found"}, 404)

        if path == '/api/list':
            if not self._is_staff():
                return self._json({"error": "Staff login required."}, 401)
            try:
                prune_tickets()
                return self._json(all_tickets())
            except sqlite3.OperationalError:
                return self._db_error()

        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        payload = self._body()

        if path == '/api/login':
            if str(payload.get('password', '')) in STAFF_PASSWORDS:
                return self._json({"ok": True})
            return self._json({"error": "Incorrect password."}, 401)

        if path == '/api/add':
            if not self._is_staff():
                return self._json({"error": "Staff login required."}, 401)
            tag = str(payload.get('tag', '')).strip()[:20]
            item = str(payload.get('item', '')).strip()[:200]
            if not tag or not item:
                return self._json({"error": "Enter both a tag number and an item."}, 400)
            try:
                if one_ticket(tag):
                    return self._json({"error": "That tag number is already in use."}, 400)
                add_ticket(tag, item)
                return self._json({"ok": True, "tickets": all_tickets()})
            except sqlite3.OperationalError:
                return self._db_error()

        if path == '/api/ready':
            if not self._is_staff():
                return self._json({"error": "Staff login required."}, 401)
            tag = str(payload.get('tag', '')).strip()
            try:
                if not mark_ready(tag):
                    return self._json({"error": "Tag not found."}, 404)
                return self._json({"ok": True, "tickets": all_tickets()})
            except sqlite3.OperationalError:
                return self._db_error()

        return self._json({"error": "Not found"}, 404)


if __name__ == '__main__':
    os.chdir(HERE)
    try:
        init_db()
    except sqlite3.OperationalError:
        print("")
        print("  PROBLEM: this folder can't hold the ticket database.")
        print("  That happens on network drives and some synced folders.")
        print("  Move the whole folder to your local disk (e.g. Desktop)")
        print("  and try again.")
        print("")
        raise SystemExit(1)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("", PORT), Handler) as httpd:
        print("Outlaw Sports & Rapid Rent local test server on port %d" % PORT)
        print("")
        print("  Customer site:   http://localhost:%d/" % PORT)
        print("  Staff dashboard: http://localhost:%d/staff" % PORT)
        print("")
        if STAFF_PASSWORDS == ['1234']:
            print("  Staff password: 1234 (local testing default)")
        else:
            print("  Staff passwords: %s" % ", ".join(STAFF_PASSWORDS))
        print("")
        print("Press Ctrl+C to stop.")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nStopped.")
