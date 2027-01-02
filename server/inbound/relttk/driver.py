# Runs the pinned ReLttk (github.com/Linkmail16/ReLttk-TikTok-Client-Bot) for FTbot: one process for every account and
# sign-in. FTbot starts it with the folder of its parts and the folder of its saved logins, writes one JSON command per
# line to stdin and reads one JSON event per line from stdout. It ends when stdin does, so it never outlives FTbot.
#
# Security: ReLttk's own API can send, delete and block. Only the reads in `ReadOnlyApi` are served, only to this
# computer, and nothing ReLttk prints (every message it receives, the sign-in link) leaves this process.
import asyncio
import contextvars
import json
import os
import queue
import random
import sys
import threading
import urllib.request

parts, state = sys.argv[1:3]
sys.path[:0] = [os.path.join(parts, "site"), os.path.join(parts, "code")]
commands, events = sys.stdin.buffer, os.fdopen(os.dup(sys.stdout.fileno()), "wb", buffering=0)
sys.stdout = sys.stderr = open(os.devnull, "w", encoding="utf-8")

import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
# curl_cffi reads a proxy only from the environment; urllib and websockets also find the one set in the system.
for scheme, address in urllib.request.getproxies().items():
    if scheme in ("http", "https", "all") and not os.environ.get(f"{scheme}_proxy"):
        os.environ[f"{scheme}_proxy"] = address

from aiohttp import web
from relttk import apiserver, client, console, log, main, qrlogin
from relttk.core import api, http

SESSIONS = os.path.join(state, "session")
qrlogin._SESSION_DIR = SESSIONS
client._DB_PATH = os.path.join(state, "messages.db")
api._UID_CACHE_FILE = os.path.join(state, "uid-cache.json")

_saying = threading.Lock()


def say(what: str, **more):
    with _saying:
        events.write(json.dumps({"say": what, **more}).encode() + b"\n")


class ReadOnlyApi(apiserver.ApiServer):
    def app(self) -> web.Application:
        app = web.Application(middlewares=[self._middleware])
        app.add_routes([
            web.get("/api/events", self.events),
            web.get("/api/sessions", self.sessions),
            web.get("/api/conversations", self.conversations),
            web.get("/api/messages/history", self.history),
            web.get("/api/items/{item_id}/comments", self.comments),
            web.get("/api/profiles/{username}/videos", self.user_videos),
        ])
        return app

    async def user_videos(self, request):
        """An account's videos, newest first, and how many comments each has."""
        found = await self._client(request).get_user_videos(request.match_info["username"], self._int(request, "count", 30, 1000))
        return apiserver._reply(videos=[{
            "id": str(video["id"]), "title": str(video.get("desc") or "")[:120],
            "comments": int((video.get("stats") or video["statsV2"])["commentCount"]),
        } for video in found])

    async def open(self) -> int:
        self._runner = web.AppRunner(self.app(), access_log=None, shutdown_timeout=1)
        await self._runner.setup()
        await web.TCPSite(self._runner, "127.0.0.1", 0).start()
        return self._runner.addresses[0][1]


async def _needs_sign_in(self):
    """ReLttk would show one code after another in its terminal. Here the account waits until someone signs in again."""
    self.needs_login = True
    self._emit("status", self.status())
    await asyncio.Event().wait()


client.LttkClient._login = _needs_sign_in
client.LttkClient._load_plugins = lambda self: None


class Failed(Exception):
    def __init__(self, why: str, **more):
        self.why, self.more = why, more


def _from_browser(session: str) -> bool:
    try:
        with open(os.path.join(SESSIONS, f"{session}.json"), encoding="utf-8") as file:
            return json.load(file).get("_browser") is True
    except (OSError, ValueError):
        return False


class Login:
    """One code from TikTok, scanned and accepted, expired, or failed; or the login a bot's browser holds, as its cookies.
    That one stays the browser's: signing it out here would sign the person out there, so nothing does."""

    def __init__(self, id: str, expect: str, browser: list | None = None):
        self.id, self.expect, self.browser = id, expect, browser
        self.stop = threading.Event()
        self.answers: queue.Queue = queue.Queue()
        self.expired = False
        self.method: dict = {}

    def say(self, state: str, **more):
        if not self.stop.is_set():
            say("login", id=self.id, state=state, **more)

    def ask(self, ask: str, **more) -> str:
        while not self.answers.empty():
            self.answers.get_nowait()
        self.say("verify", ask=ask, **more)
        while not self.stop.is_set():
            try:
                return self.answers.get(timeout=0.3)
            except queue.Empty:
                pass
        raise console.Cancelled("cancelled")

    def run(self) -> dict | None:
        """The account it signed in; None when it did not, which has then been said."""
        current.set(self)
        try:
            return self._attempt()
        except Failed as failed:
            self.say("failed", why=failed.why, **failed.more)
        except Exception:
            self.say("failed", why="unexpected")
        return None

    def _attempt(self) -> dict:
        if self.browser is not None:
            self.say("checking")
            try:
                return self._keep(*qrlogin.parse_cookies(json.dumps(self.browser)))
            except ValueError:
                raise Failed("signed-out") from None
        device = str(random.randint(7_000_000_000_000_000_000, 7_999_999_999_999_999_999))
        try:
            cookies = qrlogin._try_login(device, self.stop)
        except qrlogin._NoQR:
            raise Failed("no-code") from None
        except qrlogin._TwoFAFailed:
            raise Failed("verification") from None
        if not cookies:
            raise Failed("expired" if self.expired else "refused")
        if self.stop.is_set():
            self._sign_out(cookies)
            raise Failed("cancelled")
        self.say("checking")
        return self._keep(cookies, device)

    def _keep(self, cookies: dict, device: str) -> dict:
        if not cookies.get("sessionid"):
            raise Failed("refused")
        try:
            found = api.get_account(cookies)
        except Exception as error:
            if self.browser is not None and "Login expired" in str(error):
                raise Failed("signed-out") from None
            found = {}
        user = str(found.get("uid") or http.own_uid_from_cookies(cookies))
        username = found.get("username") or ""
        if not user.isdigit():
            self._sign_out(cookies)
            raise Failed("no-account")
        if self.expect and user != self.expect:
            self._sign_out(cookies)
            raise Failed("other-account", username=username)
        # ReLttk reads only the text values of this file as cookies.
        qrlogin._write_cookies({**cookies, "_browser": True} if self.browser is not None else cookies, user, device)
        return {"userId": user, "username": username, "name": found.get("nickname") or ""}

    def _sign_out(self, cookies: dict):
        if self.browser is not None:
            return
        try:
            gone = client.LttkClient.__new__(client.LttkClient)
            gone._cookies, gone._active_session = cookies, None
            gone._logout_and_delete()
        except Exception:
            pass


current: contextvars.ContextVar = contextvars.ContextVar("login", default=None)


def _show_code(url: str, account: str = ""):
    current.get().say("scan", qr=url)


def _on_log(level: str, tag: str, text: str):
    login = current.get()
    if not login or tag != "qrlogin":
        return
    if text.startswith("scanned"):
        login.say("confirm")
    elif text == "QR expired.":
        login.expired = True


_METHODS = {qrlogin._2FA_SMS: "sms", qrlogin._2FA_EMAIL: "email", qrlogin._2FA_PASSWORD: "password"}


def _choose_method(methods: list, stop=None) -> dict:
    login = current.get()
    choice = 0
    if len(methods) > 1:
        offered = [{"kind": _METHODS[m["type"]], "to": str(m.get("info") or ""), "limited": bool(m.get("is_rate_limited"))} for m in methods]
        choice = int(login.ask("method", methods=offered))
    login.method = methods[choice]
    return login.method


def _ask(prompt: str, stop=None, hidden: bool = False) -> str:
    login = current.get()
    return login.ask("password") if hidden else login.ask("code", to=str(login.method.get("info") or ""))


log.sinks.append(_on_log)
qrlogin._print_qr = _show_code
qrlogin._choose_2fa = _choose_method
console.ask = _ask


class Driver:
    def __init__(self):
        self.bots = main.BotManager()
        self.wanted: set[str] = set()
        self.logins: dict[str, Login] = {}
        self.tasks: set[asyncio.Task] = set()

    def spawn(self, work):
        task = asyncio.create_task(work)
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    def converge(self):
        for name in list(self.bots.clients):
            if name not in self.wanted:
                self.bots.stop(name)
        for name in self.wanted:
            if name not in self.bots.clients:
                self.bots.start(name)

    async def login(self, login: Login):
        if login.browser is None:
            for other in self.logins.values():
                if other.browser is None:
                    other.stop.set()
        self.logins[login.id] = login
        try:
            account = await asyncio.to_thread(login.run)
        finally:
            del self.logins[login.id]
        if account:
            # A client already running for it still uses the login this one replaces.
            self.bots.stop(account["userId"])
            self.converge()
            login.say("done", **account)

    async def forget(self, id: str, session: str):
        """Signs the account out at TikTok, unless its login is a browser's, and removes that login and the messages ReLttk kept."""
        self.wanted.discard(session)
        try:
            if _from_browser(session):
                self.bots.stop(session)
                os.remove(os.path.join(SESSIONS, f"{session}.json"))
            elif session in qrlogin.list_sessions():
                await self.bots.close(session)
            self._forget_messages(session)
        finally:
            say("forgotten", id=id)

    @staticmethod
    def _forget_messages(user: str):
        if not os.path.exists(client._DB_PATH):
            return
        db = client.sqlite3.connect(client._DB_PATH, timeout=5)
        try:
            for table in ("messages", "last_seen"):
                db.execute(f"DELETE FROM {table} WHERE account = ?", (user,))
            db.commit()
        except client.sqlite3.Error:
            pass
        finally:
            db.close()

    def handle(self, command: dict):
        do, id = command["do"], command.get("id", "")
        if do == "sessions":
            self.wanted = set(command["run"])
            self.converge()
        elif do == "login":
            self.spawn(self.login(Login(id, command.get("expect", ""), command.get("browser"))))
        elif do == "answer" and id in self.logins:
            self.logins[id].answers.put(command["text"])
        elif do == "cancel" and id in self.logins:
            self.logins[id].stop.set()
        elif do == "forget":
            self.spawn(self.forget(id, command["session"]))


async def serve():
    lines: asyncio.Queue = asyncio.Queue()
    loop = asyncio.get_running_loop()

    def read():
        for line in commands:
            loop.call_soon_threadsafe(lines.put_nowait, line)
        loop.call_soon_threadsafe(lines.put_nowait, None)

    threading.Thread(target=read, daemon=True).start()
    opening = json.loads(await lines.get())
    driver = Driver()
    server = ReadOnlyApi(driver.bots, opening["token"])
    driver.bots.on_event = server.publish
    say("ready", port=await server.open())
    driver.spawn(driver.bots.watchdog())
    while line := await lines.get():
        driver.handle(json.loads(line))
    for login in driver.logins.values():
        login.stop.set()
    for name in list(driver.bots.clients):
        driver.bots.stop(name)
    await server.stop()


async def run():
    try:
        await serve()
    finally:
        # A sign-in thread can sit in a request for ten seconds more; nothing it does counts any longer.
        os._exit(0)


asyncio.run(run())
