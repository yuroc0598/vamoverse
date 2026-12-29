import httpx
import pytest

from app.core import db
from app.domains.devices.service.devices import register_device
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
from tests import world
from tests.api.people import delete_account, on_the_phone
from tests.stories.conftest import keyed


def _sentinel(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:
    calls: dict[str, list] = {"email": [], "sms": [], "push": []}

    async def fake_email(email: dict) -> None:
        calls["email"].append(email)

    async def fake_sms(to: str, body: str) -> bool:
        calls["sms"].append((to, body))
        return True

    async def fake_push(push: dict) -> str:
        calls["push"].append(push)
        return "sent"

    monkeypatch.setattr(dispatcher, "send_email", fake_email)
    monkeypatch.setattr(dispatcher, "send_sms", fake_sms)
    monkeypatch.setattr(dispatcher, "send_push", fake_push)
    return calls


async def _devices(database: db.Db) -> list:
    return await database.query('SELECT token, user_id AS "userId", environment FROM devices ORDER BY token')


async def test_token_registers_once_moves_with_sign_in(api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Push")
    sam = await world.player("Sam Push")
    token = "ab" * 32
    first = await api.post("/v1/devices", headers=keyed(await on_the_phone(maya)), json={"token": token.upper(), "environment": "sandbox"}, timeout=120.0)
    assert first.status_code == 201, first.text[:200]
    again = await api.post("/v1/devices", headers=keyed(await on_the_phone(maya)), json={"token": token, "environment": "sandbox"}, timeout=120.0)
    assert again.status_code == 201, again.text[:200]
    database = db.db
    assert await _devices(database) == [{"token": token, "userId": maya["userId"], "environment": "sandbox"}]
    moved = await api.post("/v1/devices", headers=keyed(await on_the_phone(sam)), json={"token": token, "environment": "production"}, timeout=120.0)
    assert moved.status_code == 201, moved.text[:200]
    assert await _devices(database) == [{"token": token, "userId": sam["userId"], "environment": "production"}]
    bad = await api.post("/v1/devices", headers=keyed(await on_the_phone(sam)), json={"token": "not-a-token", "environment": "sandbox"}, timeout=120.0)
    assert bad.status_code in (400, 422), bad.text[:200]


async def test_unregister_only_own_token_delete_removes_all(database: db.Db, api: httpx.AsyncClient) -> None:
    maya = await world.player("Maya Push")
    sam = await world.player("Sam Push")
    mine = keyed(await on_the_phone(maya))
    for token in ("aa" * 32, "bb" * 32):
        registered = await api.post("/v1/devices", headers=keyed(await on_the_phone(maya)), json={"token": token, "environment": "sandbox"}, timeout=120.0)
        assert registered.status_code == 201, registered.text[:200]
    foreign = await api.post("/v1/devices/unregister", headers=keyed(await on_the_phone(sam)), json={"token": "aa" * 32}, timeout=120.0)
    assert foreign.json() == {"removed": False}
    own = await api.post("/v1/devices/unregister", headers=mine, json={"token": "aa" * 32}, timeout=120.0)
    assert own.json() == {"removed": True}
    assert [d["token"] for d in await _devices(database)] == ["bb" * 32]
    gone = await delete_account(api, keyed(await on_the_phone(maya)))
    assert gone.status_code == 200, gone.text[:200]
    assert await _devices(database) == []


async def test_push_each_device_once_with_badge(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player("Maya Push")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await register_device(database, person["userId"], "bb" * 32, "production", None)
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "Tue 6pm", "link": "/b/bkg_1?t=x"})
    await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "Message", "body": "Hi", "link": "/messages/cnv_1"})
    await deliver_pending(database)
    assert len(calls["push"]) == 4
    assert {"token": "aa" * 32, "environment": "sandbox", "title": "Booked", "body": "Tue 6pm", "link": "/b/bkg_1?t=x", "badge": 0} in calls["push"]
    rows = await database.query("SELECT push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]])
    assert [r["push"] for r in rows] == ["sent", "sent"]
    await database.query("UPDATE notifications SET next_attempt_at = now()")
    assert await deliver_pending(database) == 0


async def test_no_repush_during_email_retry_skips_appless(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)

    async def boom(email: dict) -> None:
        raise RuntimeError("provider down")

    monkeypatch.setattr(dispatcher, "send_email", boom)
    maya = await world.player("Maya Push")
    sam = await world.player("Sam Push")
    await register_device(database, maya["userId"], "aa" * 32, "sandbox", None)
    await enqueue(database, {"userId": maya["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await enqueue(database, {"userId": sam["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    for _ in range(5):
        await database.query("UPDATE notifications SET next_attempt_at = now()")
        await deliver_pending(database)
    assert len(calls["push"]) == 1
    rows = await database.query(
        "SELECT u.display_name AS name, n.push_status AS push, n.email_status AS email"
        " FROM notifications n JOIN users u ON u.id = n.user_id ORDER BY u.display_name",
    )
    assert [(r["name"], r["push"], r["email"]) for r in rows] == [("Maya Push", "sent", "failed"), ("Sam Push", "skipped", "failed")]


async def test_gone_device_forgotten_retry_when_none_got_it(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)

    async def flaky(push: dict) -> str:
        if push["token"] == "aa" * 32:
            return "gone"
        raise RuntimeError("APNs 503")

    monkeypatch.setattr(dispatcher, "send_push", flaky)
    person = await world.player("Maya Push")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await register_device(database, person["userId"], "bb" * 32, "sandbox", None)
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    assert [d["token"] for d in await _devices(database)] == ["bb" * 32]
    [row] = await database.query("SELECT push_status AS push, email_status AS email FROM notifications WHERE user_id = $1", [person["userId"]])
    assert (row["push"], row["email"]) == ("pending", "sent")

    async def fixed(push: dict) -> str:
        calls["push"].append(push)
        return "sent"

    monkeypatch.setattr(dispatcher, "send_push", fixed)
    await database.query("UPDATE notifications SET next_attempt_at = now()")
    await deliver_pending(database)
    [done] = await database.query("SELECT push_status AS push, email_status AS email FROM notifications WHERE user_id = $1", [person["userId"]])
    assert (done["push"], done["email"]) == ("sent", "sent")


async def test_push_choice_off_still_emails_on_pushes_again(database: db.Db, api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    person = await world.player("Maya Push")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    off = await api.patch("/v1/me/account", headers=keyed(await on_the_phone(person)), json={"notifyPush": False}, timeout=120.0)
    assert off.status_code == 200, off.text[:200]
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    assert calls["push"] == []
    assert len(calls["email"]) == 1
    [row] = await database.query("SELECT push_status AS push, email_status AS email FROM notifications WHERE user_id = $1", [person["userId"]])
    assert (row["push"], row["email"]) == ("skipped", "sent")
    on = await api.patch("/v1/me/account", headers=keyed(await on_the_phone(person)), json={"notifyPush": True}, timeout=120.0)
    assert on.status_code == 200, on.text[:200]
    await enqueue(database, {"userId": person["userId"], "kind": "message.new", "title": "Message", "body": "Hi"})
    await deliver_pending(database)
    assert len(calls["push"]) == 1


async def test_new_rows_start_pending(database: db.Db) -> None:
    person = await world.player("Maya Push")
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "t", "body": "b"})
    [row] = await database.query("SELECT push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]])
    assert row["push"] == "pending"
    try:
        await database.query("UPDATE notifications SET push_status = 'nope'")
    except Exception:
        pass
    else:
        raise AssertionError("push_status check missing")
    [again] = await database.query("SELECT push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]])
    assert again["push"] == "pending"
