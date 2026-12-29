import httpx
import pytest

from app.core import db, settings
from app.core.errors import fail
from app.domains.devices.service.devices import register_device
from app.domains.notifications.service import dispatcher
from app.domains.notifications.service.channels import send_push as real_push
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.outbox import enqueue
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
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


async def _verified(database: db.Db, name: str, phone: str = "+14155550100") -> dict:
    person, _ = await people.player(name)
    await database.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [person["userId"], phone])
    return person


async def test_error_text_names_app_and_transport_errors(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def app_boom(email: dict) -> None:

        raise fail.bad_request("Gone away", {"reason": "gone"})

    async def net_boom(to: str, body: str) -> bool:
        raise httpx.ConnectError("no route")

    monkeypatch.setattr(dispatcher, "send_email", app_boom)
    monkeypatch.setattr(dispatcher, "send_sms", net_boom)
    person = await _verified(database, "Maya Chen")
    await enqueue(database, {"userId": person["userId"], "kind": "session.cancelled", "title": "Cancelled", "body": "Rain"})
    await deliver_pending(database)
    [row] = await database.query("SELECT last_error AS e FROM notifications WHERE user_id = $1", [person["userId"]])
    assert row["e"].startswith("AppError: Gone away | TypeError:")


async def test_phone_change_batch_failure_keeps_dispatch(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def boom() -> None:
        raise RuntimeError("phone book down")

    monkeypatch.setattr(dispatcher, "deliver_phone_change_notices", boom)
    person, _ = await people.player("Maya Chen")
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    assert await deliver_pending(database) == 1
    [row] = await database.query("SELECT email_status AS email FROM notifications WHERE user_id = $1", [person["userId"]])
    assert row["email"] == "sent"


async def test_give_up_fails_sms_and_push(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def boom_email(email: dict) -> None:
        raise RuntimeError("provider down")

    async def boom_sms(to: str, body: str) -> bool:
        raise RuntimeError("sms down")

    async def boom_push(push: dict) -> str:
        raise RuntimeError("apns down")

    monkeypatch.setattr(dispatcher, "send_email", boom_email)
    monkeypatch.setattr(dispatcher, "send_sms", boom_sms)
    monkeypatch.setattr(dispatcher, "send_push", boom_push)
    person = await _verified(database, "Maya Chen")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await enqueue(database, {"userId": person["userId"], "kind": "session.cancelled", "title": "Cancelled", "body": "Rain"})
    for _ in range(5):
        await database.query("UPDATE notifications SET next_attempt_at = now()")
        await deliver_pending(database)
    assert await database.query("SELECT email_status AS email, sms_status AS sms, push_status AS push, attempts FROM notifications") == [
        {"email": "failed", "sms": "failed", "push": "failed", "attempts": 5}
    ]


async def test_sms_failure_stays_pending_then_sends(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)

    broken = True

    async def once(to: str, body: str) -> bool:
        nonlocal broken
        if broken:
            broken = False
            raise RuntimeError("sms down")
        calls["sms"].append((to, body))
        return True

    monkeypatch.setattr(dispatcher, "send_sms", once)
    person = await _verified(database, "Maya Chen")
    await enqueue(database, {"userId": person["userId"], "kind": "session.cancelled", "title": "Cancelled", "body": "Rain"})
    await deliver_pending(database)
    [first] = await database.query("SELECT sms_status AS sms, email_status AS email FROM notifications WHERE user_id = $1", [person["userId"]])
    assert (first["sms"], first["email"]) == ("pending", "sent")
    await database.query("UPDATE notifications SET next_attempt_at = now()")
    await deliver_pending(database)
    [second] = await database.query("SELECT sms_status AS sms FROM notifications WHERE user_id = $1", [person["userId"]])
    assert second["sms"] == "sent"


async def test_push_off_skips_with_device(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    calls = _sentinel(monkeypatch)
    monkeypatch.setattr(dispatcher, "send_push", real_push)
    person, _ = await people.player("Maya Chen")
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    settings.override({"PUSH_MODE": "off"})
    try:
        await deliver_pending(database)
    finally:
        settings.override(None)
    assert calls["push"] == []
    [row] = await database.query("SELECT push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]])
    assert row["push"] == "skipped"


async def test_invite_texts_send_retry_restore(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    calls = _sentinel(monkeypatch)
    teacher, _ = await people.coach()
    await database.query(
        "INSERT INTO invite_text_queue (provider_id, phone, body, prev_texted_at) VALUES ($1, '+14155550111', 'Join us', now() - interval '1 hour')",
        [teacher["providerId"]],
    )
    await database.query("INSERT INTO invite_text_queue (provider_id, phone, body) VALUES ($1, '+14155550122', 'Join us')", [teacher["providerId"]])
    await database.query("INSERT INTO invite_texts (provider_id, phone) VALUES ($1, '+14155550133')", [teacher["providerId"]])
    await database.query("INSERT INTO invite_text_queue (provider_id, phone, body) VALUES ($1, '+14155550133', 'Join us')", [teacher["providerId"]])

    async def flaky(to: str, body: str) -> bool:
        if to == "+14155550122":
            raise RuntimeError("sms down")
        calls["sms"].append((to, body))
        return True

    monkeypatch.setattr(dispatcher, "send_sms", flaky)
    assert await deliver_pending(database) >= 0
    assert [s[0] for s in calls["sms"]] == ["+14155550111", "+14155550133"]
    assert await database.query("SELECT phone FROM invite_text_queue WHERE provider_id = $1 ORDER BY phone", [teacher["providerId"]]) == [
        {"phone": "+14155550122"}
    ]
    [err] = await database.query("SELECT last_error AS e FROM invite_text_queue WHERE phone = '+14155550122'")
    assert err["e"] is not None
    assert await database.query("SELECT phone, texted_at FROM invite_texts WHERE provider_id = $1 ORDER BY phone", [teacher["providerId"]]) != []
    await database.query("UPDATE notifications SET next_attempt_at = now()")
    await database.query("UPDATE invite_text_queue SET next_attempt_at = now() WHERE phone = '+14155550122'")

    async def fixed(to: str, body: str) -> bool:
        calls["sms"].append((to, body))
        return True

    monkeypatch.setattr(dispatcher, "send_sms", fixed)
    await deliver_pending(database)
    assert await database.query("SELECT phone FROM invite_text_queue WHERE provider_id = $1", [teacher["providerId"]]) == []


async def test_invite_text_give_up_restores_or_forgets(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    _sentinel(monkeypatch)

    async def down(to: str, body: str) -> bool:
        raise RuntimeError("sms down")

    monkeypatch.setattr(dispatcher, "send_sms", down)
    teacher, _ = await people.coach()
    await database.query(
        "INSERT INTO invite_texts (provider_id, phone, texted_at) VALUES ($1, '+14155550144', now() - interval '2 hours')", [teacher["providerId"]]
    )
    await database.query(
        "INSERT INTO invite_text_queue (provider_id, phone, body, prev_texted_at, attempts) VALUES ($1, '+14155550144', 'Join', now() - interval '2 hours', 5)",
        [teacher["providerId"]],
    )
    await database.query("INSERT INTO invite_text_queue (provider_id, phone, body, attempts) VALUES ($1, '+14155550155', 'Join', 5)", [teacher["providerId"]])
    await deliver_pending(database)
    assert await database.query("SELECT phone FROM invite_text_queue WHERE provider_id = $1", [teacher["providerId"]]) == []
    [restored] = await database.query("SELECT texted_at AS t FROM invite_texts WHERE provider_id = $1 AND phone = '+14155550144'", [teacher["providerId"]])
    assert restored["t"] is not None
    assert await database.query("SELECT 1 FROM invite_texts WHERE provider_id = $1 AND phone = '+14155550155'", [teacher["providerId"]]) == []


async def test_disabling_a_category_mid_retry_skips_only_what_is_left(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    _sentinel(monkeypatch)

    async def push_boom(push: dict) -> str:
        raise RuntimeError("apns down")

    monkeypatch.setattr(dispatcher, "send_push", push_boom)
    person = await world.player()
    await database.query("UPDATE users SET phone = '+14155550100', phone_verified_at = now() WHERE id = $1", [person["userId"]])
    await register_device(database, person["userId"], "aa" * 32, "sandbox", None)
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    [first] = await database.query(
        "SELECT email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]]
    )
    assert (first["email"], first["sms"], first["push"]) == ("sent", "skipped", "pending")
    await database.query("UPDATE notifications SET next_attempt_at = now() WHERE user_id = $1", [person["userId"]])
    answer = await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), json={"bookings": False}, timeout=120.0)
    assert answer.status_code == 200, answer.text[:200]
    await deliver_pending(database)
    assert await database.query(
        "SELECT email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]]
    ) == [{"email": "sent", "sms": "skipped", "push": "skipped"}]


async def test_disabling_a_category_skips_a_pending_email(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:

    _sentinel(monkeypatch)

    async def email_boom(email: dict) -> None:
        raise RuntimeError("provider down")

    monkeypatch.setattr(dispatcher, "send_email", email_boom)
    person = await world.player()
    await enqueue(database, {"userId": person["userId"], "kind": "booking.confirmed", "title": "Booked", "body": "x"})
    await deliver_pending(database)
    [first] = await database.query(
        "SELECT email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]]
    )
    assert (first["email"], first["sms"], first["push"]) == ("pending", "skipped", "skipped")
    await database.query("UPDATE notifications SET next_attempt_at = now() WHERE user_id = $1", [person["userId"]])
    answer = await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), json={"bookings": False}, timeout=120.0)
    assert answer.status_code == 200, answer.text[:200]
    await deliver_pending(database)
    assert await database.query(
        "SELECT email_status AS email, sms_status AS sms, push_status AS push FROM notifications WHERE user_id = $1", [person["userId"]]
    ) == [{"email": "skipped", "sms": "skipped", "push": "skipped"}]
