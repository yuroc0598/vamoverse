from __future__ import annotations

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import business_at

DAY = world.in_days(3)


async def _clock_world(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str]:
    business_at(world.now_utc().strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    teacher = await world.coach("Coach Alex")
    coach = await on_the_phone(teacher)
    await _db.db.query("UPDATE providers SET safety_status = 'verified', cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]])
    handle = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert handle.status_code == 200, handle.text[:200]
    aid = await people.series(teacher, kind="private", title="Private A", capacity=1, audience="all", methods=["cash"], priceCents=9000, startTime="18:00")
    bid = await people.series(teacher, kind="private", title="Private B", capacity=1, audience="all", methods=["cash"], priceCents=9000, startTime="19:30")
    await _db.db.query("UPDATE sessions SET offering_id = (SELECT offering_id FROM sessions WHERE id = $1) WHERE id = $2", [aid, bid])
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [aid, world.la_stamp(DAY, "09:00"), world.la_stamp(DAY, "10:00")])
    day4 = world.in_days(4)
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1", [bid, world.la_stamp(day4, "11:00"), world.la_stamp(day4, "12:00")])
    maya = await world.player("Maya Chen")
    made = await people.book(api, maya, aid, method="cash")
    return teacher, maya, aid, bid, made["booking"]["id"]


async def test_dec1_upcoming_cancel_terms_not_late_move_listed(api: httpx.AsyncClient) -> None:
    _, maya, _aid, bid, booking_id = await _clock_world(api)
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["cancelTerms"] is not None
    assert detail.json()["cancelTerms"]["late"] is False
    targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=await on_the_phone(maya))
    assert targets.status_code == 200, targets.text[:200]
    assert targets.json()["allowed"] is True
    assert bid in [t["sessionId"] for t in targets.json()["times"]]


async def test_dec3_noon_late_move_forbidden(api: httpx.AsyncClient) -> None:
    _, maya, _aid, _bid, booking_id = await _clock_world(api)
    business_at(world.utc_stamp(world.in_days(2), "12:00") + ".000Z")
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))
    assert detail.json()["cancelTerms"] is not None
    assert detail.json()["cancelTerms"]["late"] is True
    targets = await api.get(f"/v1/bookings/{booking_id}/move-targets", headers=await on_the_phone(maya))
    assert targets.json()["allowed"] is False
    assert targets.json()["times"] == []


async def test_dec4_noon_ended_keeps_late_terms(api: httpx.AsyncClient) -> None:
    _, maya, _aid, _bid, booking_id = await _clock_world(api)
    business_at(world.utc_stamp(DAY, "12:00") + ".000Z")
    detail = await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))
    assert detail.json()["cancelTerms"] == {
        "late": True,
        "started": True,
        "rule": "It’s less than 24 hours away, so it can’t be cancelled for free.",
        "newStatus": "late_cancelled",
        "refundCents": 0,
        "returnCredit": False,
        "feeCents": 4500,
        "outsideBackCents": 0,
        "claimBackCents": 0,
        "summary": "You still owe $45.",
    }
