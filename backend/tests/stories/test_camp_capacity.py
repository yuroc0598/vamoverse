import asyncio
import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


SMALLER = "UPDATE event_options SET capacity = 1 WHERE id = $1"


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


async def _family(api: httpx.AsyncClient, parent_name: str, kid_name: str, birth_year: int) -> tuple[dict[str, str], str]:
    parent = await world.player(parent_name)
    kid = await world.junior(parent, kid_name, birth_year)
    return await on_the_phone(parent), kid["id"]


async def _camp(
    api: httpx.AsyncClient, coach: dict[str, str], event_capacity: int | None, option_capacity: int | None, methods: tuple[str, ...] = ("card", "cash")
) -> tuple[str, str]:
    option: dict[str, object] = {"label": "Whole camp", "priceCents": 2000}
    if option_capacity is not None:
        option["capacity"] = option_capacity
    body: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Winter Junior Camp",
        "audience": "juniors",
        "capacity": event_capacity if event_capacity is not None else 30,
        "schedule": {"startDate": _in(9), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": list(methods),
        "options": [option],
    }
    created = await api.post("/v1/host/events", headers=keyed(coach), json=body)
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _signup(api: httpx.AsyncClient, event_id: str, option_id: str, headers: dict[str, str], player_id: str, method: str = "card") -> httpx.Response:
    return await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": method},
    )


def _payment_of(made: httpx.Response) -> str:
    return re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)


async def _pay(api: httpx.AsyncClient, payment_id: str) -> httpx.Response:
    return await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment_id})


async def _reg(row_id: str) -> dict:
    [row] = await db.db.query("SELECT status, payment_status AS pay FROM event_registrations WHERE id = $1", [row_id])
    return row


async def _confirmed(event_id: str) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND status = 'confirmed'", [event_id])
    return row["n"]


async def test_last_spot_pay_is_refused_and_refunded(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    assert dave_made.json()["registration"]["status"] == "held"
    assert eve_made.json()["registration"]["status"] == "held"
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    dave_pay = _payment_of(dave_made)
    done = await _pay(api, dave_pay)
    assert done.is_success, done.text[:300]
    dave_reg = dave_made.json()["registration"]["id"]
    assert (await _reg(dave_reg))["status"] == "expired"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount, status FROM payments WHERE id = $1", [dave_pay])
    assert back["amount"] > 0 and back["req"] == 0
    assert back["status"] != "succeeded"
    joined = await api.post(f"/v1/registrations/{dave_reg}/join-waitlist", headers=keyed(dave))
    assert joined.is_success, joined.text[:300]
    assert joined.json()["status"] == "waitlisted"
    again = await api.post(f"/v1/registrations/{dave_reg}/join-waitlist", headers=keyed(dave))
    assert again.is_success, again.text[:300]
    [entries] = await db.db.query(
        "SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status = 'waitlisted'", [event_id, noah]
    )
    assert entries["n"] == 1
    reopened = await api.post(f"/v1/registrations/{eve_made.json()['registration']['id']}/checkout", headers=keyed(eve))
    assert reopened.is_success, reopened.text[:300]
    eve_done = await _pay(api, re.search(r"id=(pay_[0-9a-f]+)", reopened.json()["checkoutUrl"]).group(1))
    assert eve_done.is_success, eve_done.text[:300]
    assert (await _reg(eve_made.json()["registration"]["id"]))["status"] == "confirmed"
    assert await _confirmed(event_id) == 1


async def test_two_paying_at_once_for_the_last_spot(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    dave_reg, eve_reg = dave_made.json()["registration"]["id"], eve_made.json()["registration"]["id"]
    dave_page = await api.post(f"/v1/registrations/{dave_reg}/checkout", headers=keyed(dave))
    eve_page = await api.post(f"/v1/registrations/{eve_reg}/checkout", headers=keyed(eve))
    assert dave_page.is_success and eve_page.is_success, (dave_page.text[:200], eve_page.text[:200])
    dave_pay = re.search(r"id=(pay_[0-9a-f]+)", dave_page.json()["checkoutUrl"]).group(1)
    eve_pay = re.search(r"id=(pay_[0-9a-f]+)", eve_page.json()["checkoutUrl"]).group(1)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    one, two = await asyncio.gather(_pay(api, dave_pay), _pay(api, eve_pay))
    assert one.is_success and two.is_success, (one.text[:200], two.text[:200])
    assert await _confirmed(event_id) == 1
    assert sorted([(await _reg(dave_reg))["status"], (await _reg(eve_reg))["status"]]) == ["confirmed", "expired"]
    [refunds] = await db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE id = ANY($1) AND refund_requested_cents = amount_cents AND amount_cents > 0",
        [[dave_pay, eve_pay]],
    )
    assert refunds["n"] == 0
    await asyncio.gather(_pay(api, dave_pay), _pay(api, eve_pay))
    assert await _confirmed(event_id) == 1
    assert sorted([(await _reg(dave_reg))["status"], (await _reg(eve_reg))["status"]]) == ["confirmed", "expired"]
    loser, loser_headers = (dave_reg, dave) if (await _reg(dave_reg))["status"] == "expired" else (eve_reg, eve)
    joined = await api.post(f"/v1/registrations/{loser}/join-waitlist", headers=keyed(loser_headers))
    assert joined.is_success, joined.text[:300]
    assert joined.json()["status"] == "waitlisted"
    twice = await api.post(f"/v1/registrations/{loser}/join-waitlist", headers=keyed(loser_headers))
    assert twice.is_success, twice.text[:300]
    assert twice.json()["id"] == loser
    assert await _confirmed(event_id) == 1


async def test_old_page_then_requote_answers_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    dave_pay = _payment_of(dave_made)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    stale = await _pay(api, dave_pay)
    assert stale.is_success, stale.text[:300]
    dave_reg = dave_made.json()["registration"]["id"]
    assert (await _reg(dave_reg))["status"] == "expired"
    [released] = await db.db.query("SELECT status FROM payments WHERE id = $1", [dave_pay])
    assert released["status"] == "canceled"
    reopened = await api.post(f"/v1/registrations/{dave_reg}/checkout", headers=keyed(dave))
    assert reopened.status_code == 409, reopened.text[:300]
    assert reopened.json()["error"]["details"]["reason"] == "not_payable"
    assert reopened.json()["error"]["details"]["registrationId"] == dave_reg
    assert reopened.json()["error"]["details"]["canJoin"] is True
    assert (await _pay(api, _payment_of(eve_made))).is_success
    assert await _confirmed(event_id) == 1


async def test_lapsed_hold_pay_is_refunded_and_frees_the_spot(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 1)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    dave_reg = dave_made.json()["registration"]["id"]
    dave_pay = _payment_of(dave_made)
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 hour' WHERE id = $1", [dave_reg])
    done = await _pay(api, dave_pay)
    assert done.is_success, done.text[:300]
    assert (await _reg(dave_reg))["status"] == "expired"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount, status FROM payments WHERE id = $1", [dave_pay])
    assert back["amount"] > 0 and back["req"] == 0
    assert back["status"] != "succeeded"
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    assert eve_made.json()["registration"]["status"] == "held"


async def test_two_children_one_spot_order_splits(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    headers = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={
            "photoConsent": True,
            "method": "card",
            "entries": [{"playerId": first["id"], "optionId": option_id}, {"playerId": second["id"], "optionId": option_id}],
        },
    )
    assert made.status_code == 201, made.text[:300]
    assert made.json()["order"] is not None
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    done = await _pay(api, _payment_of(made))
    assert done.is_success, done.text[:300]
    assert await _confirmed(event_id) == 0
    rows = await db.db.query("SELECT id, status FROM event_registrations WHERE event_id = $1 ORDER BY status", [event_id])
    assert sorted([r["status"] for r in rows]) == ["expired", "held"]
    [refunds] = await db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE order_id = $1 AND refund_requested_cents = amount_cents AND amount_cents > 0",
        [made.json()["order"]["id"]],
    )
    assert refunds["n"] == 0
    [held] = [r for r in rows if r["status"] == "held"]
    [lost] = [r for r in rows if r["status"] == "expired"]
    joined = await api.post(f"/v1/registrations/{lost['id']}/join-waitlist", headers=keyed(headers))
    assert joined.is_success, joined.text[:300]
    assert joined.json()["status"] == "waitlisted"
    again = await api.post(f"/v1/registrations/{held['id']}/checkout", headers=keyed(headers))
    assert again.is_success, again.text[:300]
    second = await _pay(api, re.search(r"id=(pay_[0-9a-f]+)", again.json()["checkoutUrl"]).group(1))
    assert second.is_success, second.text[:300]
    assert (await _reg(held["id"]))["status"] == "confirmed"
    [charged] = await db.db.query(
        "SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded' AND amount_cents = 2000", [held["id"]]
    )
    assert charged["n"] == 1


async def test_confirmed_family_pays_open_bill_at_full_capacity(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 1)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    made = await _signup(api, event_id, option_id, dave, noah, "cash")
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    assert (await _reg(reg_id))["status"] == "confirmed"
    assert await _confirmed(event_id) == 1
    link = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(dave))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await _pay(api, payment)
    assert done.is_success, done.text[:300]
    assert (await _reg(reg_id)) == {"status": "confirmed", "pay": "paid"}
    assert await _confirmed(event_id) == 1


async def test_host_admit_into_full_camp_succeeds(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 1)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    assert eve_made.json()["registration"]["status"] == "waitlisted"
    done = await _pay(api, _payment_of(dave_made))
    assert done.is_success, done.text[:300]
    assert await _confirmed(event_id) == 1
    eve_reg = eve_made.json()["registration"]["id"]
    admitted = await api.post(f"/v1/host/registrations/{eve_reg}/admit", headers=keyed(coach))
    assert admitted.is_success, admitted.text[:300]
    assert await _reg(eve_reg) == {"status": "invited", "pay": "none"}
    assert await _confirmed(event_id) == 1
    taken = await _signup(api, event_id, option_id, eve, mia)
    assert await _reg(eve_reg) == {"status": "held", "pay": "due"}
    done = await _pay(api, _payment_of(taken))
    assert done.is_success, done.text[:300]
    assert await _reg(eve_reg) == {"status": "confirmed", "pay": "paid"}
    assert await _confirmed(event_id) == 2
    [charged] = await db.db.query("SELECT count(*)::int AS n, sum(amount_cents)::int AS cents FROM payments WHERE status = 'succeeded'")
    assert (charged["n"], charged["cents"]) == (2, 4000)


async def test_two_coach_admits_at_once_into_full_camp(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, 1, 1)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    fay, leo = await _family(api, "Fay Parent", "Leo Fay", 2017)
    first = await _signup(api, event_id, option_id, dave, noah, "cash")
    assert first.json()["registration"]["status"] == "confirmed"
    second = await _signup(api, event_id, option_id, eve, mia, "cash")
    third = await _signup(api, event_id, option_id, fay, leo, "cash")
    assert second.json()["registration"]["status"] == "waitlisted"
    assert third.json()["registration"]["status"] == "waitlisted"
    one, two = await asyncio.gather(
        api.post(f"/v1/host/registrations/{second.json()['registration']['id']}/admit", headers=keyed(coach)),
        api.post(f"/v1/host/registrations/{third.json()['registration']['id']}/admit", headers=keyed(coach)),
    )
    assert one.is_success, one.text[:300]
    assert two.is_success, two.text[:300]
    assert await _confirmed(event_id) == 1
    taken = await asyncio.gather(_signup(api, event_id, option_id, eve, mia, "cash"), _signup(api, event_id, option_id, fay, leo, "cash"))
    assert [made.json()["registration"]["status"] for made in taken] == ["confirmed", "confirmed"]
    assert await _confirmed(event_id) == 3
    owed = await db.db.query("SELECT pay_method, payment_status, price_cents FROM event_registrations WHERE event_id = $1 AND status = 'confirmed'", [event_id])
    assert [tuple(row.values()) for row in owed] == [("cash", "due", 2000)] * 3
    [charged] = await db.db.query("SELECT count(*)::int AS n FROM payments")
    assert charged["n"] == 0


async def test_family_pay_keeps_its_hold_after_coach_overfills_camp(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, 2, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    gus, max_id = await _family(api, "Gus Parent", "Max Gus", 2014)
    assert (await _signup(api, event_id, option_id, dave, noah, "cash")).json()["registration"]["status"] == "confirmed"
    paying = await _signup(api, event_id, option_id, gus, max_id)
    second = await _signup(api, event_id, option_id, eve, mia, "cash")
    assert (paying.json()["registration"]["status"], second.json()["registration"]["status"]) == ("held", "waitlisted")
    admitted = await api.post(f"/v1/host/registrations/{second.json()['registration']['id']}/admit", headers=keyed(coach))
    assert admitted.is_success, admitted.text[:300]
    done = await _pay(api, _payment_of(paying))
    assert done.is_success, done.text[:300]
    assert await _reg(paying.json()["registration"]["id"]) == {"status": "confirmed", "pay": "paid"}
    assert await _confirmed(event_id) == 2
    assert (await _signup(api, event_id, option_id, eve, mia, "cash")).json()["registration"]["status"] == "confirmed"
    assert await _reg(second.json()["registration"]["id"]) == {"status": "confirmed", "pay": "due"}
    assert await _confirmed(event_id) == 3


async def test_family_pay_refused_when_its_hold_ended_in_a_camp_the_coach_overfilled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, 2, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    gus, max_id = await _family(api, "Gus Parent", "Max Gus", 2014)
    first = await _signup(api, event_id, option_id, dave, noah, "cash")
    assert first.json()["registration"]["status"] == "confirmed"
    late = await _signup(api, event_id, option_id, gus, max_id)
    assert late.json()["registration"]["status"] == "held"
    second = await _signup(api, event_id, option_id, eve, mia, "cash")
    assert second.json()["registration"]["status"] == "waitlisted"
    admitted = await api.post(f"/v1/host/registrations/{second.json()['registration']['id']}/admit", headers=keyed(coach))
    assert admitted.is_success, admitted.text[:300]
    assert (await _signup(api, event_id, option_id, eve, mia, "cash")).json()["registration"]["status"] == "confirmed"
    assert await _confirmed(event_id) == 2
    payment = _payment_of(late)
    await db.db.query("UPDATE event_registrations SET hold_expires_at = now() - interval '1 minute' WHERE id = $1", [late.json()["registration"]["id"]])
    done = await _pay(api, payment)
    assert done.is_success, done.text[:300]
    assert (await _reg(late.json()["registration"]["id"]))["status"] == "expired"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [payment])
    assert back["amount"] > 0 and back["req"] == 0
    assert await _confirmed(event_id) == 2
    joined = await api.post(f"/v1/registrations/{late.json()['registration']['id']}/join-waitlist", headers=keyed(gus))
    assert joined.is_success, joined.text[:300]
    assert joined.json()["status"] == "waitlisted"


async def test_two_signups_at_once_for_last_spot(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 1)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    one, two = await asyncio.gather(
        _signup(api, event_id, option_id, dave, noah),
        _signup(api, event_id, option_id, eve, mia),
    )
    assert one.status_code == 201 and two.status_code == 201, (one.text[:200], two.text[:200])
    assert sorted([one.json()["registration"]["status"], two.json()["registration"]["status"]]) == ["held", "waitlisted"]
    assert await _confirmed(event_id) <= 1


async def test_eve_first_mirror_order_loses_first(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    eve_pay = _payment_of(eve_made)
    done = await _pay(api, eve_pay)
    assert done.is_success, done.text[:300]
    eve_reg = eve_made.json()["registration"]["id"]
    assert (await _reg(eve_reg))["status"] == "expired"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [eve_pay])
    assert back["amount"] > 0 and back["req"] == 0
    reopened = await api.post(f"/v1/registrations/{dave_made.json()['registration']['id']}/checkout", headers=keyed(dave))
    assert reopened.is_success, reopened.text[:300]
    dave_done = await _pay(api, re.search(r"id=(pay_[0-9a-f]+)", reopened.json()["checkoutUrl"]).group(1))
    assert dave_done.is_success, dave_done.text[:300]
    assert (await _reg(dave_made.json()["registration"]["id"]))["status"] == "confirmed"
    assert await _confirmed(event_id) == 1


async def test_checkout_open_on_taken_spot_ends_with_join_fields(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    dave_reg = dave_made.json()["registration"]["id"]
    opened = await api.post(f"/v1/registrations/{dave_reg}/checkout", headers=keyed(dave))
    assert opened.status_code == 409, opened.text[:300]
    assert opened.json()["error"]["message"] == "The last spot was just taken. Nothing was booked or charged."
    assert opened.json()["error"]["details"]["reason"] == "event_full"
    assert opened.json()["error"]["details"]["registrationIds"] == [dave_reg]
    assert opened.json()["error"]["details"]["canJoin"] is True
    assert (await _reg(dave_reg))["status"] == "expired"
    assert (await _pay(api, _payment_of(eve_made))).is_success
    assert await _confirmed(event_id) == 1


async def test_offered_loser_keeps_waitlist_place(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2, ("card",))
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    fay, leo = await _family(api, "Fay Parent", "Leo Fay", 2017)
    first, stays = await _signup(api, event_id, option_id, dave, noah), await _signup(api, event_id, option_id, fay, leo)
    for made in (first, stays):
        assert (await _pay(api, _payment_of(made))).is_success
    assert await _confirmed(event_id) == 2
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    eve_reg = eve_made.json()["registration"]["id"]
    assert eve_made.json()["registration"]["status"] == "waitlisted"
    [before] = await db.db.query("SELECT waitlisted_at AS at FROM event_registrations WHERE id = $1", [eve_reg])
    gone = await api.post(f"/v1/registrations/{first.json()['registration']['id']}/cancel", headers=keyed(dave))
    assert gone.is_success, gone.text[:300]
    assert (await _reg(eve_reg))["status"] == "offered"
    await db.db.query(SMALLER, [option_id])
    opened = await api.post(f"/v1/registrations/{eve_reg}/checkout", headers=keyed(eve))
    assert opened.status_code == 409, opened.text[:300]
    assert opened.json()["error"]["details"]["reason"] == "event_full"
    assert opened.json()["error"]["details"]["canJoin"] is False
    assert (await _reg(eve_reg))["status"] == "waitlisted"
    [after] = await db.db.query("SELECT waitlisted_at AS at FROM event_registrations WHERE id = $1", [eve_reg])
    assert after["at"] == before["at"]


async def test_join_waitlist_guards(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, _mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    dave_reg = dave_made.json()["registration"]["id"]
    held = await api.post(f"/v1/registrations/{dave_reg}/join-waitlist", headers=keyed(dave))
    assert held.status_code == 409, held.text[:300]
    assert held.json()["error"]["details"]["reason"] == "not_ended"
    stranger = await api.post(f"/v1/registrations/{dave_reg}/join-waitlist", headers=keyed(eve))
    assert stranger.status_code == 404, stranger.text[:300]
    await db.db.query("UPDATE event_registrations SET status = 'expired' WHERE id = $1", [dave_reg])
    preview = await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=keyed(coach))
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach), json={"reasonKey": "weather"})
    assert cancelled.is_success, cancelled.text[:300]
    closed = await api.post(f"/v1/registrations/{dave_reg}/join-waitlist", headers=keyed(dave))
    assert closed.status_code == 409, closed.text[:300]
    assert closed.json()["error"]["details"]["reason"] == "event_closed"


async def test_paid_then_lost_spot_refunds_in_full_without_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.events.service.registration_payments import on_registration_paid

    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2)
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    dave_made = await _signup(api, event_id, option_id, dave, noah)
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    dave_reg = dave_made.json()["registration"]["id"]
    [payment] = await db.db.query(
        'SELECT id, registration_id AS "registrationId", amount_cents AS "amountCents",'
        ' processing_fee_cents AS "processingFeeCents", payer_user_id AS "payerUserId"'
        " FROM payments WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1",
        [dave_reg],
    )
    await on_registration_paid(db.db, payment)
    assert (await _reg(dave_reg))["status"] == "expired"
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [payment["id"]])
    assert back["amount"] > 0 and back["req"] == back["amount"]
    [note] = await db.db.query(
        "SELECT body FROM notifications WHERE kind = 'event.refunded' AND user_id = $1 ORDER BY created_at DESC LIMIT 1", [payment["payerUserId"]]
    )
    assert note["body"] == "The last spot was just taken, so we refunded your payment in full."
    await on_registration_paid(db.db, payment)
    [twice] = await db.db.query("SELECT refund_requested_cents AS req FROM payments WHERE id = $1", [payment["id"]])
    assert twice["req"] == back["amount"]
    assert (await _reg(eve_made.json()["registration"]["id"]))["status"] == "held"
    assert (await _pay(api, _payment_of(eve_made))).is_success
    assert await _confirmed(event_id) == 1


async def test_paid_offered_loser_keeps_place_and_refunds(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.domains.events.service.registration_payments import on_registration_paid

    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, None, 2, ("card",))
    dave, noah = await _family(api, "Dave Parent", "Noah Kim", 2015)
    eve, mia = await _family(api, "Eve Parent", "Mia Park", 2016)
    fay, leo = await _family(api, "Fay Parent", "Leo Fay", 2017)
    first, stays = await _signup(api, event_id, option_id, dave, noah), await _signup(api, event_id, option_id, fay, leo)
    for made in (first, stays):
        assert (await _pay(api, _payment_of(made))).is_success
    eve_made = await _signup(api, event_id, option_id, eve, mia)
    eve_reg = eve_made.json()["registration"]["id"]
    [before] = await db.db.query("SELECT waitlisted_at AS at FROM event_registrations WHERE id = $1", [eve_reg])
    gone = await api.post(f"/v1/registrations/{first.json()['registration']['id']}/cancel", headers=keyed(dave))
    assert gone.is_success, gone.text[:300]
    opened = await api.post(f"/v1/registrations/{eve_reg}/checkout", headers=keyed(eve))
    assert opened.is_success, opened.text[:300]
    eve_pay = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    await db.db.query(SMALLER, [option_id])
    [payment] = await db.db.query(
        'SELECT id, registration_id AS "registrationId", amount_cents AS "amountCents",'
        ' processing_fee_cents AS "processingFeeCents" FROM payments WHERE id = $1',
        [eve_pay],
    )
    await on_registration_paid(db.db, payment)
    assert (await _reg(eve_reg))["status"] == "waitlisted"
    [after] = await db.db.query("SELECT waitlisted_at AS at FROM event_registrations WHERE id = $1", [eve_reg])
    assert after["at"] == before["at"]
    [back] = await db.db.query("SELECT refund_requested_cents AS req, amount_cents AS amount FROM payments WHERE id = $1", [payment["id"]])
    assert back["req"] == back["amount"]
