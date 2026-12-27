from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.schemas import StartThread
from app.domains.chat.service.starting import start_thread
from app.domains.connections.service.connections import block_request, request_connection
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _setup(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach("Olga Owner")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Pam Parent")
    junior = await world.junior(parent, "Kid Junior", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    stranger = await world.player("Uri Uninvited")
    blocked = await world.player("Blake Blocked")
    asked = await request_connection(db.db, blocked, teacher["userId"], None)
    await block_request(db.db, teacher, asked["requestId"], None)
    other = await world.coach("Otto Other")
    group = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    [sess] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    made = await api.post("/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": sess["id"], "playerIds": [junior["id"]]})
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    camp = await host_events_svc.create_event(
        db.db,
        teacher["providerId"],
        teacher,
        NewEvent.model_validate(
            {
                "kind": "camp",
                "locationName": "Central Park Courts",
                "title": "Camp",
                "audience": "all",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": ["cash"],
                "options": [{"label": "Open", "priceCents": 1000, "capacity": 8}],
            }
        ),
    )
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    await host_events_svc.publish_event(db.db, teacher, event_id)
    signed = await register_family(db.db, parent, event_id, NewRegistration(player_id=junior["id"], option_id=option_id, photo_consent=True), uuid4().hex, None)
    return {
        "teacher": teacher,
        "parent": parent,
        "junior": junior,
        "stranger": stranger,
        "blocked": blocked,
        "other": other,
        "session": sess,
        "booking": booking_id,
        "event": event_id,
        "option": option_id,
        "reg": signed["registration"]["id"],
    }


async def test_stranger_blocked_other_see_nothing(api: httpx.AsyncClient) -> None:
    env = await _setup(api)
    outsiders = {
        "stranger": await on_the_phone(env["stranger"]),
        "blocked": await on_the_phone(env["blocked"]),
        "other": await on_the_phone(env["other"]),
    }
    probes: list[tuple[str, str, object]] = [
        ("GET", f"/v1/bookings/{env['booking']}", None),
        ("GET", f"/v1/coach/sessions/{env['session']['id']}/roster", None),
        ("GET", f"/v1/host/events/{env['event']}/registrations", None),
        ("GET", f"/v1/coach/client-context/{env['parent']['userId']}", None),
        ("GET", "/v1/coach/money/ledger", None),
    ]
    for name, headers in outsiders.items():
        for method, path, body in probes:
            answer = await api.request(method, path, headers=headers, json=body)
            if answer.status_code == 200:
                assert answer.json() == {"client": None}, (name, method, path, answer.text[:160])
            else:
                assert answer.status_code in (403, 404), (name, method, path, answer.status_code, answer.text[:160])
    mine = await api.get("/v1/players", headers=outsiders["stranger"])
    assert mine.status_code == 200
    assert {entry["userId"] for entry in mine.json()["items"]} == {env["stranger"]["userId"]}


async def test_outsider_mutations_denied(api: httpx.AsyncClient) -> None:
    env = await _setup(api)
    teacher = env["teacher"]
    from tests.api.people import on_the_phone as _phone

    stranger_h = await _phone(env["stranger"])
    blocked_h = await _phone(env["blocked"])
    other_h = await _phone(env["other"])
    thread = await start_thread(db.db, env["parent"], StartThread(provider_id=teacher["providerId"]))
    thread_id = thread["threadId"]
    probes = [
        (stranger_h, "GET", f"/v1/threads/{thread_id}", None),
        (stranger_h, "POST", f"/v1/threads/{thread_id}/messages", {"body": "hi"}),
        (blocked_h, "POST", "/v1/connection-requests", {"userId": teacher["userId"]}),
        (stranger_h, "POST", f"/v1/bookings/{env['booking']}/cancel", {}),
        (other_h, "POST", f"/v1/bookings/{env['booking']}/cancel", {}),
        (stranger_h, "POST", f"/v1/coach/bookings/{env['booking']}/mark-paid", {"method": "cash"}),
        (other_h, "POST", f"/v1/coach/bookings/{env['booking']}/mark-paid", {"method": "cash"}),
        (other_h, "GET", f"/v1/registrations/{env['reg']}", None),
        (stranger_h, "GET", f"/v1/registrations/{env['reg']}", None),
    ]
    for headers, method, path, body in probes:
        answer = await api.request(method, path, headers={**headers, "Idempotency-Key": uuid4().hex}, json=body)
        assert answer.status_code in (400, 403, 404), (method, path, answer.status_code, answer.text[:160])


async def test_reset_session_reads_nothing(api: httpx.AsyncClient) -> None:
    from datetime import timedelta

    from app.core import clock
    from app.domains.accounts.service.sessions import create_session as make_session

    person = await world.player("Rita Reset")
    session = await make_session(db.db, person["userId"], "app", password_reset_until=clock.now() + timedelta(minutes=15), primary_proof=None)
    headers = {"authorization": f"Bearer {session['token']}", "Idempotency-Key": uuid4().hex}
    for method, path in (("GET", "/v1/me/account"), ("GET", "/v1/coach/clients"), ("GET", "/v1/notifications")):
        answer = await api.request(method, path, headers=headers)
        assert answer.status_code in (401, 403), (method, path, answer.status_code, answer.text[:120])


async def test_same_idempotency_key_is_per_person(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Ivy Iso")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="all")
    [sess] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    key = uuid4().hex
    first = await world.player("Ann Key")
    second = await world.player("Bob Key")
    one = await api.post("/v1/bookings", headers={**await on_the_phone(first), "Idempotency-Key": key}, json={"sessionId": sess["id"]})
    two = await api.post("/v1/bookings", headers={**await on_the_phone(second), "Idempotency-Key": key}, json={"sessionId": sess["id"]})
    assert (one.status_code, two.status_code) == (201, 201)
    [rows] = await db.db.query("SELECT count(*)::int n FROM bookings WHERE session_id = $1", [sess["id"]])
    assert rows["n"] == 2


async def test_docs_closed_in_production() -> None:
    import importlib

    import httpx as _httpx

    from app.core import settings as _settings

    _settings.override({"NODE_ENV": "production"})
    try:
        import app.main as _main

        reloaded = importlib.reload(_main)
        transport = _httpx.ASGITransport(app=reloaded.app, raise_app_exceptions=False)
        async with _httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            assert (await client.get("/docs")).status_code == 404
            assert (await client.get("/openapi.json")).status_code == 404
    finally:
        _settings.override(None)
        importlib.reload(_main)
