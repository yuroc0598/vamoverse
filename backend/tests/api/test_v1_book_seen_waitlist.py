from __future__ import annotations

from typing import Any
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal


async def _session(**changes: Any) -> dict:
    teacher = await world.coach("Sent Stan")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', zelle_contact = 'z@x.co', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]]
    )
    group = await world.lesson(teacher, capacity=1, priceCents=4000, methods=["venmo", "zelle"], audience="all", **changes)
    [session] = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    return session


async def _full(session: dict) -> None:
    await world.booked(await world.player("Seat Sam"), session["id"], method="venmo")


async def _book(api: httpx.AsyncClient, payer: dict, session_id: str, **wish: object) -> httpx.Response:
    return await api.post("/v1/bookings", headers={**(await on_the_phone(payer)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, **wish})


async def test_waitlist_with_seen_total_books_without_claim(api: httpx.AsyncClient) -> None:
    session = await _session()
    await _full(session)
    payer = await world.player("Wait Wendy")
    made = await _book(api, payer, session["id"], method="venmo", seenTotalCents=4000)
    assert made.status_code == 201, made.text[:300]
    assert (made.json()["booking"]["status"], made.json()["reported"]) == ("waitlisted", None)
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [made.json()["booking"]["id"]])
    assert row["sent_at"] is None


async def test_waitlist_with_sent_true_claims_nothing(api: httpx.AsyncClient) -> None:
    session = await _session()
    await _full(session)
    payer = await world.player("Wait Wendy")
    made = await _book(api, payer, session["id"], method="venmo", sent=True, seenTotalCents=4000)
    assert made.status_code == 201, made.text[:300]
    assert (made.json()["booking"]["status"], made.json()["reported"]) == ("waitlisted", None)
    [row] = await db.db.query("SELECT sent_at FROM bookings WHERE id = $1", [made.json()["booking"]["id"]])
    assert row["sent_at"] is None


async def test_waitlist_zelle_books_without_claim(api: httpx.AsyncClient) -> None:
    session = await _session()
    await _full(session)
    payer = await world.player("Wait Wendy")
    made = await _book(api, payer, session["id"], method="zelle", seenTotalCents=4000)
    assert made.status_code == 201, made.text[:300]
    assert (made.json()["booking"]["status"], made.json()["reported"]) == ("waitlisted", None)


async def test_last_spot_still_reports_today(api: httpx.AsyncClient) -> None:
    session = await _session()
    first = await _book(api, await world.player("First Finn"), session["id"], method="venmo", sent=True, seenTotalCents=4000)
    assert first.status_code == 201, first.text[:300]
    assert (first.json()["booking"]["status"], first.json()["reported"]) == ("confirmed", {"totalCents": 4000, "method": "venmo"})
    second = await _book(api, await world.player("Wait Wendy"), session["id"], method="venmo", sent=True, seenTotalCents=4000)
    assert second.status_code == 201, second.text[:300]
    assert (second.json()["booking"]["status"], second.json()["reported"]) == ("waitlisted", None)


async def test_partial_week_still_compares_confirmed(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        capacity=1,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    await world.booked(await world.player("Seat Sam"), rows[0]["id"], method="venmo")
    payer = await world.player("Weekly Will")
    mine = await on_the_phone(payer)
    bad = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": rows[0]["id"],
            "playerIds": [payer["playerId"]],
            "method": "venmo",
            "sent": True,
            "seenTotalCents": 8000,
            "repeat": {"untilDate": world.in_days(9)},
        },
    )
    assert refusal(bad) == (409, "conflict", "amount_changed")
    assert bad.json()["error"]["details"]["amountCents"] == 4000
    good = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": rows[0]["id"],
            "playerIds": [payer["playerId"]],
            "method": "venmo",
            "sent": True,
            "seenTotalCents": 4000,
            "repeat": {"untilDate": world.in_days(9)},
        },
    )
    assert good.status_code == 201, good.text[:300]
    assert good.json()["reported"] == {"totalCents": 4000, "method": "venmo"}
    assert [b["status"] for b in good.json()["bookings"]] == ["confirmed"]
    assert [b["status"] for b in good.json()["waitlisted"]] == ["waitlisted"]


async def test_weekly_all_full_books_without_claim(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Weekly Wendy")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        capacity=1,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(2),
        repeat_weekdays=sorted({world.weekday_in(2), world.weekday_in(9)}),
        end_date=world.in_days(9),
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    assert len(rows) == 2
    for row in rows:
        await world.booked(await world.player("Seat Sam"), row["id"], method="venmo")
    payer = await world.player("Weekly Will")
    made = await api.post(
        "/v1/bookings",
        headers={**(await on_the_phone(payer)), "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": rows[0]["id"],
            "playerIds": [payer["playerId"]],
            "method": "venmo",
            "seenTotalCents": 8000,
            "repeat": {"untilDate": world.in_days(9)},
        },
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["reported"] is None
    assert [b["status"] for b in made.json()["waitlisted"]] == ["waitlisted", "waitlisted"]
