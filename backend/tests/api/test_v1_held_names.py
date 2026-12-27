from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_held', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [teacher["providerId"]],
    )
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, phone, row["slug"]


async def _class(teacher: dict) -> list[str]:
    lesson = await world.lesson(
        teacher,
        kind="group",
        title="Junior Development",
        capacity=8,
        priceCents=4500,
        methods=["card"],
        audience="all",
        repeatWeekdays=[world.weekday_in(2)],
        endDate=world.in_days(16),
    )
    sessions = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return [s["id"] for s in sessions]


async def test_coach_page_names_held_child(api: httpx.AsyncClient) -> None:
    teacher, _, slug = await _coach(api)
    sessions = await _class(teacher)
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2016)
    held = await api.post(
        "/v1/bookings",
        headers={**dave_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": sessions[0], "playerIds": [noah["id"]], "method": "card"},
    )
    assert held.status_code == 201, held.text[:200]
    assert held.json()["booking"]["status"] == "held"
    page = (await api.get(f"/v1/coaches/{slug}", headers=dave_phone)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Junior Development"]
    assert group["booked"] is True
    assert [e["name"] for e in group["enrolled"]] == ["Noah Kim"]


async def test_find_card_names_held_child(api: httpx.AsyncClient) -> None:
    teacher, _, _ = await _coach(api)
    sessions = await _class(teacher)
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2016)
    held = await api.post(
        "/v1/bookings",
        headers={**dave_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": sessions[0], "playerIds": [noah["id"]], "method": "card"},
    )
    assert held.json()["booking"]["status"] == "held"
    cards = (await api.get("/v1/search", headers=dave_phone, params={"q": "Junior"})).json()["sessions"]
    [card] = [c for c in cards if c.get("title") == "Junior Development"]
    assert card["booked"] is True
    assert [e["name"] for e in card["enrolled"]] == ["Noah Kim"]


async def test_expired_hold_names_nobody(api: httpx.AsyncClient) -> None:
    teacher, _, slug = await _coach(api)
    sessions = await _class(teacher)
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2016)
    held = await api.post(
        "/v1/bookings",
        headers={**dave_phone, "Idempotency-Key": uuid4().hex},
        json={"sessionId": sessions[0], "playerIds": [noah["id"]], "method": "card"},
    )
    booking_id = held.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [booking_id])
    page = (await api.get(f"/v1/coaches/{slug}", headers=dave_phone)).json()
    [group] = [g for g in page["groups"] if g["title"] == "Junior Development"]
    assert group["booked"] is False
    assert group["enrolled"] == []


async def test_coach_page_camp_names_signed_up_children(api: httpx.AsyncClient) -> None:
    teacher, _, slug = await _coach(api)
    camp = await world.camp(teacher, title="Summer Camp", methods=["card"], options=[{"label": "Whole camp", "priceCents": 5000}], capacity=20, audience="all")
    event_id = camp["event"]["id"]
    option_id = camp["options"][0]["id"]
    dave = await world.player("Dave Kim")
    dave_phone = await on_the_phone(dave)
    kids = []
    for name, year in (("Noah Kim", 2016), ("Leo Kim", 2018)):
        kid = await world.junior(dave, name, year)
        kids.append(kid["displayName"])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**dave_phone, "Idempotency-Key": uuid4().hex},
            json={"optionId": option_id, "playerId": kid["id"], "method": "card", "photoConsent": True},
        )
        assert signed.status_code == 201, signed.text[:300]
    page = (await api.get(f"/v1/coaches/{slug}", headers=dave_phone)).json()
    [card] = [c for c in page["camps"] if c["title"] == "Summer Camp"]
    assert card["booked"] is True
    assert sorted(e["name"] for e in card["enrolled"]) == ["Leo Kim", "Noah Kim"]


async def test_coach_page_camp_hides_others_signups(api: httpx.AsyncClient) -> None:
    teacher, _, slug = await _coach(api)
    camp = await world.camp(teacher, title="Summer Camp", methods=["card"], options=[{"label": "Whole camp", "priceCents": 5000}], capacity=20, audience="all")
    event_id = camp["event"]["id"]
    option_id = camp["options"][0]["id"]
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2016)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"optionId": option_id, "playerId": noah["id"], "method": "card", "photoConsent": True},
    )
    assert signed.status_code == 201, signed.text[:300]
    stranger = await on_the_phone(await world.player("Sam Lee"))
    page = (await api.get(f"/v1/coaches/{slug}", headers=stranger)).json()
    [card] = [c for c in page["camps"] if c["title"] == "Summer Camp"]
    assert card["booked"] is False
    assert card["enrolled"] == []
