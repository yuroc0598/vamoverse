from typing import Any
from uuid import uuid4

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone


async def _full_class() -> dict[str, Any]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    [coach] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    week = {"startDate": world.in_days(3), "repeatWeekdays": [world.weekday_in(3)], "endDate": world.in_days(17)}
    made = await world.lesson(teacher, title="Clinic", capacity=1, audience="all", priceCents=0, **week)
    [first, later, _] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at", [made["offering"]["id"]])
    maya = await world.player("Maya Chen")
    taken = {session["id"]: (await world.booked(maya, session["id"]))["booking"]["id"] for session in (first, later)}
    return {"slug": coach["slug"], "offering": made["offering"]["id"], "first": first["id"], "later": later["id"], "maya": maya, "taken": taken}


async def _opens(api: httpx.AsyncClient, at: dict[str, Any], session_id: str) -> dict[str, Any]:
    path, phone = f"/v1/bookings/{at['taken'][session_id]}", await on_the_phone(at["maya"])
    gone = await api.post(f"{path}/cancel", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    [spot] = await db.db.query(
        "SELECT id, player_id, player_name, to_char(offer_expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS until"
        " FROM bookings WHERE session_id = $1 AND status = 'offered'",
        [session_id],
    )
    return {"playerId": spot["player_id"], "name": spot["player_name"], "bookingId": spot["id"], "registrationId": None, "heldUntil": spot["until"]}


async def _seen(api: httpx.AsyncClient, at: dict[str, Any], person: Any) -> dict[str, Any]:
    phone = await on_the_phone(person)
    [card] = [c for c in (await api.get("/v1/search", headers=phone)).json()["sessions"] if c["title"] == "Clinic"]
    [group] = (await api.get(f"/v1/coaches/{at['slug']}", headers=phone)).json()["groups"]
    listed = (await api.get(f"/v1/coaches/{at['slug']}/schedule", headers=phone)).json()["sessions"]
    series = (await api.get(f"/v1/offerings/{at['offering']}", headers=phone)).json()["sessions"]
    states = {s["id"]: s["mine"] for s in listed}
    assert states == {s["id"]: s["mine"] for s in series}
    assert (card["waitlistPosition"], card["offeredPlayers"]) == (group["waitlistPosition"], group["offeredPlayers"])
    return {
        "offered": card["offeredPlayers"],
        "place": card["waitlistPosition"],
        "mine": [states[at["first"]], states[at["later"]]],
        "child": {s["id"]: (s["mineChild"] or {}).get("firstName") for s in listed}[at["first"]],
    }


async def test_play_and_the_coach_page_show_the_spot_that_is_held_for_somebody(api: httpx.AsyncClient) -> None:
    at, dave, kate = await _full_class(), await world.player("Dave Kim"), await world.player("Kate Lin")
    await world.booked(dave, at["first"])
    assert await _seen(api, at, dave) == {"offered": [], "place": 1, "mine": ["waitlisted", None], "child": None}
    spot = await _opens(api, at, at["first"])
    assert await _seen(api, at, dave) == {"offered": [spot], "place": None, "mine": ["offered", None], "child": None}
    assert await _seen(api, at, kate) == {"offered": [], "place": None, "mine": [None, None], "child": None}


async def test_a_spot_on_a_later_date_and_for_a_child_shows_too(api: httpx.AsyncClient) -> None:
    at, dave = await _full_class(), await world.player("Dave Kim")
    noah, leo = [await world.junior(dave, name, world.current_year() - 10) for name in ("Noah Kim", "Leo Kim")]
    await world.booked(dave, at["later"])
    later = await _opens(api, at, at["later"])
    assert (await _seen(api, at, dave))["offered"] == [later]
    for child in (noah, leo):
        await world.booked(dave, at["first"], playerIds=[child["id"]])
    first = await _opens(api, at, at["first"])
    assert first["playerId"] == noah["id"]
    assert await _seen(api, at, dave) == {"offered": [first, later], "place": None, "mine": ["offered", "offered"], "child": "Noah"}


async def test_an_offer_that_is_over_no_longer_shows(api: httpx.AsyncClient) -> None:
    at, dave = await _full_class(), await world.player("Dave Kim")
    await world.booked(dave, at["first"])
    await _opens(api, at, at["first"])
    await db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 second' WHERE status = 'offered'")
    assert await _seen(api, at, dave) == {"offered": [], "place": None, "mine": [None, None], "child": None}


@pytest.mark.parametrize("methods,state", [(["venmo"], "invited"), (["card"], "offered"), (["card", "venmo"], "invited")])
async def test_a_camp_that_is_held_for_somebody_shows_too(api: httpx.AsyncClient, methods: list[str], state: str) -> None:
    teacher, maya, dave = await world.coach("Alex Rivera"), await world.player("Maya Chen"), await world.player("Dave Kim")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    [coach] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    camp = await world.camp(teacher, capacity=1, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 30000}])
    first = await world.registered(maya, camp, method="venmo")
    await world.registered(dave, camp, method="venmo")
    await db.db.query("UPDATE events SET pay_methods = $1", [methods])

    async def seen(person: Any) -> tuple[Any, Any]:
        phone = await on_the_phone(person)
        [card] = (await api.get("/v1/search", headers=phone, params={"what": "camp"})).json()["sessions"]
        [listed] = (await api.get(f"/v1/coaches/{coach['slug']}", headers=phone)).json()["camps"]
        assert (card["spotsText"], card["offeredPlayers"]) == (listed["spotsText"], listed["offeredPlayers"])
        return card["spotsText"], card["offeredPlayers"]

    assert await seen(dave) == ("Full · waitlist", [])
    phone = await on_the_phone(maya)
    gone = await api.post(f"/v1/registrations/{first['registrations'][0]['id']}/cancel", headers={**phone, "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    [spot] = await db.db.query("SELECT id, player_id FROM event_registrations WHERE status = $1 AND waitlisted_at IS NOT NULL", [state])
    text, [held] = await seen(dave)
    assert (text, held["playerId"], held["bookingId"], held["registrationId"]) == ("Full · waitlist", spot["player_id"], None, spot["id"])
    assert (await seen(maya))[1] == []
    await db.db.query("UPDATE event_registrations SET offer_expires_at = now() - interval '1 second' WHERE id = $1", [spot["id"]])
    assert (await seen(dave))[1] == []
