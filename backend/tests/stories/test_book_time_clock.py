import datetime
from collections.abc import Iterator
from contextlib import contextmanager

import httpx

from app.core import clock, db, ids, settings
from app.domains.events.service.waitlist import expire_registration_holds
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import base_env
from tests.stories.money import coach as money_coach

LA = "America/Los_Angeles"


def _biz_today() -> str:
    return (world.now_la().date() - datetime.timedelta(days=8)).isoformat()


def _biz_later() -> str:
    return (world.now_la().date() - datetime.timedelta(days=1)).isoformat()


def _fixture_now() -> str:
    return clock.iso(time_.zoned_to_utc(_biz_today(), "16:25", LA)).replace(".000Z", "Z")


@contextmanager
def fixture_business_now(guard: bool = True) -> Iterator[None]:
    env = {**base_env(), "VAMO_FIXTURE_BUSINESS_NOW": _fixture_now()}
    if not guard:
        env = {k: v for k, v in env.items() if k != "VAMO_FIXTURE_OPT_IN"}
    settings.override(env)
    try:
        yield
    finally:
        settings.override(base_env())


def _at(day: str, at: str) -> str:
    return clock.iso(time_.zoned_to_utc(day, at, LA))


async def _world(api: httpx.AsyncClient) -> dict:

    coach = await money_coach(api, card=True)
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, rate_private_cents = 9000, timezone = $2, gap_minutes = 0 WHERE id = $1",
        [coach["providerId"], LA],
    )
    phone = await on_the_phone(coach)
    saved = await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": "court-biz-1"}, json={"name": "Acorn Park"})
    assert saved.status_code == 201, saved.text[:200]
    for day, start, end in [(_biz_today(), "15:00", "19:00"), (_biz_later(), "09:00", "13:00")]:
        await db.db.query(
            "INSERT INTO provider_availability_once (id, provider_id, on_date, start_time, end_time) VALUES ($1, $2, $3, $4, $5)",
            [ids.new_id("avo"), coach["providerId"], day, start, end],
        )
    slug = (await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]]))[0]["slug"]
    return {"coach": coach, "slug": slug}


async def _open(api: httpx.AsyncClient, slug: str, day: str, days: int = 8, headers: dict | None = None) -> dict:
    found = await api.get(f"/v1/coaches/{slug}/open-times", headers=headers, params={"from": day, "days": days, "role": "private"})
    assert found.status_code == 200, found.text[:200]
    return found.json()


def _slot(body: dict, day: str, at: str) -> dict | None:
    for d in body["days"]:
        if d["date"] == day:
            for s in d["slots"]:
                if s["startsAt"] == _at(day, at):
                    return s
    return None


async def test_business_clock_books_wall_past_slot(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    slug = made["slug"]
    with fixture_business_now():
        body = await _open(api, slug, _biz_today())
        assert body["today"] == _biz_today()
        assert [s["startsAt"] for s in next(d["slots"] for d in body["days"] if d["date"] == _biz_today())] == [
            _at(_biz_today(), t) for t in ("17:00", "18:00")
        ]
        assert [s["startsAt"] for s in next(d["slots"] for d in body["days"] if d["date"] == _biz_later())] == [
            _at(_biz_later(), t) for t in ("09:00", "10:00", "11:00", "12:00")
        ]
        player = await world.player("Maya Biz")
        mine = await on_the_phone(player)
        token = _slot(body, _biz_later(), "10:00")["slotToken"]
        quoted = await api.post("/v1/open-times/quote", headers=mine, json={"slotToken": token})
        assert (quoted.status_code, quoted.json()["bookable"]) == (200, True)
        done = await api.post("/v1/open-times/book", headers={**mine, "Idempotency-Key": "biz-book-1"}, json={"slotToken": token, "method": "venmo"})
        assert done.json()["booking"]["status"] == "confirmed"
        session = (await db.db.query("SELECT s.starts_at FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.booked_from_availability"))[0]
        assert session["starts_at"] < world.now_utc()
        first = await api.post(
            "/v1/open-times/book",
            headers={**mine, "Idempotency-Key": "biz-book-2"},
            json={"slotToken": _slot(body, _biz_today(), "17:00")["slotToken"], "method": "venmo"},
        )
        assert first.json()["booking"]["status"] == "confirmed"
        again = await _open(api, slug, _biz_today())
        assert _slot(again, _biz_later(), "10:00") is None
        assert _slot(again, _biz_today(), "17:00") is None
        assert _slot(again, _biz_later(), "09:00") is not None


async def test_card_hold_uses_business_clock(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    slug = made["slug"]
    with fixture_business_now():
        body = await _open(api, slug, _biz_today())
        sam = await on_the_phone(await world.player("Sam Hold"))
        held = await api.post(
            "/v1/open-times/book",
            headers={**sam, "Idempotency-Key": "biz-hold-1"},
            json={"slotToken": _slot(body, _biz_later(), "11:00")["slotToken"], "method": "card"},
        )
        assert held.json()["booking"]["status"] == "held"
        row = (await db.db.query("SELECT hold_expires_at AS hold FROM bookings WHERE id = $1", [held.json()["booking"]["id"]]))[0]
        now = datetime.datetime.fromisoformat(_fixture_now().replace("Z", "+00:00"))
        assert row["hold"] > now
        assert (row["hold"] - now).total_seconds() < 31 * 60


async def test_fixture_clock_guards_offering_create(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    coach = made["coach"]
    phone = await on_the_phone(coach)
    body = {
        "kind": "private",
        "title": "Private lesson",
        "capacity": 1,
        "priceCents": 9000,
        "methods": ["venmo"],
        "startDate": _biz_later(),
        "startTime": "14:00",
        "durationMinutes": 60,
    }
    denied = await api.post("/v1/coach/offerings", headers={**phone, "Idempotency-Key": "off-wall-1"}, json=body)
    assert refusal(denied)[2] == "start_passed"
    with fixture_business_now():
        made2 = await api.post("/v1/coach/offerings", headers={**phone, "Idempotency-Key": "off-biz-1"}, json=body)
        assert made2.status_code == 201, made2.text[:200]


async def test_token_from_fixture_clock_dead_without_it(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    slug = made["slug"]
    with fixture_business_now():
        body = await _open(api, slug, _biz_today())
        token = _slot(body, _biz_later(), "12:00")["slotToken"]
    real = await _open(api, slug, _biz_today())
    assert real["today"] == world.now_la().date().isoformat()
    assert all(d["date"] != _biz_later() for d in real["days"])
    maya = await on_the_phone(await world.player("Maya Real"))
    dead = await api.post("/v1/open-times/book", headers={**maya, "Idempotency-Key": "biz-dead-1"}, json={"slotToken": token, "method": "venmo"})
    assert refusal(dead) == (409, "conflict", "time_unavailable")
    assert (await db.db.query("SELECT count(*)::int AS n FROM bookings"))[0]["n"] == 0


async def test_business_clock_without_guard_refused(api: httpx.AsyncClient) -> None:
    made = await _world(api)
    with fixture_business_now(guard=False):
        found = await api.get(f"/v1/coaches/{made['slug']}/open-times", params={"from": _biz_today(), "days": 8, "role": "private"})
        assert found.status_code == 500
        assert found.json()["error"]["code"] == "internal"


async def test_hold_survives_sweep_on_business_clock(api: httpx.AsyncClient) -> None:

    with fixture_business_now():
        coach = await world.coach()
        await db.db.query(
            "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_hold1', charges_enabled = true, payouts_enabled = true WHERE id = $1",
            [coach["providerId"]],
        )
        camp = await world.camp(
            coach,
            title="Hold Camp",
            audience="adults",
            methods=["card"],
            capacity=10,
            schedule={"startDate": _biz_later(), "endDate": _biz_later(), "startTime": "09:00", "endTime": "12:00"},
            options=[{"label": "Week", "priceCents": 40000}],
        )
        maya = await world.player("Maya Hold")
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
        signed = await world.registered(maya, camp, method="card")
        reg_id = signed["registrations"][0]["id"]
        assert signed["registrations"][0]["status"] == "held"
        [row] = await db.db.query("SELECT hold_expires_at AS hold, status FROM event_registrations WHERE id = $1", [reg_id])
        biz = datetime.datetime.fromisoformat(_fixture_now().replace("Z", "+00:00"))
        assert row["hold"].replace(tzinfo=datetime.UTC) == biz + datetime.timedelta(minutes=30)
        assert await expire_registration_holds(db.db) == 0
        assert (await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [reg_id])) == [{"status": "held"}]
