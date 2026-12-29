from __future__ import annotations

import re
from datetime import timedelta
from uuid import uuid4

import httpx

from app.core import clock
from app.core import db as _db
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people


async def _confirmed_series(api: httpx.AsyncClient, end: str | None = None) -> tuple[dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    maya = await world.player("Maya Chen")

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(maya, prow["code"], maya["playerId"])
    start = world.in_days(2)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        startDate=start,
        startTime="17:00",
        repeatWeekdays=[world.api_weekday(start)],
        **({"endDate": end} if end else {}),
        for_player_id=maya["playerId"],
    )
    return teacher, coach, maya, {"offering": group["offering"], "sessionsCreated": group["sessionsCreated"]}


async def _scheduled(offering_id: str) -> int:
    [row] = await _db.db.query("SELECT count(*)::int AS n FROM sessions WHERE offering_id = $1 AND status = 'scheduled'", [offering_id])
    return row["n"]


async def test_shorten_undo_and_day_round_trip(api: httpx.AsyncClient) -> None:
    _teacher, team, _maya, made = await _confirmed_series(api)
    full = await _scheduled(made["offering"]["id"])
    short = await api.patch(
        f"/v1/coach/offerings/{made['offering']['id']}",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"endDate": world.in_days(2 + 7), "holidays": "keep"},
    )
    assert short.status_code == 200, short.text[:300]
    assert await _scheduled(made["offering"]["id"]) == 2
    undo = await api.patch(
        f"/v1/coach/offerings/{made['offering']['id']}",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"endDate": None, "holidays": "keep"},
    )
    assert undo.status_code == 200, undo.text[:300]
    assert await _scheduled(made["offering"]["id"]) == full
    tue = world.api_weekday(world.in_days(2))
    thu = world.api_weekday(world.in_days(4))
    to_thu = await api.post(
        f"/v1/coach/offerings/{made['offering']['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [thu], "holidays": "keep"},
    )
    assert to_thu.status_code == 200, to_thu.text[:300]
    back = await api.post(
        f"/v1/coach/offerings/{made['offering']['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [tue], "holidays": "keep"},
    )
    assert back.status_code == 200, back.text[:300]
    assert await _scheduled(made["offering"]["id"]) > 0
    assert api


async def test_extend_skips_moved_lesson_original_date(api: httpx.AsyncClient) -> None:
    _teacher, team, _maya, made = await _confirmed_series(api, world.in_days(2 + 7 * 2))
    ids = await _db.db.query("SELECT id, starts_at AS s FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made["offering"]["id"]])
    moved = await api.post(
        f"/v1/coach/sessions/{ids[1]['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"date": world.in_days(2 + 7 + 1), "allowOverlap": True},
    )
    assert moved.status_code == 200, moved.text[:300]
    grown = await api.patch(
        f"/v1/coach/offerings/{made['offering']['id']}",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"endDate": world.in_days(2 + 7 * 5), "holidays": "keep"},
    )
    assert grown.status_code == 200, grown.text[:300]
    assert (
        await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2", [made["offering"]["id"], ids[1]["s"]])
        == []
    )


async def test_partly_confirmed_keeps_card(api: httpx.AsyncClient) -> None:
    teacher, _coach, maya, made = await _card_after_series(api)
    mine = await on_the_phone(maya)
    accepted = await api.post(
        f"/v1/bookings/{made['booking']['id']}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"allInSeries": True, "method": "card"}
    )
    assert accepted.json()["checkoutUrl"]
    [soon] = await _db.db.query("SELECT s.id FROM sessions s WHERE s.offering_id = $1 ORDER BY s.starts_at DESC LIMIT 1", [made["offering"]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '30 minutes', ends_at = now() + interval '90 minutes' WHERE id = $1", [soon["id"]])
    clock.pin(clock.now() + timedelta(hours=1))
    try:
        await _people.pay_checkout(api, accepted.json()["checkoutUrl"])
    finally:
        clock.pin(None)
    counts = await _db.db.query(
        "SELECT status, count(*)::int AS n FROM bookings WHERE offering_id = $1 GROUP BY status ORDER BY status", [made["offering"]["id"]]
    )
    n = made["sessionsCreated"]
    assert [(r["status"], r["n"]) for r in counts] == [("confirmed", n - 1), ("invited", 1)]
    [note] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'booking.partly_confirmed'", [maya["userId"]])
    assert note["title"] == f"{n - 1} of {n} lessons confirmed"
    assert re.match(r"^[A-Z][a-z]{2} \d{1,2} couldn’t be confirmed; ask Alex\.$", note["body"]), note["body"]
    assert len(await _db.db.query("SELECT 1 FROM payment_methods WHERE user_id = $1 AND is_default", [maya["userId"]])) == 1
    assert teacher


async def _card_after_series(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    await _people.connect_card(api, teacher)
    maya = await world.player("Maya Chen")

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(maya, prow["code"], maya["playerId"])
    start = world.in_days(2)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["card"],
        cardTiming="after_session",
        startDate=start,
        startTime="17:00",
        repeatWeekdays=[world.api_weekday(start)],
        for_player_id=maya["playerId"],
    )
    [booking] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.status = 'invited' ORDER BY s.starts_at LIMIT 1",
        [group["offering"]["id"]],
    )
    made = {"offering": group["offering"], "sessionsCreated": group["sessionsCreated"], "booking": booking}
    return teacher, coach, maya, made
