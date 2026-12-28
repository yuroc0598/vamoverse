from datetime import date
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import db
from app.domains.connections.service.connections import connect_client
from tests import world
from tests.api.people import on_the_phone


def _day(days: int) -> str:
    on = date.fromisoformat(world.in_days(days))
    return f"{world.day_name_in(days)}, {on:%b} {on.day}"


TODAY = _day(0)


async def _coach() -> Any:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', cancel_window_hours = 24, safety_status = 'verified' WHERE id = $1", [teacher["providerId"]]
    )
    return teacher


async def _class_in(teacher: Any, hours: int, **changes: Any) -> str:
    made = await world.lesson(teacher, priceCents=4500, methods=["venmo", "cash"], capacity=4, **changes)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    await _starts_in(row["id"], hours)
    return row["id"]


async def _starts_in(session_id: str, hours: int) -> None:
    await db.db.query(
        "UPDATE sessions SET starts_at = now() + $2 * interval '1 hour', ends_at = now() + ($2 + 1) * interval '1 hour' WHERE id = $1", [session_id, hours]
    )


async def _day_before(session_id: str) -> str:
    [row] = await db.db.query("SELECT starts_at - interval '24 hours' AS at FROM sessions WHERE id = $1", [session_id])
    on = row["at"].astimezone(ZoneInfo("America/Los_Angeles"))
    return f"{on:%a, %b} {on.day}"


async def _seen(api: httpx.AsyncClient, person: Any) -> tuple[str, str]:
    phone = await on_the_phone(person)
    [bill] = (await api.get("/v1/payments/to-pay", headers=phone)).json()["items"]
    [task] = [card for card in (await api.get("/v1/todo/thread", headers=phone)).json()["open"] if card["kind"] == "pay"]
    assert task["dueAt"] == bill["dueAt"]
    return bill["dueText"], bill["dueAt"]


async def test_let_in_shortly_before_the_class_pays_by_today_everywhere(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    session_id = await _class_in(teacher, 3, levelTiers=["advanced"])
    phone, coach = await on_the_phone(maya), await on_the_phone(teacher)
    asked = await api.post("/v1/bookings", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"sessionId": session_id, "method": "venmo"})
    booking_id = asked.json()["booking"]["id"]
    page = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    assert f"If Alex says yes, pay $45 by {TODAY}." in page["headline"]["body"]
    done = await api.post(f"/v1/coach/bookings/{booking_id}/approve", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]
    [message] = await db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'booking.approved'", [maya["userId"]])
    assert f"Pay $45 by {TODAY}." in message["body"]
    assert (await _seen(api, maya))[0] == f"Pay by {TODAY}"


async def test_a_held_spot_that_is_taken_after_the_deadline_is_due_that_day(api: httpx.AsyncClient) -> None:
    teacher, maya, dave = await _coach(), await world.player("Maya Chen"), await world.player("Dave Kim")
    session_id = await _class_in(teacher, 72)
    await db.db.query("UPDATE sessions SET capacity = 1 WHERE id = $1", [session_id])
    taken = (await world.booked(maya, session_id, method="cash"))["booking"]["id"]
    place = (await world.booked(dave, session_id, method="venmo"))["booking"]["id"]
    await db.db.query("UPDATE bookings SET created_at = now() - interval '9 days', waitlisted_at = now() - interval '9 days' WHERE id = $1", [place])
    await _starts_in(session_id, 3)
    gone = await api.post(f"/v1/bookings/{taken}/cancel", headers={**await on_the_phone(maya), "Idempotency-Key": uuid4().hex}, json={})
    assert gone.is_success, gone.text[:300]
    phone = await on_the_phone(dave)
    offer = (await api.get(f"/v1/bookings/{place}/wait-place", headers=phone)).json()
    wish = {"version": offer["version"], "method": "venmo"}
    done = await api.post(f"/v1/bookings/{place}/take-offer", headers={**phone, "Idempotency-Key": uuid4().hex}, json=wish)
    assert done.json()["next"] == "confirmed", done.text[:300]
    assert (await _seen(api, dave))[0] == f"Pay by {TODAY}"


async def test_the_day_after_it_was_due_and_a_class_booked_in_time_keeps_its_day(api: httpx.AsyncClient) -> None:
    teacher, late, early = await _coach(), await world.player("Late Lee"), await world.player("Early Eve")
    session_id = await _class_in(teacher, 3)
    await world.booked(late, session_id, method="venmo")
    await db.db.query("UPDATE bookings SET owed_since = owed_since - interval '1 day', created_at = created_at - interval '1 day'")
    await _starts_in(session_id, -20)
    assert (await _seen(api, late))[0] == f"Was due {_day(-1)}"
    later = await _class_in(teacher, 72)
    await world.booked(early, later, method="venmo")
    assert (await _seen(api, early))[0] == f"Pay by {await _day_before(later)}"


async def test_a_card_that_failed_says_the_same_on_the_booking_as_on_the_payment_page(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    await world.booked(maya, await _class_in(teacher, 3), method="venmo")
    [booking] = await db.db.query(
        "UPDATE bookings SET pay_method = 'card', card_timing = 'at_booking', payment_status = 'failed', charge_failed_at = now() RETURNING id"
    )
    page = (await api.get(f"/v1/bookings/{booking['id']}", headers=await on_the_phone(maya))).json()
    assert (await _seen(api, maya))[0] == f"Was due {TODAY}"
    assert f"Was due {TODAY}." in page["headline"]["body"]


async def test_the_page_of_a_bill_for_two_children_names_the_same_day(api: httpx.AsyncClient) -> None:
    teacher, dave = await _coach(), await world.player("Dave Kim")
    children = [(await world.junior(dave, name, 2014))["id"] for name in ("Leo Kim", "Mia Kim")]
    session_id = await _class_in(teacher, 3, audience="all")
    await world.booked(dave, session_id, playerIds=children, method="venmo")
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM bookings WHERE order_id IS NOT NULL")
    page = await api.get(f"/v1/orders/{order['id']}/payment", headers=await on_the_phone(dave))
    assert (page.json()["dateText"], (await _seen(api, dave))[0]) == (TODAY, f"Pay by {TODAY}")


@pytest.mark.parametrize("method", ["venmo", "cash"])
async def test_a_camp_joined_shortly_before_it_starts_is_due_today_or_brought_on_the_first_day(api: httpx.AsyncClient, method: str) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    camp = await world.camp(teacher, methods=[method], options=[{"label": "Whole camp", "priceCents": 30000}])
    await world.registered(maya, camp, method=method)
    [signed_up] = await db.db.query("SELECT id FROM event_registrations")
    page = (await api.get(f"/v1/registrations/{signed_up['id']}", headers=await on_the_phone(maya))).json()
    text, due_at = await _seen(api, maya)
    if method == "cash":
        [day] = await db.db.query("SELECT min(starts_at) AS first FROM event_days")
        assert text.startswith("Bring $300 cash on ")
        assert due_at == f"{day['first']:%Y-%m-%dT%H:%M:%S}.000Z"
    else:
        assert text == page["headline"]["body"] == f"Pay by {TODAY}"


async def test_a_camp_counts_from_the_day_the_family_said_yes_and_another_group_changes_nothing(api: httpx.AsyncClient) -> None:
    teacher, maya = await _coach(), await world.player("Maya Chen")
    phone, coach = await on_the_phone(maya), await on_the_phone(teacher)
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [maya["userId"]])
    await connect_client(db.db, teacher["providerId"], mine["id"], "booking")
    camp = await world.camp(teacher, methods=["venmo"], options=[{"label": label, "priceCents": 30000} for label in ("Red group", "Blue group")])
    event_id, [red, blue] = camp["event"]["id"], [option["id"] for option in camp["options"]]

    async def post(path: str, who: dict[str, str], wish: dict[str, Any]) -> None:
        done = await api.post(f"/v1{path}", headers={**who, "Idempotency-Key": uuid4().hex}, json=wish)
        assert done.is_success, done.text[:300]

    await post(f"/host/events/{event_id}/options/{red}/invites", coach, {"playerId": mine["id"]})
    await db.db.query("UPDATE event_registrations SET created_at = now() - interval '20 days'")
    await post(f"/events/{event_id}/registrations", phone, {"optionId": red, "playerId": mine["id"], "photoConsent": True, "method": "venmo"})
    assert (await _seen(api, maya))[0] == f"Pay by {TODAY}"

    [signed_up] = await db.db.query("UPDATE event_registrations SET owed_since = now() - interval '20 days' RETURNING id")
    was_due = f"Was due {_day(-5)}"
    assert (await _seen(api, maya))[0] == was_due
    await post(f"/host/registrations/{signed_up['id']}/move", coach, {"toOptionId": blue})
    assert (await _seen(api, maya))[0] == was_due
