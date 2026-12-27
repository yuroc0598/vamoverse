from __future__ import annotations

import re
from datetime import datetime, timedelta
from typing import Any

import httpx
import pytest

from app.core import db
from app.domains.events.service.invitations import deliver_waiting_events
from app.domains.events.service.waitlist import expire_registration_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed
from tests.stories.test_camp_billed_freeze import _coach
from tests.stories.test_camp_invites import _connect
from tests.stories.test_invite_after_deadline import _choices, _iso

SEVERAL = ["card", "cash", "venmo"]
PRICE = 25500


async def child(api: httpx.AsyncClient, alex: dict[str, str], person: Any, name: str) -> tuple[dict[str, str], str]:
    kid = await world.junior(person, name, 2015)
    phone = await on_the_phone(person)
    await _connect(api, alex, phone, kid["id"])
    return phone, kid["id"]


async def new_waiver(api: httpx.AsyncClient, camp: dict[str, Any], words: str) -> str:
    done = await api.put(f"/v1/host/events/{camp['event']}/waiver", headers=keyed(camp["alex"]), json={"body": words})
    assert done.is_success, done.text[:300]
    [row] = await db.db.query("SELECT id FROM event_waivers WHERE event_id = $1 ORDER BY version DESC LIMIT 1", [camp["event"]])
    camp["waiver"] = row["id"]
    return row["id"]


async def form(
    api: httpx.AsyncClient, camp: dict[str, Any], who: str, *kids: str, signed: bool = True, waiver: str | None = None, **more: Any
) -> httpx.Response:
    body: dict[str, Any] = {"entries": [{"playerId": camp[kid], "optionId": camp["option"]} for kid in kids], "photoConsent": True, **more}
    if signed and camp["waiver"]:
        body["waiver"] = {"waiverId": waiver or camp["waiver"], "signatureName": "A Parent", "agree": True}
    return await api.post(f"/v1/events/{camp['event']}/registrations", headers=keyed(camp[who]), json=body)


async def full_camp(api: httpx.AsyncClient, *, methods: list[str] | None = None, price: int = PRICE, waiver: bool = True, capacity: int = 1) -> dict[str, Any]:
    teacher, alex = await _coach(api)
    ways = SEVERAL if methods is None else methods
    parent = await world.player("Dave Kim")
    dave, noah = await child(api, alex, parent, "Noah Kim")
    eve, mia = await child(api, alex, await world.player("Eve Park"), "Mia Park")
    made = await world.camp(
        teacher,
        methods=ways,
        audience="juniors",
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Whole camp", "priceCents": price, "capacity": capacity}],
    )
    camp: dict[str, Any] = {"teacher": teacher, "alex": alex, "event": made["event"]["id"], "option": made["options"][0]["id"], "waiver": None}
    camp |= {"parent": parent, "dave": dave, "noah": noah, "eve": eve, "mia": mia}
    if waiver:
        await new_waiver(api, camp, "Tennis can hurt.")
    first = await form(api, camp, "eve", "mia", method=None if price == 0 else ways[-1])
    assert first.status_code == 201, first.text[:300]
    if ways == ["card"] and price:
        await pays(api, camp, "eve", first.json()["registration"]["id"])
    camp["mia_spot"] = first.json()["registration"]["id"]
    return camp


async def opened(api: httpx.AsyncClient, camp: dict[str, Any], who: str, registration_id: str) -> str:
    page = await api.post(f"/v1/registrations/{registration_id}/checkout", headers=keyed(camp[who]))
    assert page.is_success, page.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", page.json()["checkoutUrl"])
    assert payment is not None
    return payment.group(1)


async def settles(api: httpx.AsyncClient, payment_id: str) -> None:
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment_id})
    assert done.is_success, done.text[:300]


async def pays(api: httpx.AsyncClient, camp: dict[str, Any], who: str, registration_id: str) -> None:
    await settles(api, await opened(api, camp, who, registration_id))


async def spot(camp: dict[str, Any], kid: str = "noah") -> dict[str, Any]:
    rows = await db.db.query(
        "SELECT id, status, pay_method, payment_status, price_cents, waiver_id, offer_expires_at, hold_expires_at, waitlisted_at, admitted_at"
        " FROM event_registrations WHERE event_id = $1 AND player_id = $2 ORDER BY created_at DESC LIMIT 1",
        [camp["event"], camp[kid]],
    )
    return dict(rows[0])


async def nobody_is_in_for_free(camp: dict[str, Any]) -> None:
    rows = await db.db.query(
        "SELECT price_cents, pay_method, payment_status, waiver_id FROM event_registrations WHERE event_id = $1 AND status = 'confirmed'", [camp["event"]]
    )
    assert not [row for row in rows if row["price_cents"] > 0 and (row["payment_status"] == "none" or row["pay_method"] is None)]
    assert not [row for row in rows if camp["waiver"] and row["waiver_id"] is None]


async def open_sum(api: httpx.AsyncClient, who: dict[str, str], word: str) -> int:
    pending = (await api.get("/v1/money/ledger", headers=who)).json()["pending"]
    return sum(abs(row["amountCents"]) for row in pending if row["title"].startswith("Summer Camp") and word in row["title"])


async def _by_phone(api: httpx.AsyncClient, camp: dict[str, Any]) -> None:
    number = "+14155550999"
    asked = await api.post(
        f"/v1/host/events/{camp['event']}/options/{camp['option']}/phone-invites", headers=keyed(camp["alex"]), json={"phone": number, "name": "Dave"}
    )
    assert asked.is_success, asked.text[:300]
    person = camp["parent"]["userId"]
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [person, number])
    async with db.tx() as t:
        assert await deliver_waiting_events(t, camp["teacher"]["providerId"], person, [asked.json()["inviteId"]]) == 1


async def _waits(api: httpx.AsyncClient, camp: dict[str, Any], way: str) -> None:
    if way == "invited by phone while full":
        await _by_phone(api, camp)
        return
    if way == "free when joining":
        await db.db.query("UPDATE event_options SET price_cents = 0 WHERE id = $1", [camp["option"]])
    joined = await form(api, camp, "dave", "noah", **({"method": "venmo"} if way == "form, a way sent silently" else {}))
    assert joined.json()["registration"]["status"] == "waitlisted", joined.text[:300]
    if way == "free when joining":
        await db.db.query("UPDATE event_options SET price_cents = $2 WHERE id = $1", [camp["option"], PRICE])
    if way == "from an older version, with a way to pay":
        await db.db.query("UPDATE event_registrations SET pay_method = 'venmo', payment_status = 'due' WHERE player_id = $1", [camp["noah"]])


async def opens(api: httpx.AsyncClient, camp: dict[str, Any], off: str, kid: str = "noah") -> str:
    if off == "the coach admits":
        done = await api.post(f"/v1/host/registrations/{(await spot(camp, kid))['id']}/admit", headers=keyed(camp["alex"]), json={})
    elif off == "a spot opens":
        done = await api.post(f"/v1/registrations/{camp['mia_spot']}/cancel", headers=keyed(camp["eve"]), json={})
    else:
        limit = {"options": [{"id": camp["option"], "label": "Whole camp", "priceCents": PRICE, "capacity": 2}]}
        done = await api.patch(f"/v1/host/events/{camp['event']}", headers=keyed(camp["alex"]), json=limit)
    assert done.is_success, done.text[:300]
    return str(done.json().get("message", ""))


WAYS = ["form", "form, a way sent silently", "invited by phone while full", "free when joining", "from an older version, with a way to pay"]
OFFS = ["a spot opens", "the coach admits", "the coach adds a place"]


@pytest.mark.parametrize("off", OFFS)
@pytest.mark.parametrize("way", WAYS)
async def test_a_paid_spot_is_only_booked_with_price_way_to_pay_and_waiver(api: httpx.AsyncClient, database: db.Db, way: str, off: str) -> None:
    camp = await full_camp(api)
    await _waits(api, camp, way)
    before = await spot(camp)
    assert before["status"] == "waitlisted"
    said = await opens(api, camp, off)
    given = await spot(camp)
    assert (given["status"], given["pay_method"], given["payment_status"], given["price_cents"]) == ("invited", None, "none", PRICE)
    assert (given["admitted_at"] is not None, given["waitlisted_at"]) == (off == "the coach admits", before["waitlisted_at"])
    if off == "the coach admits":
        assert re.fullmatch(r"Noah has until .+ to sign up\.", said), said
    await nobody_is_in_for_free(camp)
    [notice] = await db.db.query("SELECT title, body, link FROM notifications WHERE kind = 'event.waitlist_offered'")
    assert notice["title"] == ("Alex made room for you in Summer Camp" if off == "the coach admits" else "A spot opened: Summer Camp")
    assert "$255. Sign up by " in notice["body"] and notice["link"].startswith(f"/r/{given['id']}")
    [card] = [c for c in (await api.get("/v1/todo", headers=camp["dave"])).json()["cards"] if c["kind"] == "event_invite"]
    assert (card["text"], card["actions"][0]["label"]) == ("A spot opened in Summer Camp for Noah.", "Sign up")
    seen = (await api.get(f"/v1/registrations/{given['id']}", headers=camp["dave"])).json()
    assert seen["headline"]["title"] == "A spot opened: take it" and seen["headline"]["body"].startswith("Answer by ")
    [day, *_] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [camp["event"]])
    for wish in ({}, {"dayId": day["id"]}):
        roster = (await api.get(f"/v1/host/events/{camp['event']}/registrations", headers=camp["alex"], params=wish)).json()
        [row] = [r for r in roster["items"] if r["registrationId"] == given["id"]]
        assert re.fullmatch(r"Spot offered until \w{3}, \w{3} \d+, \d+:\d\d [AP]M", row["statusLabel"]), row["statusLabel"]
        assert (row["owedCents"], row["paymentText"], row["canRemind"], row["actions"]["attendance"], row["closed"]) == (0, None, False, False, False)
    marks = (await api.get(f"/v1/host/events/{camp['event']}/days/{day['id']}/attendance", headers=camp["alex"])).json()
    assert given["id"] not in {row["registrationId"] for row in marks["rows"]}
    page = (await api.get(f"/v1/events/{camp['event']}", headers=camp["dave"])).json()
    [choice] = _choices(page, camp["noah"])
    assert (choice["inviteOpen"], choice["eligible"], choice["waitlist"], choice["message"]) == (True, True, False, None)
    assert [o["seatsLeft"] for o in page["options"]] == [0]
    assert (await open_sum(api, camp["alex"], "Noah"), await open_sum(api, camp["dave"], "Noah")) == (0, 0)
    no_waiver = await form(api, camp, "dave", "noah", signed=False, method="venmo")
    assert (no_waiver.status_code, no_waiver.json()["error"]["details"]["reason"]) == (400, "waiver_required")
    no_way = await form(api, camp, "dave", "noah")
    assert (no_way.status_code, no_way.json()["error"]["message"]) == (400, "Choose how you’ll pay.")
    assert await spot(camp) == given
    booked = await form(api, camp, "dave", "noah", method="venmo")
    assert booked.status_code == 201, booked.text[:300]
    now = await spot(camp)
    assert (now["status"], now["pay_method"], now["payment_status"], now["price_cents"], now["waiver_id"]) == (
        "confirmed",
        "venmo",
        "due",
        PRICE,
        camp["waiver"],
    )
    await nobody_is_in_for_free(camp)
    assert (await open_sum(api, camp["alex"], "Noah"), await open_sum(api, camp["dave"], "Noah")) == (PRICE, PRICE)
    again = await form(api, camp, "dave", "noah", method="venmo")
    assert again.json()["registration"]["id"] == given["id"] and await spot(camp) == now


@pytest.mark.parametrize("off", OFFS[:2])
async def test_where_card_is_the_only_way_the_spot_is_offered_and_paid(api: httpx.AsyncClient, database: db.Db, off: str) -> None:
    camp = await full_camp(api, methods=["card"])
    joined = await form(api, camp, "dave", "noah")
    assert joined.json()["registration"]["status"] == "waitlisted", joined.text[:300]
    said = await opens(api, camp, off)
    given = await spot(camp)
    assert (given["status"], given["pay_method"], given["payment_status"], given["price_cents"]) == ("offered", "card", "due", PRICE)
    if off == "the coach admits":
        assert re.fullmatch(r"Noah has until .+ to pay\.", said), said
    seen = (await api.get(f"/v1/registrations/{given['id']}", headers=camp["dave"])).json()
    assert (seen["headline"]["title"], seen["headline"].get("body")) == ("A spot opened: take it", None)
    await pays(api, camp, "dave", given["id"])
    now = await spot(camp)
    assert (now["status"], now["payment_status"], now["waiver_id"]) == ("confirmed", "paid", camp["waiver"])
    counts = await db.db.query(
        "SELECT count(*) FILTER (WHERE status = 'confirmed')::int AS n, count(*) FILTER (WHERE status = 'expired')::int AS lost FROM event_registrations"
        " WHERE event_id = $1",
        [camp["event"]],
    )
    assert (counts[0]["n"], counts[0]["lost"]) == (2 if off == "the coach admits" else 1, 0)
    [charged] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE registration_id = $1 AND status = 'succeeded'", [given["id"]])
    assert charged["n"] == 1


@pytest.mark.parametrize("methods", [["card"], ["cash"], SEVERAL])
async def test_a_changed_waiver_is_agreed_to_before_anything_is_booked(api: httpx.AsyncClient, database: db.Db, methods: list[str]) -> None:
    camp = await full_camp(api, methods=methods)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    old = camp["waiver"]
    new = await new_waiver(api, camp, "Tennis can hurt, and so can clay.")
    assert new != old
    await opens(api, camp, "a spot opens")
    assert (await spot(camp))["status"] == "invited"
    outdated = await form(api, camp, "dave", "noah", waiver=old, method=methods[-1])
    assert (outdated.status_code, outdated.json()["error"]["details"]["reason"]) == (409, "waiver_outdated")
    booked = await form(api, camp, "dave", "noah", method=methods[0])
    assert booked.status_code == 201, booked.text[:300]
    if methods[0] == "card":
        assert (await spot(camp))["status"] == "held"
        await pays(api, camp, "dave", booked.json()["registration"]["id"])
    now = await spot(camp)
    assert (now["status"], now["payment_status"], now["waiver_id"]) == ("confirmed", "paid" if methods[0] == "card" else "due", new)


@pytest.mark.parametrize("off", OFFS[:2])
@pytest.mark.parametrize("waiver", ["agreed", "none", "changed"])
async def test_a_free_spot_is_booked_at_once_unless_a_waiver_is_open(api: httpx.AsyncClient, database: db.Db, waiver: str, off: str) -> None:
    camp = await full_camp(api, methods=[], price=0, waiver=waiver != "none")
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    if waiver == "changed":
        await new_waiver(api, camp, "Tennis can hurt, and so can clay.")
    said = await opens(api, camp, off)
    given = await spot(camp)
    if waiver == "changed":
        assert given["status"] == "invited" and (off != "the coach admits" or said.endswith(" to sign up."))
        [notice] = await db.db.query("SELECT body FROM notifications WHERE kind = 'event.waitlist_offered'")
        assert "$" not in notice["body"] and "Sign up by " in notice["body"]
        assert (await form(api, camp, "dave", "noah")).status_code == 201
        given = await spot(camp)
    assert (given["status"], given["pay_method"], given["payment_status"], given["price_cents"], given["waiver_id"]) == (
        "confirmed",
        None,
        "none",
        0,
        camp["waiver"],
    )
    assert (await open_sum(api, camp["alex"], "Noah"), await open_sum(api, camp["dave"], "Noah")) == (0, 0)


async def test_a_camp_that_became_free_leaves_no_old_price_behind(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api, methods=["card"])
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await db.db.query("UPDATE event_options SET price_cents = 0 WHERE id = $1", [camp["option"]])
    await opens(api, camp, "a spot opens")
    now = await spot(camp)
    assert (now["status"], now["pay_method"], now["payment_status"], now["price_cents"]) == ("confirmed", None, "none", 0)
    assert (await open_sum(api, camp["alex"], "Noah"), await open_sum(api, camp["dave"], "Noah")) == (0, 0)


async def test_a_price_that_went_up_is_shown_before_it_is_owed(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await db.db.query("UPDATE event_options SET price_cents = 31000 WHERE id = $1", [camp["option"]])
    await opens(api, camp, "a spot opens")
    [notice] = await db.db.query("SELECT body FROM notifications WHERE kind = 'event.waitlist_offered'")
    assert "$310. Sign up by " in notice["body"]
    assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
    now = await spot(camp)
    assert (now["status"], now["payment_status"], now["price_cents"]) == ("confirmed", "due", 31000)
    assert (await open_sum(api, camp["alex"], "Noah"), await open_sum(api, camp["dave"], "Noah")) == (31000, 31000)


@pytest.mark.parametrize(("price", "waiver"), [(PRICE, True), (0, True), (0, False)])
async def test_an_ended_invite_nobody_completed_leads_only_through_the_form(api: httpx.AsyncClient, database: db.Db, price: int, waiver: bool) -> None:
    camp = await full_camp(api, methods=SEVERAL if price else [], price=price, waiver=waiver, capacity=3)
    sent = await api.post(f"/v1/host/events/{camp['event']}/options/{camp['option']}/invites", headers=keyed(camp["alex"]), json={"playerId": camp["noah"]})
    assert sent.status_code == 201, sent.text[:300]
    business_at(_iso(datetime.fromisoformat(sent.json()["expiresAt"]) + timedelta(minutes=1)))
    await expire_registration_holds(db.db)
    ended = await spot(camp)
    assert ended["status"] == "expired"
    seen = (await api.get(f"/v1/registrations/{ended['id']}", headers=camp["dave"])).json()
    assert seen["canJoinWaitlist"] is False
    refused = await api.post(f"/v1/registrations/{ended['id']}/join-waitlist", headers=keyed(camp["dave"]))
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "invite_closed")
    assert await spot(camp) == ended
    made = await form(api, camp, "dave", "noah", method="venmo" if price else None)
    assert made.status_code == 201, made.text[:300]
    now = await spot(camp)
    assert (now["status"], now["payment_status"], now["waiver_id"]) == ("confirmed", "due" if price else "none", camp["waiver"])


async def test_two_waiting_children_take_their_spots_together(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api, capacity=2)
    camp["dave"], camp["leo"] = await child(api, camp["alex"], camp["parent"], "Leo Kim")
    gus, max_id = await child(api, camp["alex"], await world.player("Gus Lee"), "Max Lee")
    camp |= {"gus": gus, "max": max_id}
    second = await form(api, camp, "gus", "max", method="cash")
    assert second.json()["registration"]["status"] == "confirmed", second.text[:300]
    for kid in ("noah", "leo"):
        assert (await form(api, camp, "dave", kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    await api.post(f"/v1/registrations/{second.json()['registration']['id']}/cancel", headers=keyed(camp["gus"]), json={})
    assert [(await spot(camp, kid))["status"] for kid in ("noah", "leo")] == ["invited", "invited"]
    both = await form(api, camp, "dave", "noah", "leo", method="venmo")
    assert both.status_code == 201, both.text[:300]
    rows = [await spot(camp, kid) for kid in ("noah", "leo")]
    assert [(r["status"], r["pay_method"], r["payment_status"], r["price_cents"]) for r in rows] == [("confirmed", "venmo", "due", PRICE)] * 2
    assert (await open_sum(api, camp["dave"], ""), await open_sum(api, camp["alex"], "")) == (2 * PRICE, 2 * PRICE)


async def test_a_declined_spot_goes_to_the_next_family_and_nobody_owes(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    gus, max_id = await child(api, camp["alex"], await world.player("Gus Lee"), "Max Lee")
    camp |= {"gus": gus, "max": max_id}
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    assert [(await spot(camp, kid))["status"] for kid in ("noah", "max")] == ["invited", "waitlisted"]
    said_no = await api.post(f"/v1/registrations/{(await spot(camp))['id']}/decline", headers=keyed(camp["dave"]), json={})
    assert said_no.is_success, said_no.text[:300]
    assert [(await spot(camp, kid))["status"] for kid in ("noah", "max")] == ["declined", "invited"]
    assert [await open_sum(api, camp[who], "") for who in ("dave", "gus")] == [0, 0]


async def test_an_opened_spot_stays_in_the_familys_calendar_and_on_the_students_page(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    days = await db.db.query("SELECT starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [camp["event"]])
    window = {"from": world.in_days(8), "to": world.in_days(13)}
    assert len(days) == 3

    async def calendar() -> list[tuple[str, str]]:
        seen = await api.get("/v1/calendar", headers=camp["dave"], params=window)
        assert seen.is_success, seen.text[:300]
        found = [i for i in seen.json()["items"] if i["title"].startswith("Summer Camp")]
        return [(i["status"]["key"], i["status"]["label"].split(" until ")[0]) if i["status"] else ("-", "-") for i in found]

    assert [key for key, _ in await calendar()] == ["waitlisted"] * 3
    await opens(api, camp, "a spot opens")
    assert await calendar() == [("offered", "Spot offered")] * 3
    student = (await api.get(f"/v1/coach/players/{camp['noah']}", headers=camp["alex"])).json()
    assert [row["title"] for row in student["comingUp"]["rows"] if row["title"] == "Summer Camp"] == ["Summer Camp"]
    assert (await form(api, camp, "dave", "noah", method="cash")).status_code == 201
    assert "offered" not in {key for key, _ in await calendar()}


async def test_leaving_the_waitlist_from_an_old_page_says_that_a_spot_opened(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    given = await spot(camp)
    left = await api.post(f"/v1/registrations/{given['id']}/cancel", headers=keyed(camp["dave"]), json={})
    assert (left.status_code, left.json()["error"]["message"]) == (409, "A spot opened for Noah. Sign up or decline it.")
    assert await spot(camp) == given


async def test_the_coach_takes_an_opened_spot_back_and_the_next_family_is_asked(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    gus, max_id = await child(api, camp["alex"], await world.player("Gus Lee"), "Max Lee")
    camp |= {"gus": gus, "max": max_id}
    for who, kid in (("dave", "noah"), ("gus", "max")):
        assert (await form(api, camp, who, kid)).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    given = await spot(camp)
    [row] = [
        r for r in (await api.get(f"/v1/host/events/{camp['event']}/registrations", headers=camp["alex"])).json()["items"] if r["registrationId"] == given["id"]
    ]
    assert (row["actions"]["remove"], row["refundOptions"]) == (True, None)
    taken = await api.post(f"/v1/host/registrations/{given['id']}/remove", headers=keyed(camp["alex"]), json={"refund": "none"})
    assert taken.is_success, taken.text[:300]
    assert [(await spot(camp, kid))["status"] for kid in ("noah", "max")] == ["cancelled", "invited"]
    assert [await open_sum(api, camp[who], "") for who in ("dave", "gus")] == [0, 0]


async def test_a_spot_that_ran_out_says_sign_up_and_a_left_payment_page_says_pay(api: httpx.AsyncClient, database: db.Db) -> None:
    camp = await full_camp(api)
    assert (await form(api, camp, "dave", "noah")).json()["registration"]["status"] == "waitlisted"
    await opens(api, camp, "a spot opens")
    business_at(_iso((await spot(camp))["offer_expires_at"] + timedelta(minutes=1)))
    await expire_registration_holds(db.db)
    told = "SELECT body FROM notifications WHERE kind = 'event.expired' ORDER BY created_at DESC, id LIMIT 1"
    [first] = await db.db.query(told)
    assert first["body"] == "The time to sign up ran out, so the spot went to the next person. Sign up again any time."
    held = await form(api, camp, "dave", "noah", method="card")
    assert held.json()["registration"]["status"] == "held", held.text[:300]
    business_at(_iso((await spot(camp))["hold_expires_at"] + timedelta(minutes=1)))
    await expire_registration_holds(db.db)
    [second] = await db.db.query("SELECT body FROM notifications WHERE kind = 'event.expired' AND link LIKE '/r/' || $1 || '%'", [(await spot(camp))["id"]])
    assert second["body"].startswith("The time to pay ran out, ")
