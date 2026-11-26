import datetime as dt
import getpass
import hashlib
import hmac
import json
import os
import sqlite3
import ssl
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ROOT = Path(__file__).resolve().parent
DB = ROOT / "bookings.sqlite"
ADMIN = 5137891652
ROOMS = {"Циклорама": 2200, "Интерьерный": 1800}
ZONE = dt.timezone(dt.timedelta(hours=3))
TOKEN = ""
URL = ""


def now():
    return dt.datetime.now(ZONE)


def dates():
    today = now().date()
    return [(today + dt.timedelta(days=i)).isoformat() for i in range(30)]


def init():
    with sqlite3.connect(DB) as conn:
        conn.executescript("""
        CREATE TABLE IF NOT EXISTS booking (
            id INTEGER PRIMARY KEY, room TEXT, day TEXT, start INTEGER,
            hours INTEGER, guests TEXT, backdrop TEXT, props TEXT,
            delivered INTEGER DEFAULT 0
        );
        """)


def slots(conn, room, day, hours):
    busy = conn.execute("SELECT start,hours FROM booking WHERE room=? AND day=?", (room, day)).fetchall()
    current = now()
    return [h for h in range(9, 22 - hours + 1)
            if (day, h) > (current.date().isoformat(), current.hour)
            and all(h + hours <= start or h >= start + length for start, length in busy)]


def authenticate(raw):
    try:
        data = dict(parse_qsl(raw, strict_parsing=True))
        signature = data.pop("hash")
        check = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
        key = hmac.digest(b"WebAppData", TOKEN.encode(), "sha256")
        return (hmac.compare_digest(hmac.new(key, check.encode(), hashlib.sha256).hexdigest(), signature)
                and -30 <= time.time() - int(data["auth_date"]) <= 3600
                and json.loads(data["user"])["id"] == ADMIN)
    except (ValueError, KeyError, TypeError):
        return False


def telegram(method, **args):
    req = Request(f"https://api.telegram.org/bot{TOKEN}/{method}",
                  json.dumps(args).encode(), {"Content-Type": "application/json"})
    with urlopen(req, timeout=32, context=ssl.create_default_context(cafile="/etc/ssl/cert.pem")) as res:
        return json.load(res)["result"]


def button():
    return {"text": "Открыть студию", "web_app": {"url": URL}}


def welcome():
    telegram("sendMessage", chat_id=ADMIN, text="Тестовая фотостудия открыта. Выберите зал и время съёмки.",
             reply_markup={"inline_keyboard": [[button()]]})


def notices():
    while True:
        try:
            with sqlite3.connect(DB) as conn:
                rows = conn.execute("SELECT id,room,day,start,hours,guests,backdrop,props FROM booking WHERE delivered=0 ORDER BY id LIMIT 10").fetchall()
                for num, room, day, start, hours, guests, backdrop, props in rows:
                    telegram("sendMessage", chat_id=ADMIN,
                             text=f"Тестовая бронь №{num} подтверждена\n{room} · {day}\n{start}:00–{start+hours}:00 МСК · {ROOMS[room]*hours} ₽\nУчастники: {guests or 'не указано'}\nФон: {backdrop or 'по умолчанию'}\nРеквизит: {props or 'не указан'}")
                    conn.execute("UPDATE booking SET delivered=1 WHERE id=?", (num,))
                    conn.commit()
        except (OSError, sqlite3.Error):
            pass
        time.sleep(5)


def poll():
    offset = None
    while True:
        try:
            updates = telegram("getUpdates", offset=offset, timeout=20, allowed_updates=["message"])
            for update in updates:
                msg = update.get("message", {})
                if msg.get("chat", {}).get("id") == ADMIN and msg.get("text", "").split()[:1] == ["/start"]:
                    telegram("setChatMenuButton", chat_id=ADMIN, menu_button={"type":"web_app", **button()})
                    welcome()
                offset = update["update_id"] + 1
        except OSError:
            time.sleep(5)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, data, mime="application/json"):
        if mime == "application/json":
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.split("?")[0] == "/":
            self.reply(200, (ROOT / "index.html").read_bytes(), "text/html")
        else:
            self.reply(404, {})

    def do_POST(self):
        if not authenticate(self.headers.get("X-Telegram-Data", "")):
            return self.reply(403, {"error": "Откройте приложение из тестового чата администратора."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length < 4096:
                raise ValueError
            data = json.loads(self.rfile.read(length))
            if self.path == "/api/menu":
                return self.reply(200, {"rooms": ROOMS, "days": dates()})
            room, day, hours = data["room"], data["day"], data["hours"]
            if room not in ROOMS or day not in dates() or type(hours) is not int or hours not in range(1,5):
                raise ValueError
            with sqlite3.connect(DB, timeout=10) as conn:
                if self.path == "/api/slots":
                    return self.reply(200, {"slots": slots(conn,room,day,hours)})
                if self.path != "/api/book":
                    return self.reply(404,{})
                start = data["start"]
                guests, backdrop, props = [data.get(k,"") for k in ("guests","backdrop","props")]
                if type(start) is not int or not all(isinstance(s,str) for s in (guests, backdrop, props)):
                    raise ValueError
                if guests and (not guests.isdecimal() or not 1 <= int(guests) <= 30):
                    raise ValueError
                if backdrop not in ("","Белый","Серый","Чёрный") or len(props)>250:
                    raise ValueError
                conn.execute("BEGIN IMMEDIATE")
                if start not in slots(conn,room,day,hours):
                    return self.reply(409,{"error":"Это время уже занято. Выберите другое свободное окно."})
                num = conn.execute("INSERT INTO booking(room,day,start,hours,guests,backdrop,props) VALUES(?,?,?,?,?,?,?)",
                                   (room,day,start,hours,guests,backdrop,props)).lastrowid
                conn.commit()
                self.reply(201,{"id":num})
        except (ValueError, KeyError, TypeError):
            self.reply(400,{"error":"Проверьте параметры съёмки."})


if __name__ == "__main__":
    os.umask(0o077)
    URL = sys.argv[1]
    TOKEN = getpass.getpass("Токен Telegram (скрытый ввод): ")
    init()
    server = ThreadingHTTPServer(("127.0.0.1", 18763), Handler)
    try:
        print("Telegram:", telegram("getMe")["username"], flush=True)
        try:
            telegram("setChatMenuButton", chat_id=ADMIN, menu_button={"type":"web_app", **button()})
            welcome()
            print("Кнопка отправлена в тестовый чат", flush=True)
        except HTTPError as exc:
            print("Активация чата ожидает /start:", exc.code, flush=True)
        if not telegram("getWebhookInfo").get("url"):
            threading.Thread(target=poll,daemon=True).start()
        threading.Thread(target=notices,daemon=True).start()
    except HTTPError as exc:
        print("Telegram API:", exc.code, flush=True)
        sys.exit(1)
    server.serve_forever()
