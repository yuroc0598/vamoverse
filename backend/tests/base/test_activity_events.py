import os
from urllib.parse import urlsplit

import httpx
import pytest_asyncio

from app.core import db, settings
from app.core.activity import sink as activity_sink
from app.domains.accounts.service.accounts import ensure_actor
from app.domains.accounts.service.sessions import create_session as open_session
from app.domains.bookings.service.attendance import complete_sessions
from app.domains.settlement.service.settlement import run_effects
from app.main import app
from tests import world
from tests.coverage import recorded
from tests.stories import people as story_people
from tests.stories.conftest import Client as KeyedClient


def _fixture_env() -> dict[str, str]:
    host = urlsplit(os.environ["DATABASE_URL"]).hostname or "127.0.0.1"
    port = urlsplit(os.environ["DATABASE_URL"]).port or 5432
    return {
        "VAMO_FIXTURE_OTP_CODE": "452683",
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "NODE_ENV": "test",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{host}:{port}",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def _events(user_id: str | None = None) -> list[dict]:
    await activity_sink.flush_activity()
    if user_id is None:
        return await db.db.query("SELECT name, user_id, source, request_id, ok, code, props FROM activity_log WHERE kind = 'event' ORDER BY id")
    return await db.db.query(
        "SELECT name, user_id, source, request_id, ok, code, props FROM activity_log WHERE kind = 'event' AND user_id = $1 ORDER BY id",
        [user_id],
    )


async def _booker(api: httpx.AsyncClient, name: str, user_id: str, phone: str) -> tuple[dict, dict]:
    made = await ensure_actor(db.db, {"id": user_id, "email": f"{user_id}@example.com", "name": name})
    await db.db.query(
        "UPDATE users SET phone = $2, phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"], phone],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": name, "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    return made, {"authorization": f"Bearer {session['token']}"}


async def test_book_open_and_pay_writes_each_step_as_an_event(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    settings.override(_fixture_env())
    try:
        await story_people.card_coach(api)
        teacher = await story_people.teacher("Alex Rivera")
        early = await world.lesson(teacher, priceCents=4000, methods=["card"])
        early_id = {"id": await story_people.session_id(early["offering"]["id"])}
    finally:
        settings.override(None)
    activity_sink._rows.clear()
    made = await ensure_actor(db.db, {"id": "usr_eventsmaya1", "email": "eventsmaya1@example.com", "name": "Maya Chen"})
    await db.db.query(
        "UPDATE users SET phone = '+14155550199', phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"]],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": "Maya Chen", "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    phone = {"authorization": f"Bearer {session['token']}"}
    key = {"Idempotency-Key": "book-open-pay-1"}
    booked_response = await api.post("/v1/bookings", headers={**phone, **key}, json={"sessionId": early_id["id"], "method": "card"})
    assert booked_response.status_code == 201, booked_response.text[:300]
    booked = booked_response.json()
    opened = await api.post(f"/v1/bookings/{booked['booking']['id']}/checkout", headers=phone, json={})
    assert opened.status_code in (200, 201), opened.text[:200]
    await story_people.pay_checkout(api, opened.json()["checkoutUrl"])
    mine = await _events(made["userId"])
    assert [e["name"] for e in mine] == ["signup.completed", "booking.created", "checkout.opened", "payment.card_paid"]
    mine = mine[1:]
    assert mine[0]["props"]["bookingId"] == booked["booking"]["id"]
    assert mine[0]["props"]["sessionId"] == early_id["id"]
    assert mine[0]["props"]["method"] == "card"
    assert mine[2]["source"] == "dev"
    assert mine[2]["props"]["bookingId"] == booked["booking"]["id"]
    assert mine[2]["props"]["purpose"] == "booking"
    assert mine[2]["props"]["amountCents"] == 4000
    [command] = await db.db.query(
        "SELECT request_id FROM activity_log WHERE kind = 'command' AND name LIKE '%ookings.create%' OR name LIKE '%ooking%' ORDER BY id LIMIT 1"
    )
    assert mine[0]["request_id"] == command["request_id"]


async def test_a_declined_card_after_the_lesson_shows_as_a_failed_charge(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    settings.override(_fixture_env())
    try:
        await story_people.card_coach(api)
        teacher = await story_people.teacher("Alex Rivera")
        late = await world.lesson(teacher, priceCents=9000, methods=["card"], cardTiming="after_session", kind="private", capacity=1)
        late_id = {"id": await story_people.session_id(late["offering"]["id"])}
    finally:
        settings.override(None)
    activity_sink._rows.clear()
    made = await ensure_actor(db.db, {"id": "usr_eventsmaya2", "email": "eventsmaya2@example.com", "name": "Maya Chen"})
    await db.db.query(
        "UPDATE users SET phone = '+14155550198', phone_verified_at = now(), adult_confirmed_at = now(), password_set_at = now() WHERE id = $1",
        [made["userId"]],
    )
    first = await open_session(db.db, made["userId"], "app")
    onboarded = await api.post(
        "/v1/me/onboarding",
        headers={"authorization": f"Bearer {first['token']}"},
        json={"displayName": "Maya Chen", "adult": True, "playsTennis": True, "level": {"tier": "intermediate"}},
    )
    assert onboarded.status_code in (200, 201), onboarded.text[:200]
    await db.db.query("UPDATE users SET onboarded_at = now() WHERE id = $1", [made["userId"]])
    session = await open_session(db.db, made["userId"], "app")
    phone = {"authorization": f"Bearer {session['token']}"}
    booked_response = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": "book-late-pay-1"}, json={"sessionId": late_id["id"], "method": "card"}
    )
    assert booked_response.status_code == 201, booked_response.text[:300]
    booked = booked_response.json()
    if booked.get("checkoutUrl"):
        await story_people.pay_checkout(api, booked["checkoutUrl"])
    await db.db.query("UPDATE payment_methods SET id = id || '_declined' WHERE user_id = $1", [made["userId"]])
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '72 hours', ends_at = now() - interval '71 hours' WHERE id = $1",
        [late_id["id"]],
    )
    await run_effects(db.db, await complete_sessions(db.db))
    failed = [e for e in await _events(made["userId"]) if e["name"] == "payment.charge_failed"]
    assert len(failed) == 1
    assert failed[0]["ok"] is False
    assert failed[0]["props"]["bookingId"] == booked["booking"]["id"]
    assert failed[0]["props"]["amountCents"] == 9000


async def test_venmo_sent_marked_paid_and_undone_are_three_payment_events(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        await db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [coach["providerId"]])
        evening = await world.lesson(coach, methods=["venmo"], priceCents=5000)
        evening_id = {"id": await story_people.session_id(evening["offering"]["id"])}
    finally:
        settings.override(None)
    activity_sink._rows.clear()
    ravi, phone = await _booker(api, "Ravi Shah", "usr_eventsravi1", "+14155550196")
    coach_headers = {"authorization": f"Bearer {(await open_session(db.db, coach['userId'], 'app'))['token']}"}
    booked_response = await api.post(
        "/v1/bookings", headers={**phone, "Idempotency-Key": "book-venmo-1"}, json={"sessionId": evening_id["id"], "method": "venmo"}
    )
    assert booked_response.status_code == 201, booked_response.text[:300]
    booking_id = booked_response.json()["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{booking_id}/mark-sent", headers=phone, json={"method": "venmo"})
    assert sent.status_code in (200, 201), sent.text[:200]
    paid = await api.post(f"/v1/coach/bookings/{booking_id}/mark-paid", headers=coach_headers, json={"method": "venmo"})
    assert paid.status_code in (200, 201), paid.text[:200]
    undone = await api.post(f"/v1/coach/bookings/{booking_id}/mark-not-paid", headers=coach_headers, json={})
    assert undone.status_code in (200, 204), undone.text[:200]
    names = [e["name"] for e in await _events()]
    assert {"payment.sent", "payment.marked_paid", "payment.unmarked"} <= set(names)
    mine = await _events(ravi["userId"])
    assert next(e for e in mine if e["name"] == "payment.sent")["props"]["bookingId"] == booking_id
    assert next(e for e in mine if e["name"] == "payment.sent")["props"]["method"] == "venmo"


async def test_join_connect_and_chat_each_leave_one_event_with_ids_only(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    settings.override(_fixture_env())
    try:
        coach = await world.coach()
        [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    finally:
        settings.override(None)
    activity_sink._rows.clear()
    maya, maya_phone = await _booker(api, "Maya Lee", "usr_eventsmaya3", "+14155550195")
    dana, dana_phone = await _booker(api, "Dana Cruz", "usr_eventsdana3", "+14155550196")
    assert (await api.post("/v1/me/coaches", headers=maya_phone, json={"code": prow["code"]})).is_success
    asked = await api.post("/v1/connection-requests", headers=maya_phone, json={"userId": dana["userId"], "note": "Want to hit Saturday?"})
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=dana_phone)
    thread = accepted.json()["threadId"]
    assert (await api.post(f"/v1/threads/{thread}/messages", headers=maya_phone, json={"body": "See you at 9"})).is_success
    left = {event["name"]: event for event in await _events()}
    assert left["client.joined"]["user_id"] == maya["userId"]
    assert (left["connection.requested"]["user_id"], left["connection.requested"]["props"]["withNote"]) == (maya["userId"], True)
    assert left["connection.requested"]["props"]["userId"] == dana["userId"]
    assert (left["connection.accepted"]["user_id"], left["connection.accepted"]["props"]["requestId"]) == (dana["userId"], asked.json()["requestId"])
    assert (left["message.sent"]["user_id"], left["message.sent"]["props"]["threadId"]) == (maya["userId"], thread)
    assert "9" not in str(left["message.sent"]["props"].get("body", "")) and "Saturday" not in str(left)


async def test_a_search_leaves_what_was_looked_for_but_not_the_words(api: httpx.AsyncClient, database: db.Db, monkeypatch) -> None:
    monkeypatch.setenv("LOG_SINK", "table")
    activity_sink._rows.clear()
    asked = [("q", "Rivera"), ("what", "group"), ("what", "camp"), ("days", "6"), ("matchLevel", "false")]
    assert (await api.get("/v1/search", params=asked)).status_code == 200
    [event] = await _events()
    seen = {key: value for key, value in event["props"].items() if key != "subjects"}
    assert (event["name"], event["user_id"]) == ("search.find", None)
    assert seen == {"queryLength": 6, "results": 0, "what": ["group", "camp"], "days": [6], "matchLevel": False}
