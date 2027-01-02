# Runs the ReLttk driver with its real code and a stand-in for TikTok: nothing leaves the process. A plan file says how the
# stand-in answers and is read again at every request; each request is added to the plan's log.
#   python -I fake-relttk-network.py <plan.json> <driver.py> <parts> <state>
import asyncio
import email.message
import json
import os
import runpy
import sys
import urllib.parse
import urllib.request

plan_file, driver, parts, state = sys.argv[1:5]
sys.path.insert(0, os.path.join(parts, "site"))
import curl_cffi.requests
import websockets

CODE = "123456"


def plan() -> dict:
    with open(plan_file, encoding="utf-8") as file:
        return json.load(file)


def note(line: str):
    with open(plan_file + ".log", "a", encoding="utf-8") as file:
        file.write(line + "\n")


class Answer:
    status = status_code = 200

    def __init__(self, body: dict, *headers: tuple):
        self.content, self.headers = json.dumps(body).encode(), email.message.Message()
        for name, value in headers:
            self.headers[name] = value
        self.cookies = self

    def read(self, most: int = -1) -> bytes:
        return self.content

    def get_dict(self) -> dict:
        return {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


verified = False


def tiktok(method: str, url: str, body: bytes | None = None) -> Answer:
    global verified
    at, now = urllib.parse.urlsplit(url).path.rstrip("/"), plan()
    note(f"{method} {at}")
    user = now.get("user", "7000000000000000100")
    if at == "/passport/web/get_qrcode":
        verified = False
        if now.get("status") == "down":
            raise OSError("no network")
        return Answer({"message": "success", "data": {"token": "test-token", "qrcode_index_url": "https://www.tiktok.com/login/qr?token=not-a-real-code"}})
    if at == "/passport/web/check_qrconnect":
        if now["status"] == "verify" and not verified:
            conf = {"passport_ticket": "ticket", "extra": [{"type": 1, "pseudo_id": "a", "info": "+1 *** 12"}, {"type": 3, "pseudo_id": "b", "info": "", "is_rate_limited": True}]}
            return Answer({"message": "error", "data": {"error_code": 2135}}, ("x-tt-verify-idv-decision-conf", json.dumps(conf)))
        if now["status"] in ("confirmed", "verify"):
            return Answer({"message": "success", "data": {"status": "confirmed"}}, ("Set-Cookie", f"sessionid=secret-{user}; Path=/"), ("Set-Cookie", f"multi_sids={user}%3Ax; Path=/"))
        return Answer({"message": "success", "data": {"status": now["status"]}})
    if at == "/passport/aaas/authenticate":
        given = urllib.parse.parse_qs(body.decode())
        right = given["action"] == ["3"] or given.get("code") == ["".join(format(b ^ 5, "x") for b in CODE.encode())]
        verified = right and given["action"] != ["3"]
        return Answer({"message": "success" if right else "error", "data": {"description": "wrong"}})
    if at == "/passport/web/account/info":
        if now.get("ended"):
            return Answer({"data": {"description": "session expired"}})
        return Answer({"data": {"user_id_str": user, "username": now.get("username", "shop.test"), "screen_name": "Test shop"}})
    if at == "/passport/token/beat/web":
        return Answer({"message": "error", "data": {"name": "session_expired"}} if now.get("closed") else {"message": "success"})
    if at == "/api/user/detail":
        return Answer({"userInfo": {"user": {"secUid": "own"}}})
    if at == "/api/post/item_list":
        start = int(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["cursor"][0])
        # As TikTok answers: 30 a page, each with far more than is asked for here.
        return Answer({"statusCode": 0, "cursor": str(start + 30), "hasMore": start + 30 < 45, "itemList": [
            {"id": f"73{n:017}", "desc": f"Video {n}", "author": {"uniqueId": "shop.test"}, "stats": {"commentCount": n, "playCount": 9}} for n in range(start, min(45, start + 30))]})
    if at == "/tiktok/v1/im/user/profile":
        return Answer({"status_code": 0, "users": []})
    return Answer({})


def _open(self, request, data=None, timeout=None):
    url = request if isinstance(request, str) else request.full_url
    return tiktok("GET" if isinstance(request, str) else request.get_method(), url, None if isinstance(request, str) else request.data)


class Socket:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def send(self, _):
        pass

    async def recv(self):
        await asyncio.Event().wait()


urllib.request.OpenerDirector.open = _open
curl_cffi.requests.request = lambda method, url, data=None, **_: tiktok(method, url, data)
websockets.connect = lambda *_, **__: Socket()
sys.argv = [driver, parts, state]
runpy.run_path(driver, run_name="__main__")
