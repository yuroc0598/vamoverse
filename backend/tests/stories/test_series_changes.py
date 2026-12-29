from __future__ import annotations

import re
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.bookings.service.settling import charge_day_before
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people

DAY_NAMES = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"]


async def _junior_series(
    api: httpx.AsyncClient, methods: list[str], card_timing: str | None = None, start_in_days: int = 2, end: str | None = None
) -> tuple[dict, dict, dict, dict, dict]:
    teacher, coach = await _people.coach("Alex Rivera")
    if "card" in methods:
        await _people.connect_card(api, teacher)
    dave = await world.player("Dave Kim")
    [leo] = await _people.kids(dave, ("Leo Kim",))
    await _db.db.query("UPDATE players SET birth_date = make_date(date_part('year', now())::int - 12, 1, 1) WHERE id = $1", [leo["id"]])

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(dave, prow["code"], leo["id"])
    start = world.in_days(start_in_days)
    group = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=methods,
        **({"cardTiming": card_timing} if card_timing else {}),
        startDate=start,
        startTime="19:00",
        repeatWeekdays=[world.api_weekday(start)],
        **({"endDate": end} if end else {}),
        for_player_id=leo["id"],
    )
    [booking] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 AND b.status = 'invited' ORDER BY s.starts_at LIMIT 1",
        [group["offering"]["id"]],
    )
    made = {"offering": group["offering"], "sessionsCreated": group["sessionsCreated"], "booking": booking}
    return teacher, coach, dave, leo, made


async def _accept(api: httpx.AsyncClient, mine: dict, bid: str, body: dict) -> dict:
    res = await api.post(f"/v1/bookings/{bid}/accept-invite", headers={**mine, "Idempotency-Key": uuid4().hex}, json=body)
    assert res.status_code == 200, res.text[:300]
    return res.json()


async def test_students_counts_confirmed_only(api: httpx.AsyncClient) -> None:
    _teacher, team, dave, leo, made = await _junior_series(api, ["cash"])
    mine = await on_the_phone(dave)
    [row] = (await api.get("/v1/coach/clients", headers=team)).json()["items"]
    assert (row["playerName"], row["age"], row["upcoming"], row["owedCents"]) == ("Leo Kim", 12, 0, 0)
    page = await api.get(f"/v1/coach/clients/{leo['id']}", headers=team)
    assert page.status_code == 200, page.text[:300]
    body = page.json()
    day = DAY_NAMES[world.api_weekday(world.in_days(2))]
    assert len(body["lessons"]) == 1
    assert body["lessons"][0]["title"] == "Private lesson"
    assert re.match(rf"^{day} 7–8\sPM · {made['sessionsCreated']} weeks$", body["lessons"][0]["whenText"]), body["lessons"][0]["whenText"]
    assert body["lessons"][0]["statusLabel"] == "Not confirmed"
    assert body["campsTitle"] == "Camps and tournaments"
    assert mine


async def test_empty_clash_asks_once_with_three_choices(api: httpx.AsyncClient) -> None:
    teacher, team, _d, _l, _m = await _junior_series(api, ["cash"])
    start = world.in_days(2)
    day = DAY_NAMES[world.api_weekday(start)]
    open_series = await world.lesson(
        teacher,
        kind="private",
        title="Open times",
        capacity=1,
        startDate=start,
        startTime="17:00",
        durationMinutes=60,
        repeatWeekdays=[world.api_weekday(start)],
    )
    clash = await api.post(
        "/v1/coach/offerings",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={
            "kind": "group",
            "title": "Clinic",
            "capacity": 6,
            "priceCents": 0,
            "methods": [],
            "startDate": start,
            "startTime": "17:00",
            "durationMinutes": 60,
            "holidays": "keep",
            "repeatWeekdays": [world.api_weekday(start)],
        },
    )
    assert clash.status_code == 409, clash.text[:300]
    err = clash.json()["error"]
    assert re.match(
        rf"^You already have {open_series['sessionsCreated']} open times at 5:00 – 6:00\sPM on {day} "
        r"\(from [A-Z][a-z]{2} \d{1,2}\)\.$",
        err["message"],
    ), err["message"]
    assert err["details"]["reason"] == "overlap_empty"
    assert err["details"]["choices"] == {"remove": "Remove them and publish", "keep": "Keep both and publish", "cancel": "Cancel"}


async def test_card_after_session_confirms_on_save(api: httpx.AsyncClient) -> None:
    _teacher, _team, dave, _leo, made = await _junior_series(api, ["card"], "after_session")
    accepted = await _accept(api, await on_the_phone(dave), made["booking"]["id"], {"allInSeries": True, "method": "card"})
    assert accepted["checkoutUrl"]
    await _people.pay_checkout(api, accepted["checkoutUrl"])
    left = await _db.db.query("SELECT status, count(*)::int AS n FROM bookings WHERE offering_id = $1 GROUP BY status", [made["offering"]["id"]])
    assert [(r["status"], r["n"]) for r in left] == [("confirmed", made["sessionsCreated"])]


async def test_end_date_change_cancels_only_later(api: httpx.AsyncClient) -> None:
    _teacher, team, dave, _leo, made = await _junior_series(api, ["cash"])
    mine = await on_the_phone(dave)
    await _accept(api, mine, made["booking"]["id"], {"allInSeries": True, "method": "cash"})
    [last] = await _db.db.query(
        "SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $1 ORDER BY s.starts_at DESC LIMIT 1",
        [made["offering"]["id"]],
    )
    marked = await api.post(f"/v1/coach/bookings/{last['id']}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:300]
    end = world.in_days(2 + 7 * 3)
    changed = await api.patch(f"/v1/coach/offerings/{made['offering']['id']}", headers={**team, "Idempotency-Key": uuid4().hex}, json={"endDate": end})
    assert changed.status_code == 200, changed.text[:300]
    rows = await _db.db.query(
        "SELECT s.status AS s, b.status AS b FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE s.offering_id = $1 ORDER BY s.starts_at",
        [made["offering"]["id"]],
    )
    assert all((r["s"], r["b"]) == ("scheduled", "confirmed") for r in rows[:4])
    assert all(r["s"] == "cancelled" for r in rows[4:])
    [told] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'session.cancelled'", [dave["userId"]])
    singular = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][world.api_weekday(world.in_days(2))]
    assert re.match(
        rf"^Leo’s {singular} private lessons now end on [A-Z][a-z]{{2}}, [A-Z][a-z]{{2}} \d{{1,2}}\. "
        rf"The {len(rows) - 4} lessons after that are cancelled\.$",
        told["title"],
    ), told["title"]
    assert re.match(r"^Alex sends \$90 back in cash\.$", told["body"]), told["body"]


async def test_day_change_leaving_no_dates_refused(api: httpx.AsyncClient) -> None:
    _teacher, team, _d, _l, made = await _junior_series(api, ["cash"], end=world.in_days(3))
    move = await api.post(
        f"/v1/coach/offerings/{made['offering']['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [world.api_weekday(world.in_days(5))]},
    )
    assert move.status_code in (400, 409), move.text[:300]
    assert move.json()["error"]["details"]["reason"] == "no_upcoming_dates"
    assert await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'cancelled'", [made["offering"]["id"]]) == []


async def test_cancelled_date_never_comes_back(api: httpx.AsyncClient) -> None:
    teacher, team, _d, _l, _m = await _junior_series(api, ["cash"])
    start = world.in_days(2)
    group = await world.lesson(
        teacher,
        kind="group",
        title="Group",
        capacity=6,
        startDate=start,
        startTime="17:00",
        durationMinutes=60,
        repeatWeekdays=[world.api_weekday(start)],
    )
    sids = [r["id"] for r in await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [group["offering"]["id"]])]
    cancelled = await api.post(f"/v1/coach/sessions/{sids[2]}/cancel", headers={**team, "Idempotency-Key": uuid4().hex}, json={"reason": "Holiday"})
    assert cancelled.status_code == 200, cancelled.text[:300]
    moved = await api.post(
        f"/v1/coach/offerings/{group['offering']['id']}/move",
        headers={**team, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [world.api_weekday(start), world.api_weekday(world.in_days(4))]},
    )
    assert moved.status_code == 200, moved.text[:300]
    [holiday] = await _db.db.query("SELECT starts_at AS s FROM sessions WHERE id = $1", [sids[2]])
    assert (
        await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2", [group["offering"]["id"], holiday["s"]])
        == []
    )
    _t2, team2, _d2, _l2, made2 = await _junior_series(api, ["cash"])
    ids = await _db.db.query("SELECT id, starts_at AS s FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made2["offering"]["id"]])
    cancelled2 = await api.post(f"/v1/coach/sessions/{ids[2]['id']}/cancel", headers={**team2, "Idempotency-Key": uuid4().hex}, json={"reason": "Holiday"})
    assert cancelled2.status_code == 200, cancelled2.text[:300]
    moved2 = await api.post(
        f"/v1/coach/offerings/{made2['offering']['id']}/move",
        headers={**team2, "Idempotency-Key": uuid4().hex},
        json={"repeatWeekdays": [world.api_weekday(world.in_days(2)), world.api_weekday(world.in_days(4))]},
    )
    assert moved2.status_code == 200, moved2.text[:300]
    assert (
        await _db.db.query("SELECT 1 FROM sessions WHERE offering_id = $1 AND status = 'scheduled' AND starts_at = $2", [made2["offering"]["id"], ids[2]["s"]])
        == []
    )


async def test_paid_lesson_moves_with_series(api: httpx.AsyncClient) -> None:
    _teacher, team, dave, _leo, made = await _junior_series(api, ["card"], "at_booking")
    mine = await on_the_phone(dave)
    accepted = await _accept(api, mine, made["booking"]["id"], {"allInSeries": False, "method": "card"})
    await _people.pay_checkout(api, accepted["checkoutUrl"])
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() + interval '20 hours', ends_at = now() + interval '21 hours' "
        "WHERE id = (SELECT session_id FROM bookings WHERE id = $1)",
        [made["booking"]["id"]],
    )
    await run_effects(_db.db, await charge_day_before(_db.db))
    preview = await api.post(
        f"/v1/coach/offerings/{made['offering']['id']}/move-preview", headers={**team, "Idempotency-Key": uuid4().hex}, json={"startTime": "18:30"}
    )
    assert preview.status_code == 200, preview.text[:300]
    assert preview.json()["paidByCard"] == ["Dave Kim (Leo)"], preview.json()
    assert re.search(
        r" → .+\. .* will be told\. They can cancel free until it starts\. .* paid by card\. They get a full refund only if they cancel\.$",
        preview.json()["text"],
    ), preview.json()["text"]
    moved = await api.post(f"/v1/coach/offerings/{made['offering']['id']}/move", headers={**team, "Idempotency-Key": uuid4().hex}, json={"startTime": "18:30"})
    assert moved.status_code == 200, moved.text[:300]
    refunded = await _db.db.query(
        "SELECT refund_requested_cents AS r FROM payments WHERE booking_id = $1 AND paid_at IS NOT NULL AND purpose = 'booking'", [made["booking"]["id"]]
    )
    assert [r["r"] for r in refunded] == [0]
