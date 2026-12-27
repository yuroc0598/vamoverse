from __future__ import annotations

import asyncio
from datetime import datetime, timedelta
from typing import Any

import httpx
import pytest

from app.core import clock, db
from app.domains.events.service.waitlist import expire_registration_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed
from tests.stories.test_camp_billed_freeze import _coach
from tests.stories.test_camp_invites import _connect
from tests.stories.test_invite_after_deadline import _choices, _iso
from tests.stories.test_waitlist_spot_terms import (
    PRICE,
    SEVERAL,
    child,
    form,
    full_camp,
    nobody_is_in_for_free,
    open_sum,
    opened,
    opens,
    pays,
    settles,
    spot,
)

LAST_DAY = "UPDATE events SET signup_deadline = $2::timestamptz WHERE id = $1"


async def _another(api: httpx.AsyncClient, camp: dict[str, Any], who: str, parent: str, kid: str, name: str) -> None:
    camp[who], camp[kid] = await child(api, camp["alex"], await world.player(parent), name)


async def _states(camp: dict[str, Any], *kids: str) -> list[str]:
    return [(await spot(camp, kid))["status"] for kid in kids]


def _later(camp_time: datetime, **more: int) -> datetime:
    at = camp_time + timedelta(**more)
    business_at(_iso(at))
    return at


async def _charged(registration_id: str) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [registration_id])
    return row["n"]


async def test_letting_somebody_in_keeps_the_hold_next_door_and_lets_nobody_else_in(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api, capacity=2)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    await _another(api, camp, "ida", "Ida Ross", "ivy", "Ivy Ross")
    held = await form(api, camp, "gus", "max", method="card")
    assert held.json()["registration"]["status"] == "held", held.text[:300]
    page = await opened(api, camp, "gus", held.json()["registration"]["id"])
    for who, kid in (("dave", "noah"), ("ida", "ivy")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "the coach admits")
    assert await _states(camp, "mia", "max", "noah", "ivy") == ["confirmed", "held", "invited", "waitlisted"]
    await settles(api, page)
    assert await _states(camp, "max") == ["confirmed"] and await _charged(held.json()["registration"]["id"]) == 1
    assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
    assert await _states(camp, "mia", "max", "noah", "ivy") == ["confirmed", "confirmed", "confirmed", "waitlisted"]
    await opens(api, camp, "a spot opens")
    assert await _states(camp, "ivy") == ["waitlisted"]
    left = await api.post(f"/v1/registrations/{(await spot(camp, 'max'))['id']}/cancel", headers=keyed(camp["gus"]), json={})
    assert left.is_success, left.text[:300]
    assert await _states(camp, "noah", "ivy") == ["confirmed", "invited"]
    await nobody_is_in_for_free(camp)


async def test_a_hold_that_has_ended_does_not_come_back_once_somebody_was_let_in(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api, capacity=2)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    held = await form(api, camp, "gus", "max", method="card")
    held_id = held.json()["registration"]["id"]
    page = await opened(api, camp, "gus", held_id)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "the coach admits")
    _later((await spot(camp, "max"))["hold_expires_at"], minutes=1)
    await settles(api, page)
    assert await _states(camp, "max", "noah") == ["expired", "invited"] and await _charged(held_id) == 0
    seen = (await api.get(f"/v1/registrations/{held_id}", headers=camp["gus"])).json()
    assert seen["paymentStopped"]["lines"] == ["The last spot was just taken.", "Nothing was booked or charged."]
    joined = await api.post(f"/v1/registrations/{held_id}/join-waitlist", headers=keyed(camp["gus"]))
    assert joined.json()["status"] == "waitlisted" and await _states(camp, "max") == ["waitlisted"]


@pytest.mark.parametrize("methods", [["card"], SEVERAL])
async def test_a_spot_the_coach_gave_holds_above_the_limit_until_its_end_and_no_longer(api: httpx.AsyncClient, database: db.Db, methods: list[str]) -> None:
    camp = await full_camp(api, methods=methods)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
        await opens(api, camp, "the coach admits", kid)
    noah, max_ = await spot(camp), await spot(camp, "max")
    assert (noah["status"], max_["status"]) == (("offered", "offered") if methods == ["card"] else ("invited", "invited"))
    end = noah["offer_expires_at"]
    business_at(_iso(end - timedelta(minutes=2)))
    if methods == ["card"]:
        await pays(api, camp, "dave", noah["id"])
        late = await opened(api, camp, "gus", max_["id"])
        _later(end, minutes=2)
        await settles(api, late)
    else:
        assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
        _later(end, minutes=2)
        refused = await form(api, camp, "gus", "max", method="cash")
        assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "invite_closed")
        await expire_registration_holds(db.db)
    assert await _states(camp, "mia", "noah", "max") == ["confirmed", "confirmed", "expired"]
    assert await _charged(max_["id"]) == 0
    await nobody_is_in_for_free(camp)


@pytest.mark.parametrize("off", ["a spot opens", "the coach admits"])
async def test_a_left_payment_page_keeps_the_spot_until_the_first_end(api: httpx.AsyncClient, database: db.Db, off: str) -> None:
    camp = await full_camp(api)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, off)
    given = await spot(camp)
    kept = ("offer_expires_at", "waitlisted_at", "admitted_at")
    for _ in range(2):
        held = await form(api, camp, "dave", "noah", method="card")
        assert held.json()["registration"]["status"] == "held", held.text[:300]
        assert [(await spot(camp))[key] for key in kept] == [given[key] for key in kept]
        _later((await spot(camp))["hold_expires_at"], minutes=1)
        await expire_registration_holds(db.db)
        back = await spot(camp)
        assert (back["status"], back["pay_method"], back["payment_status"], back["waiver_id"]) == ("invited", None, "none", None)
        assert [back[key] for key in kept] == [given[key] for key in kept]
    assert await _states(camp, "max") == ["waitlisted"]
    if off == "the coach admits":
        assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
        assert await _states(camp, "mia", "noah", "max") == ["confirmed", "confirmed", "waitlisted"]
        return
    _later(given["offer_expires_at"], minutes=1)
    await expire_registration_holds(db.db)
    assert await _states(camp, "noah", "max") == ["expired", "invited"]
    await expire_registration_holds(db.db)
    assert await _states(camp, "noah", "max") == ["expired", "invited"]
    [told] = await db.db.query("SELECT count(*)::int AS n FROM notifications WHERE kind = 'event.waitlist_offered' AND body LIKE 'Noah%'")
    assert told["n"] == 1
    joined = await api.post(f"/v1/registrations/{given['id']}/join-waitlist", headers=keyed(camp["dave"]))
    assert joined.json()["status"] == "waitlisted", joined.text[:300]
    said_no = await api.post(f"/v1/registrations/{(await spot(camp, 'max'))['id']}/decline", headers=keyed(camp["gus"]), json={})
    assert said_no.is_success and await _states(camp, "noah", "max") == ["invited", "declined"]


async def test_paying_after_the_end_books_nothing_and_the_next_family_is_asked(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api, methods=["card"])
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    given = await spot(camp)
    page = await opened(api, camp, "dave", given["id"])
    _later(given["offer_expires_at"], minutes=1)
    await settles(api, page)
    assert await _states(camp, "noah", "max") == ["expired", "offered"] and await _charged(given["id"]) == 0
    again = await api.post(f"/v1/registrations/{given['id']}/checkout", headers=keyed(camp["dave"]))
    assert (again.status_code, again.json()["error"]["details"]["reason"]) == (409, "not_payable")
    assert await _states(camp, "noah", "max") == ["expired", "offered"]


@pytest.mark.parametrize("method", ["cash", "card"])
async def test_a_waiting_family_can_still_take_its_spot_after_the_last_day(api: httpx.AsyncClient, database: db.Db, method: str) -> None:
    camp = await full_camp(api)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await db.db.query(LAST_DAY, [camp["event"], _iso(clock.business_now() - timedelta(minutes=5))])
    await opens(api, camp, "a spot opens")
    assert await _states(camp, "noah") == ["invited"]
    page = (await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json()
    [choice] = _choices(page, camp["noah"])
    assert (page["open"], page["waitlistOpen"], choice["inviteOpen"], choice["eligible"], page["viewer"]["eligible"]) == (False, False, True, True, True)
    other = await form(api, camp, "gus", "max", method="cash")
    assert (other.status_code, other.json()["error"]["details"]["reason"]) == (403, "deadline_passed")
    if method == "card":
        assert (await form(api, camp, "dave", "noah", method="card")).json()["registration"]["status"] == "held"
        _later((await spot(camp))["hold_expires_at"], minutes=1)
        await expire_registration_holds(db.db)
        assert await _states(camp, "noah") == ["invited"]
        assert (await form(api, camp, "dave", "noah", method="card")).status_code == 201
        await pays(api, camp, "dave", (await spot(camp))["id"])
    else:
        assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
    now = await spot(camp)
    assert (now["status"], now["payment_status"], now["waiver_id"]) == ("confirmed", "paid" if method == "card" else "due", camp["waiver"])
    assert await open_sum(api, camp["alex"], "Noah") == (0 if method == "card" else PRICE)


async def _tournament(api: httpx.AsyncClient, *, doubles: bool = False, capacity: int = 1) -> dict[str, Any]:
    teacher, alex = await _coach(api)
    cup: dict[str, Any] = {"teacher": teacher, "alex": alex, "waiver": None}
    for who, name in (("eve", "Eve Park"), ("dave", "Dave Kim"), ("gus", "Gus Lee")):
        person = await world.player(name)
        [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [person["userId"]])
        cup |= {who: await on_the_phone(person), f"{who}_player": mine["id"]}
    await db.db.query("UPDATE players SET wtn = 20.5")
    division: dict[str, Any] = {"format": "doubles" if doubles else "singles", "gender": "open"}
    made = await world.camp(
        teacher,
        kind="match",
        title="Club Champs",
        capacity=20,
        methods=SEVERAL,
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Open", "priceCents": PRICE, "capacity": capacity, "division": division}],
    )
    cup |= {"event": made["event"]["id"], "option": made["options"][0]["id"]}
    first = await form(api, cup, "eve", "eve_player", method="cash")
    assert first.json()["registration"]["status"] == "confirmed", first.text[:300]
    cup["mia_spot"] = first.json()["registration"]["id"]
    if capacity == 2:
        assert (await form(api, cup, "gus", "gus_player", method="cash")).json()["registration"]["status"] == "confirmed"
    return cup


async def test_a_tournament_spot_from_the_waitlist_asks_for_the_way_to_pay_and_ends(api: httpx.AsyncClient, database: db.Db) -> None:
    cup = await _tournament(api)
    for who in ("dave", "gus"):
        assert (await form(api, cup, who, f"{who}_player")).json()["registration"]["status"] == "waitlisted"
    await db.db.query(LAST_DAY, [cup["event"], _iso(clock.business_now() - timedelta(minutes=5))])
    await opens(api, cup, "a spot opens")
    given = await spot(cup, "dave_player")
    assert (given["status"], given["payment_status"]) == ("invited", "none")
    page = (await api.get(f"/v1/events/{cup['event']}", headers=cup["dave"])).json()
    [choice] = _choices(page, cup["dave_player"])
    assert (page["waitlistOpen"], choice["inviteOpen"], choice["eligible"], page["viewer"]["eligible"]) == (False, True, True, True)
    thread = (await api.get("/v1/todo/thread", headers=cup["dave"])).json()
    [item] = [i for i in thread["open"] if i["kind"] == "event_invite"]
    assert (item["title"], item["invite"]["state"], item["invite"]["allowed"]) == ("Club Champs", "waiting", ["sign_up", "decline"])
    held = await form(api, cup, "dave", "dave_player", method="card")
    assert held.json()["registration"]["status"] == "held", held.text[:300]
    _later((await spot(cup, "dave_player"))["hold_expires_at"], minutes=1)
    await expire_registration_holds(db.db)
    back = await spot(cup, "dave_player")
    assert (back["status"], back["offer_expires_at"]) == ("invited", given["offer_expires_at"])
    _later(given["offer_expires_at"], minutes=1)
    refused = await form(api, cup, "dave", "dave_player", method="cash")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "deadline_passed")
    await expire_registration_holds(db.db)
    assert await _states(cup, "dave_player", "gus_player") == ["expired", "invited"]
    assert (await form(api, cup, "gus", "gus_player", method="venmo")).status_code == 201
    now = await spot(cup, "gus_player")
    assert (now["status"], now["pay_method"], now["payment_status"], now["price_cents"]) == ("confirmed", "venmo", "due", PRICE)


async def test_a_tournament_invite_of_the_coach_still_closes_with_the_last_day(api: httpx.AsyncClient, database: db.Db) -> None:
    cup = await _tournament(api)
    await db.db.query("UPDATE event_options SET capacity = 4 WHERE id = $1", [cup["option"]])
    await _connect(api, cup["alex"], cup["dave"], cup["dave_player"])
    sent = await api.post(f"/v1/host/events/{cup['event']}/options/{cup['option']}/invites", headers=keyed(cup["alex"]), json={"playerId": cup["dave_player"]})
    assert sent.status_code == 201, sent.text[:300]
    await db.db.query(LAST_DAY, [cup["event"], _iso(clock.business_now() - timedelta(minutes=5))])
    [choice] = _choices((await api.get(f"/v1/events/{cup['event']}", headers=cup["dave"])).json(), cup["dave_player"])
    assert choice["inviteOpen"] is False
    refused = await form(api, cup, "dave", "dave_player", method="cash")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "deadline_passed")


async def test_a_waiting_partner_is_paired_once_the_spot_is_taken(api: httpx.AsyncClient, database: db.Db) -> None:
    cup = await _tournament(api, doubles=True, capacity=2)
    [eve] = await db.db.query("SELECT partner_invite_code AS code FROM event_registrations WHERE id = $1", [cup["mia_spot"]])
    joined = await form(api, cup, "dave", "dave_player", partner={"inviteCode": eve["code"]})
    assert joined.json()["registration"]["status"] == "waitlisted", joined.text[:300]
    await opens(api, cup, "the coach admits", "dave_player")
    pair = "SELECT partner_registration_id AS id FROM event_registrations WHERE id = $1"
    assert (await db.db.query(pair, [cup["mia_spot"]]))[0]["id"] is None
    assert (await form(api, cup, "dave", "dave_player", method="cash")).status_code == 201
    dave = await spot(cup, "dave_player")
    assert (dave["status"], dave["payment_status"]) == ("confirmed", "due")
    assert (await db.db.query(pair, [cup["mia_spot"]]))[0]["id"] == dave["id"]
    assert (await db.db.query(pair, [dave["id"]]))[0]["id"] == cup["mia_spot"]


async def test_the_draw_ends_a_spot_nobody_has_taken_yet(api: httpx.AsyncClient, database: db.Db) -> None:
    cup = await _tournament(api, capacity=2)
    assert (await form(api, cup, "dave", "dave_player")).json()["registration"]["status"] == "waitlisted"
    await opens(api, cup, "the coach admits", "dave_player")
    assert await _states(cup, "dave_player") == ["invited"]
    drawn = await api.post(
        f"/v1/host/event-options/{cup['option']}/draw", headers=keyed(cup["alex"]), json={"format": "single_elimination", "seeding": "random"}
    )
    assert drawn.is_success, drawn.text[:300]
    assert await _states(cup, "eve_player", "gus_player", "dave_player") == ["confirmed", "confirmed", "expired"]
    refused = await form(api, cup, "dave", "dave_player", method="cash")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "draw_made")


async def _mark(camp: dict[str, Any], kid: str = "noah") -> bool:
    return (await spot(camp, kid))["admitted_at"] is not None


async def _asked(camp: dict[str, Any], kid: str) -> int:
    [row] = await db.db.query(
        "SELECT count(*)::int AS n FROM notifications WHERE kind = 'event.waitlist_offered' AND link LIKE '/r/' || $1 || '%'", [(await spot(camp, kid))["id"]]
    )
    return row["n"]


async def _family_says_no(api: httpx.AsyncClient, camp: dict[str, Any], who: str, kid: str) -> None:
    said = await api.post(f"/v1/registrations/{(await spot(camp, kid))['id']}/decline", headers=keyed(camp[who]), json={})
    assert said.is_success, said.text[:300]


async def test_a_spot_the_coach_gave_is_gone_for_good_once_it_ends(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "the coach admits")
    assert await _states(camp, "noah") == ["invited"] and await _mark(camp)
    first = await spot(camp)
    _later(first["offer_expires_at"], minutes=1)
    await expire_registration_holds(db.db)
    assert await _states(camp, "noah") == ["expired"]
    joined = await api.post(f"/v1/registrations/{first['id']}/join-waitlist", headers=keyed(camp["dave"]))
    assert joined.json()["status"] == "waitlisted", joined.text[:300]
    assert not await _mark(camp) and await _states(camp, "mia", "noah") == ["confirmed", "waitlisted"]
    await opens(api, camp, "a spot opens")
    assert await _states(camp, "noah") == ["invited"] and not await _mark(camp)
    await db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'due' WHERE id = $1", [camp["mia_spot"]])
    late = await form(api, camp, "dave", "noah", method="card")
    assert late.json()["registration"]["status"] == "waitlisted", late.text[:300]
    assert await _states(camp, "noah") == ["waitlisted"]


async def test_after_a_no_the_same_child_waits_like_everybody_else(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "the coach admits")
    given = await spot(camp)
    await _family_says_no(api, camp, "dave", "noah")
    again = await form(api, camp, "dave", "noah")
    assert again.json()["registration"]["status"] == "waitlisted", again.text[:300]
    now = await spot(camp)
    assert now["id"] != given["id"] and now["admitted_at"] is None
    assert await _states(camp, "mia", "noah") == ["confirmed", "waitlisted"]


@pytest.mark.parametrize("ending", ["the end, by two jobs at once", "a no, twice", "the coach takes it back"])
async def test_the_next_family_is_asked_exactly_once(api: httpx.AsyncClient, database: db.Db, ending: str) -> None:
    camp = await full_camp(api)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    await _another(api, camp, "ida", "Ida Ross", "ivy", "Ivy Ross")
    for who, kid in (("dave", "noah"), ("gus", "max"), ("ida", "ivy")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    given = await spot(camp)
    assert await _states(camp, "noah", "max", "ivy") == ["invited", "waitlisted", "waitlisted"]
    if ending.startswith("the end"):
        _later(given["offer_expires_at"], minutes=1)
        await asyncio.gather(expire_registration_holds(db.db), expire_registration_holds(db.db))
    elif ending.startswith("a no"):
        url = f"/v1/registrations/{given['id']}/decline"
        await asyncio.gather(*(api.post(url, headers=keyed(camp["dave"]), json={}) for _ in range(2)))
    else:
        back = await api.post(f"/v1/host/registrations/{given['id']}/cancel-invite", headers=keyed(camp["alex"]), json={})
        assert back.is_success, back.text[:300]
    await expire_registration_holds(db.db)
    ended = "expired" if ending.startswith("the end") else "declined" if ending.startswith("a no") else "withdrawn"
    assert await _states(camp, "noah", "max", "ivy") == [ended, "invited", "waitlisted"]
    assert [await _asked(camp, kid) for kid in ("noah", "max", "ivy")] == [1, 1, 0]


async def test_when_a_spot_above_the_limit_ends_nobody_moves_up(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "the coach admits")
    await _family_says_no(api, camp, "dave", "noah")
    assert await _states(camp, "mia", "noah", "max") == ["confirmed", "declined", "waitlisted"]
    assert await _asked(camp, "max") == 0


async def _days(camp: dict[str, Any]) -> list[dict[str, Any]]:
    rows = await db.db.query("SELECT id, starts_at, ends_at FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at", [camp["event"]])
    return [dict(row) for row in rows]


@pytest.mark.parametrize(("methods", "method"), [(SEVERAL, "cash"), (SEVERAL, "card"), (["card"], "card")])
async def test_the_coach_can_let_somebody_in_after_the_camp_has_begun(api: httpx.AsyncClient, database: db.Db, methods: list[str], method: str) -> None:
    camp = await full_camp(api, methods=methods)
    await _another(api, camp, "gus", "Gus Lee", "max", "Max Lee")
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    days = await _days(camp)
    now = _later(days[0]["ends_at"], hours=1)
    await opens(api, camp, "the coach admits")
    given = await spot(camp)
    assert (given["status"], given["admitted_at"]) == ("offered" if methods == ["card"] else "invited", now)
    assert now + timedelta(minutes=30) <= given["offer_expires_at"] <= days[-1]["ends_at"]
    [card] = [c for c in (await api.get("/v1/todo", headers=camp["dave"])).json()["cards"] if c["kind"] in ("offer", "event_invite")]
    assert "A spot opened in Summer Camp" in card["text"]
    [item] = [i for i in (await api.get("/v1/todo/thread", headers=camp["dave"])).json()["open"] if i["kind"] in ("offer", "event_invite")]
    assert methods == ["card"] or item["invite"]["allowed"] == ["sign_up", "decline"]
    other = await form(api, camp, "gus", "max", method=method)
    assert (other.status_code, other.json()["error"]["details"]["reason"]) == (403, "started")
    page = (await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json()
    [shown] = page["options"]
    if methods != ["card"]:
        [choice] = _choices(page, camp["noah"])
        assert (page["open"], choice["inviteOpen"], choice["eligible"], page["viewer"]["eligible"]) == (False, True, True, True)
        made = await form(api, camp, "dave", "noah", method=method)
        assert made.status_code == 201, made.text[:300]
        if method == "card":
            held = await spot(camp)
            assert held["status"] == "held" and held["hold_expires_at"] == now + timedelta(minutes=30)
            _later(held["hold_expires_at"], minutes=1)
            await expire_registration_holds(db.db)
            back = await spot(camp)
            assert (back["status"], back["offer_expires_at"]) == ("invited", given["offer_expires_at"])
            assert (await form(api, camp, "dave", "noah", method="card")).status_code == 201
    if method == "card":
        await pays(api, camp, "dave", given["id"])
    done = await spot(camp)
    assert (done["status"], done["payment_status"], done["waiver_id"]) == ("confirmed", "paid" if method == "card" else "due", camp["waiver"])
    seen = (await api.get(f"/v1/registrations/{done['id']}", headers=camp["dave"])).json()
    assert [d["id"] for d in seen["days"]] == shown["dayIds"] == [d["id"] for d in days]
    assert done["price_cents"] == shown["currentPriceCents"] == seen["registration"]["priceCents"] == PRICE
    if method == "card":
        [paid] = await db.db.query("SELECT amount_cents FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [done["id"]])
        assert paid["amount_cents"] == PRICE
    await nobody_is_in_for_free(camp)


async def _two_groups(api: httpx.AsyncClient) -> dict[str, Any]:
    teacher, alex = await _coach(api)
    dates = [world.in_days(n) for n in (9, 10, 11, 12)]
    made = await world.camp(
        teacher,
        methods=SEVERAL,
        audience="juniors",
        schedule={"startDate": dates[0], "endDate": dates[-1], "startTime": "09:00", "endTime": "12:00"},
        options=[
            {"label": "First half", "priceCents": 10000, "capacity": 1, "dates": dates[:2]},
            {"label": "Second half", "priceCents": 12000, "capacity": 1, "dates": dates[2:]},
        ],
    )
    camp: dict[str, Any] = {"teacher": teacher, "alex": alex, "event": made["event"]["id"], "waiver": None}
    camp["first"], camp["second"] = (o["id"] for o in made["options"])
    await _another(api, camp, "eve", "Eve Park", "mia", "Mia Park")
    await _another(api, camp, "dave", "Dave Kim", "noah", "Noah Kim")
    for half in ("first", "second"):
        camp["option"] = camp[half]
        assert (await form(api, camp, "eve", "mia", method="cash")).json()["registration"]["status"] == "confirmed"
        assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
        camp[f"{half}_spot"] = (await spot(camp))["id"]
    return camp


async def test_a_group_whose_own_days_are_over_gives_no_spot_while_the_other_still_runs(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await _two_groups(api)
    days = await _days(camp)
    now = _later(days[1]["ends_at"], hours=1)
    refused = await api.post(f"/v1/host/registrations/{camp['first_spot']}/admit", headers=keyed(camp["alex"]), json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "not_open")
    rows = "SELECT id, status, offer_expires_at AS until, price_cents FROM event_registrations WHERE id = $1"
    assert (await db.db.query(rows, [camp["first_spot"]]))[0]["status"] == "waitlisted"
    let_in = await api.post(f"/v1/host/registrations/{camp['second_spot']}/admit", headers=keyed(camp["alex"]), json={})
    assert let_in.is_success, let_in.text[:300]
    [given] = await db.db.query(rows, [camp["second_spot"]])
    assert given["status"] == "invited" and now < given["until"] <= days[2]["starts_at"]
    page = (await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json()
    assert {c["optionId"]: c["inviteOpen"] for c in _choices(page, camp["noah"])} == {camp["first"]: False, camp["second"]: True}
    camp["option"] = camp["first"]
    over = await form(api, camp, "dave", "noah", method="cash")
    assert (over.status_code, over.json()["error"]["details"]["reason"]) == (403, "started")
    camp["option"] = camp["second"]
    assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
    seen = (await api.get(f"/v1/registrations/{camp['second_spot']}", headers=camp["dave"])).json()
    [shown] = [o for o in page["options"] if o["id"] == camp["second"]]
    booked = (seen["registration"]["status"], [d["id"] for d in seen["days"]], seen["registration"]["priceCents"])
    assert booked == ("confirmed", shown["dayIds"], 12000) and shown["dayIds"] == [d["id"] for d in days[2:]]


@pytest.mark.parametrize("methods", [["card"], SEVERAL])
async def test_a_first_day_moved_earlier_ends_a_spot_given_before_it(api: httpx.AsyncClient, database: db.Db, methods: list[str]) -> None:
    camp = await full_camp(api, methods=methods)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    days = await _days(camp)
    _later(days[0]["starts_at"], hours=-6)
    await opens(api, camp, "the coach admits")
    given = await spot(camp)
    assert given["offer_expires_at"] <= days[0]["starts_at"]
    if methods != ["card"]:
        assert (await form(api, camp, "dave", "noah", method="card")).json()["registration"]["status"] == "held"
    page = await opened(api, camp, "dave", given["id"])
    earlier = days[0]["starts_at"] - timedelta(hours=5, minutes=50)
    await db.db.query("UPDATE event_days SET starts_at = $2 WHERE id = $1", [days[0]["id"], earlier])
    now = _later(earlier, minutes=1)
    assert now < given["offer_expires_at"]
    [choice] = _choices((await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json(), camp["noah"])
    assert (choice["inviteOpen"], choice["eligible"]) == (False, False)
    await settles(api, page)
    assert await _states(camp, "noah") == ["expired"] and await _charged(given["id"]) == 0
    refused = await form(api, camp, "dave", "noah", method="cash" if methods != ["card"] else "card")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "started")
    again = await api.post(f"/v1/registrations/{given['id']}/checkout", headers=keyed(camp["dave"]))
    assert again.status_code == 409


async def test_an_ordinary_invite_and_a_spot_that_opened_by_itself_end_when_the_camp_begins(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    [first] = await db.db.query("SELECT min(starts_at) AS at FROM event_days WHERE event_id = $1", [camp["event"]])
    await db.db.query("UPDATE event_registrations SET offer_expires_at = $2 WHERE id = $1", [(await spot(camp))["id"], first["at"] + timedelta(hours=5)])
    _later(first["at"], minutes=1)
    [choice] = _choices((await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json(), camp["noah"])
    assert (choice["inviteOpen"], choice["eligible"]) == (False, False)
    refused = await form(api, camp, "dave", "noah", method="cash")
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "started")
