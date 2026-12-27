import asyncio
import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.test_camp_whole_fee import _bill_of, _camp, _cancel, _coach, _day_ids, _family, _order_signup


def _new(person: dict[str, str], key: str | None = None) -> dict[str, str]:
    return {**person, "Idempotency-Key": key or uuid4().hex}


async def _one(sql: str, args: list | None = None) -> dict:
    [row] = await db.db.query(sql, args or [])
    return dict(row)


async def _reported() -> tuple[int, int]:
    row = await _one("SELECT count(*)::int AS n, count(sent_at)::int AS s FROM bookings WHERE status NOT IN ('cancelled','late_cancelled')")
    return row["n"], row["s"]


async def _captured() -> tuple[int, int]:
    row = await _one("SELECT count(*)::int AS n, COALESCE(sum(amount_cents),0)::int AS a FROM payments WHERE status = 'succeeded'")
    return row["n"], row["a"]


async def _receipts(regs: list[str]) -> tuple[int, int]:
    row = await _one("SELECT count(*)::int AS n, COALESCE(sum(amount_cents),0)::int AS a FROM outside_receipts WHERE registration_id = ANY($1)", [regs])
    return row["n"], row["a"]


async def _a_class(alex: dict, day: int) -> str:
    made = await world.lesson(
        alex, title=f"Sent {day}", kind="group", audience="all", capacity=12, priceCents=3000, methods=["venmo"], startDate=world.in_days(day)
    )
    return (await _one("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]]))["id"]


async def test_a_reported_class_is_booked_and_reported_once_whatever_happens_to_the_tap(api: httpx.AsyncClient) -> None:
    alex, dave = await world.coach("Alex Probe"), await world.player("Dave Probe")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-probe' WHERE id = $1", [alex["providerId"]])
    phone, laptop = await on_the_phone(dave), await on_the_phone(dave)
    for done, how in enumerate(("same key", "other key", "at once", "two devices", "lost answer"), 1):
        day = done + 2
        kid, session = await world.junior(dave, f"Kid{day} Probe", 2016), await _a_class(alex, day)
        body = {"sessionId": session, "playerIds": [kid["id"]], "method": "venmo", "sent": True, "seen_total_cents": 3000}
        key = uuid4().hex

        async def tap(person: dict[str, str], name: str | None = None, body: dict = body) -> httpx.Response:
            return await api.post("/v1/bookings", headers=_new(person, name), json=body)

        if how == "at once":
            both = await asyncio.gather(tap(phone), tap(phone))
        elif how == "two devices":
            both = [await tap(phone), await tap(laptop)]
        else:
            both = [await tap(phone, key), await tap(phone, None if how == "other key" else key)]
        codes = sorted(answer.status_code for answer in both)
        assert codes == ([201, 201] if how in ("same key", "lost answer") else [201, 409]), (how, [a.text[:200] for a in both])
        assert await _reported() == (done, done), how


async def _a_private_invite(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher, maya = await world.coach("Alex Probe"), await world.player("Maya Probe")
    await db.db.query("UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    me = await _one("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    feeder = await world.lesson(teacher, kind="group", capacity=6, audience="all", startDate=world.in_days(9))
    first = await _one("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [feeder["offering"]["id"]])
    met = await api.post("/v1/bookings", headers=_new(await on_the_phone(maya)), json={"sessionId": first["id"]})
    assert met.status_code == 201, met.text[:300]
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(await on_the_phone(teacher)),
        json={
            "kind": "private",
            "title": "Private",
            "capacity": 1,
            "priceCents": 9000,
            "methods": ["venmo"],
            "startDate": world.in_days(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "forPlayerId": me["id"],
        },
    )
    assert made.status_code == 201, made.text[:300]
    return maya, made.json()["booking"]["id"]


async def test_an_invite_accepted_on_two_devices_is_reported_once(api: httpx.AsyncClient) -> None:
    maya, invite = await _a_private_invite(api)
    phone, laptop = await on_the_phone(maya), await on_the_phone(maya)

    async def accept(person: dict[str, str]) -> httpx.Response:
        return await api.post(f"/v1/bookings/{invite}/accept-invite", headers=_new(person), json={"method": "venmo", "sent": True})

    both = await asyncio.gather(accept(phone), accept(laptop))
    assert 200 in [answer.status_code for answer in both], [answer.text[:200] for answer in both]
    after = await _one("SELECT status, sent_cents FROM bookings WHERE id = $1", [invite])
    assert (after["status"], after["sent_cents"]) == ("confirmed", 9000)
    sent = await _one("SELECT count(*)::int AS n FROM bookings WHERE sent_at IS NOT NULL")
    lines = await _one("SELECT count(*)::int AS n FROM messages WHERE update_kind = 'payment_sent' AND subject_id = $1 AND audience = 'coach'", [invite])
    assert (sent["n"], lines["n"]) == (1, 1)


async def _a_late_camp_bill(api: httpx.AsyncClient, method: str) -> tuple[dict, dict, str, str]:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    first, second = await _order_signup(api, parent, event_id, option_id, noah, leo, method=method)
    assert (await _cancel(api, parent, event_id, [noah, leo])).is_success
    assert await _bill_of(first) == ("late_cancelled", 7500, "due")
    return coach, parent, first, second


async def test_a_late_fee_by_card_is_charged_once_when_stripe_answers_twice(api: httpx.AsyncClient) -> None:
    _, parent, noah, leo = await _a_late_camp_bill(api, "card")
    key = uuid4().hex
    pages = [await api.post(f"/v1/registrations/{noah}/checkout", headers=_new(parent, name)) for name in (key, key, uuid4().hex)]
    assert [page.status_code for page in pages] == [200, 200, 200], [page.text[:200] for page in pages]
    payments = {re.search(r"id=(pay_[0-9a-f]+)", page.json()["checkoutUrl"]).group(1) for page in pages}
    for payment in [*payments, *payments]:
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert await _captured() == (2, 15000)
    assert [await _bill_of(noah), await _bill_of(leo)] == [("late_cancelled", 7500, "paid")] * 2
    again = await api.post(f"/v1/registrations/{leo}/checkout", headers=_new(parent))
    assert again.status_code == 409, again.text[:200]


async def test_a_reported_late_fee_is_confirmed_once(api: httpx.AsyncClient) -> None:
    coach, parent, noah, leo = await _a_late_camp_bill(api, "venmo")
    told = await api.post(f"/v1/registrations/{noah}/mark-sent", headers=_new(parent), json={"method": "venmo"})
    assert told.status_code == 200, told.text[:200]
    for _ in range(2):
        await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=_new(coach), json={})
    assert [await _bill_of(noah), await _bill_of(leo)] == [("late_cancelled", 7500, "paid_external"), ("late_cancelled", 7500, "due")]
    assert await _receipts([noah, leo]) == (1, 7500)


async def _a_reported_camp(api: httpx.AsyncClient) -> tuple[dict, dict, str, str, str, str]:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 5, 8, methods=["card", "venmo"])
    first, second = await _order_signup(api, parent, event_id, option_id, noah, leo, method="venmo")
    order = (await _one("SELECT order_id FROM event_registrations WHERE id = $1", [first]))["order_id"]
    return coach, parent, first, second, order, event_id


async def test_two_children_reported_four_times_are_one_payment(api: httpx.AsyncClient) -> None:
    coach, parent, noah, leo, order, _ = await _a_reported_camp(api)
    key = uuid4().hex

    async def report(name: str | None = None) -> httpx.Response:
        return await api.post(f"/v1/orders/{order}/mark-sent", headers=_new(parent, name), json={"method": "venmo"})

    told = [await report(key), await report(key), *await asyncio.gather(report(), report())]
    assert [answer.status_code for answer in told] == [200] * 4, [answer.text[:200] for answer in told]
    claims = await _one("SELECT count(*)::int AS n, sum(sent_cents)::int AS a FROM event_registrations WHERE order_id = $1 AND sent_at IS NOT NULL", [order])
    assert (claims["n"], claims["a"]) == (2, 30000)
    got = [await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=_new(coach), json={}) for _ in range(2)]
    assert [answer.status_code for answer in got] == [200, 409], [answer.text[:200] for answer in got]
    assert await _receipts([noah, leo]) == (1, 15000)
    got = [await api.post(f"/v1/host/registrations/{leo}/mark-paid", headers=_new(coach), json={}) for _ in range(2)]
    assert [answer.status_code for answer in got] == [200, 409], [answer.text[:200] for answer in got]
    assert await _receipts([noah, leo]) == (2, 30000)
    card = await api.post(f"/v1/registrations/{noah}/checkout", headers=_new(parent))
    assert card.status_code == 409, card.text[:200]


async def test_a_day_cancelled_between_the_report_and_the_yes_goes_back_once(api: httpx.AsyncClient) -> None:
    coach, parent, noah, leo, order, event_id = await _a_reported_camp(api)
    assert (await api.post(f"/v1/orders/{order}/mark-sent", headers=_new(parent), json={"method": "venmo"})).status_code == 200
    first_day = (await _day_ids(event_id))[0]
    off = await api.post(f"/v1/host/events/{event_id}/days/{first_day}/cancel", headers=_new(coach), json={"reason": "rain"})
    assert off.status_code == 200, off.text[:200]
    for child in (noah, leo):
        got = await api.post(f"/v1/host/registrations/{child}/mark-paid", headers=_new(coach), json={})
        assert got.status_code == 200, got.text[:200]
    due = await _one("SELECT count(*)::int AS n, COALESCE(sum(amount_cents),0)::int AS a FROM refunds_due WHERE registration_id = ANY($1)", [[noah, leo]])
    assert (due["n"], due["a"]) == (2, 15000)
