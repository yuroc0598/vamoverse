import asyncio
import contextlib
import os
import re
import signal
import socket
import subprocess
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx
import pytest
import pytest_asyncio

from app.core import db
from tests import world
from tests.stories.conftest import OTP, fresh_phone, keyed, onboard_coach, signup
from tests.stories.safety_worlds import series

NEXT_BIN = Path(__file__).parent.parent.parent.parent / "node_modules" / ".bin" / "next"
DAYS_AWAY = world.in_days(3)
UA = {"User-Agent": "VamoApp/1", "Content-Type": "application/json"}


def _free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def _wait_for_server(proc: subprocess.Popen, port: int, log_path: str, timeout: float = 150.0) -> None:
    start = time.monotonic()
    opened = 0
    while time.monotonic() - start < timeout:
        if proc.poll() is not None:
            tail = Path(log_path).read_bytes()[-2000:].decode("utf-8", "replace")
            raise AssertionError(f"old app died on {port}:\n{tail}")
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=2):
                opened += 1
                if opened == 2:
                    return
        except OSError:
            opened = 0
        time.sleep(2)
    raise AssertionError(f"old app never came up on {port}")


def _launch(repo: Path, port: int, env: dict) -> tuple[subprocess.Popen, str]:
    log_path = f"/tmp/switch-old-{port}.log"
    with open(log_path, "wb") as log:
        proc = subprocess.Popen(
            [str(NEXT_BIN), "dev", "-p", str(port), "-H", "127.0.0.1"],
            cwd=repo,
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    return proc, log_path


@pytest_asyncio.fixture(scope="module")
async def old_base(_migrated: None):
    if not NEXT_BIN.exists():
        pytest.skip("built old app not around")
    parts = urlsplit(os.environ["DATABASE_URL"])
    port = _free_port()
    repo = NEXT_BIN.parent.parent.parent
    touched = {name: (repo / name).read_bytes() for name in ("tsconfig.json", "next-env.d.ts")}
    env = {
        **os.environ,
        "NODE_ENV": "test",
        "NEXT_TELEMETRY_DISABLED": "1",
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "VAMO_FIXTURE_OTP_CODE": OTP,
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{parts.hostname}:{parts.port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
        "AUTH_SECRET": "switch-test-secret",
        "APP_URL": f"http://127.0.0.1:{port}",
    }
    proc, log_path = await asyncio.to_thread(_launch, repo, port, env)
    try:
        await asyncio.to_thread(_wait_for_server, proc, port, log_path)
        yield f"http://127.0.0.1:{port}"
    finally:
        with contextlib.suppress(ProcessLookupError, PermissionError):
            os.killpg(proc.pid, signal.SIGTERM)
        for name, content in touched.items():
            (repo / name).write_bytes(content)


async def old(client: httpx.AsyncClient, base: str, name: str, token: str, data: dict) -> dict:
    headers = dict(UA)
    if token:
        headers["authorization"] = f"Bearer {token}"
    answer = await client.post(f"{base}/api/commands/{name}", headers=headers, json=data, timeout=120.0)
    body = answer.json()
    assert "data" in body, f"OLD {name}: {answer.status_code} {str(body)[:200]}"
    return body["data"]


async def old_signup(client: httpx.AsyncClient, base: str, phone: str, name: str) -> str:
    await old(client, base, "auth.sendIntentCode", "", {"phone": phone, "intent": "signUp"})
    proven = await old(client, base, "auth.verifyIntentCode", "", {"phone": phone, "intent": "signUp", "code": OTP})
    done = await old(client, base, "auth.completeSignUp", "", {"completionToken": proven["completionToken"], "displayName": name, "password": "secret-pw-1"})
    return done["session"]["token"]


async def test_the_switch(api: httpx.AsyncClient, database: db.Db, old_base: str) -> None:
    async with httpx.AsyncClient() as raw:
        coach_token = await signup(api, fresh_phone(), "Wren Ellis")
        coach = await onboard_coach(api, coach_token, "Wren Ellis")
        court = (await api.post("/v1/coach/courts", headers=keyed(coach), json={"name": "Switch Court"})).json()["id"]
        await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "wren-tennis", "takesCash": True})
        await api.put("/v1/coach/hours", headers=coach, json={"hours": [{"weekday": 6, "startTime": "09:00", "endTime": "12:00"}], "gapMinutes": 15})
        offering = (
            await api.post(
                "/v1/coach/offerings",
                headers=keyed(coach),
                json=series("Switch Clinic", "10:00", ["venmo", "cash"], court, day=DAYS_AWAY, extra={"repeatWeekdays": [world.weekday_in(3)]}),
            )
        ).json()["offering"]
        sessions = (await api.get("/v1/sessions", headers=coach, params={"limit": 30})).json()["items"]
        first, second = [s["id"] for s in sessions if s["offeringId"] == offering["id"]][:2]

        cora_phone = fresh_phone()
        cora_token = await old_signup(raw, old_base, cora_phone, "Cora Cross")
        cora = {"authorization": f"Bearer {cora_token}"}
        me = await api.get("/v1/me/account", headers=cora)
        assert (me.json()["phone"], me.json()["displayName"]) == (cora_phone, "Cora Cross")
        await old(
            raw,
            old_base,
            "onboarding.complete",
            cora_token,
            {"displayName": "Cora Cross", "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
        )
        [cora_player] = [p for p in (await api.get("/v1/players", headers=cora)).json()["items"] if p["guardianUserId"] is None]

        code = re.search(r"invite=([0-9a-f]+)", (await api.get("/v1/coach/invite-page", headers=coach)).json()["inviteUrl"]).group(1)
        await api.post("/v1/me/coaches", headers=keyed(cora), json={"code": code, "playerId": cora_player["id"]})

        booked = (await api.post("/v1/bookings", headers=keyed(cora), json={"sessionId": first, "playerIds": [cora_player["id"]], "method": "venmo"})).json()[
            "booking"
        ]
        cancelled = await old(raw, old_base, "bookings.cancel", cora_token, {"bookingId": booked["id"]})
        assert cancelled["booking"]["status"] == "cancelled"
        assert (await api.get(f"/v1/bookings/{booked['id']}", headers=cora)).json()["booking"]["status"] == "cancelled"

        invited = (await api.post(f"/v1/coach/sessions/{second}/invites", headers=keyed(coach), json={"playerId": cora_player["id"]})).json()["bookingId"]
        accepted = await old(raw, old_base, "bookings.acceptInvite", cora_token, {"bookingId": invited, "method": "venmo"})
        assert accepted["confirmed"] == 1
        live = (await api.get(f"/v1/bookings/{invited}", headers=cora)).json()["booking"]
        assert live["status"] == "confirmed"
        paid = await api.post(f"/v1/bookings/{invited}/mark-sent", headers=keyed(cora), json={"method": "venmo"})
        assert paid.json()["booking"]["paymentStatus"] == "due"

        [coach_user] = await database.query("SELECT id FROM users WHERE display_name = 'Wren Ellis'")
        thread = (await old(raw, old_base, "messages.start", cora_token, {"userId": coach_user["id"]}))["threadId"]
        await old(raw, old_base, "messages.send", cora_token, {"threadId": thread, "body": "Hi from the old app"})
        seen = (await api.get(f"/v1/threads/{thread}/messages", headers=coach)).json()["messages"]
        assert "Hi from the old app" in [m.get("body") for m in seen]
        reply = await api.post(f"/v1/threads/{thread}/messages", headers=keyed(coach), json={"body": "Hi back from the new app"})
        assert reply.status_code == 201
        back = await old(raw, old_base, "messages.read", cora_token, {"threadId": thread})
        assert "Hi back from the new app" in [m.get("body") for m in back["messages"]]
        both = await old(raw, old_base, "messages.read", coach_token, {"threadId": thread})
        assert {"Hi from the old app", "Hi back from the new app"} <= {m.get("body") for m in both["messages"]}

        thread_state = await api.get("/v1/todo/thread", headers=cora)
        done = thread_state.json()["done"]
        assert any(d["id"] == f"invite:{invited}" for d in done), thread_state.text[:200]
