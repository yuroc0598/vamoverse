import asyncio
from typing import Any

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.old_camp_reports import PRICE, OldCamp, upgrade

CHANGED = "This changed while it was open, so nothing was recorded. Refresh and answer it again."


async def _asks(camp: OldCamp, answer: str = "gotIt", of: str = "") -> list[tuple[str, dict[str, Any]]]:
    rows = (await camp.api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
    return [(a.get("confirm") or "", a["request"]) for r in rows for a in r["actions"] if a["key"] == answer and of in str(a["request"])]


async def _siblings(api: httpx.AsyncClient, *, together: bool = False) -> tuple[OldCamp, str, str]:
    camp = await OldCamp(api).open(kids=2, first_in=20, together=together)
    return camp, *camp.regs


async def _leo_out_and_noah_off_a_day(api: httpx.AsyncClient) -> tuple[OldCamp, str, str]:
    camp, noah, leo = await _siblings(api)
    assert (await camp.post(f"/registrations/{leo}/cancel", {}, camp.dave)).is_success
    await camp.gives_up(noah, camp.days[0])
    return camp, noah, leo


@pytest.mark.parametrize("old_page", [False, True])
@pytest.mark.parametrize("at_once", [False, True])
async def test_got_it_from_two_devices_never_reaches_the_other_child(api: httpx.AsyncClient, old_page: bool, at_once: bool) -> None:
    camp, noah, leo = await _leo_out_and_noah_off_a_day(api)
    [(text, request)] = await _asks(camp)
    assert "(Noah)" in text and text.endswith("Part of it was cancelled, so $75 has to go back next.")
    if old_page:
        request = {**request, "body": {k: v for k, v in request["body"].items() if k != "shown"}}
    answers = await asyncio.gather(camp.say(request), camp.say(request)) if at_once else [await camp.say(request), await camp.say(request)]
    assert sorted(a.json()["message"] for a in answers) == ["Already answered.", "Recorded. Send Dave $75 back by Venmo; it’s on Money."]
    assert (await camp.books(noah), await camp.books(leo)) == (([PRICE], [7500]), ([], []))
    [(text, request)] = await camp.asked()
    assert "Leo’s" in text and text.endswith("The booking was cancelled, so $225 has to go back next.")
    assert (await camp.say(request)).is_success
    assert (await camp.books(noah), await camp.books(leo)) == (([PRICE], [7500]), ([PRICE], [PRICE]))


@pytest.mark.parametrize("old_page", [False, True])
async def test_not_received_sent_twice_says_nothing_about_the_other_child(api: httpx.AsyncClient, old_page: bool) -> None:
    camp, noah, leo = await _leo_out_and_noah_off_a_day(api)
    [(_text, request)] = await _asks(camp, "notReceived")
    if old_page:
        request = {**request, "body": {k: v for k, v in request["body"].items() if k != "shown"}}
    said = [(await camp.say(request)).json()["message"] for _ in range(2)]
    assert said == ["Noted. Dave was told there’s nothing to send back.", "Already answered."]
    assert (await camp.row(noah))["denied"] and not (await camp.row(leo))["denied"]
    assert ["Leo’s" in text for text, _ in await camp.asked()] == [True]


async def test_one_question_for_both_children_is_answered_once(api: httpx.AsyncClient) -> None:
    camp, noah, leo = await _siblings(api, together=True)
    for reg in (noah, leo):
        await camp.gives_up(reg, camp.days[0])
    [(text, request)] = await _asks(camp)
    assert text.startswith("Received $450") and text.endswith("so $150 has to go back next.")
    answers = await asyncio.gather(*(camp.say(request) for _ in range(3)))
    assert {a.status_code for a in answers} == {200}
    assert [await camp.books(reg) for reg in (noah, leo)] == [([PRICE], [7500])] * 2


@pytest.mark.parametrize("answer", ["gotIt", "notReceived"])
@pytest.mark.parametrize("kids", [1, 2])
async def test_a_refund_that_changed_is_asked_again(api: httpx.AsyncClient, answer: str, kids: int) -> None:
    camp = await OldCamp(api).open(kids=kids, first_in=20, together=kids > 1)
    noah = camp.regs[0]
    await camp.gives_up(noah, camp.days[0])
    [(_text, old)] = await _asks(camp, answer, noah)
    await camp.gives_up(noah, camp.days[1])
    before = [await camp.row(reg) for reg in camp.regs]
    refused = await camp.say(old)
    assert (refused.status_code, refused.json()["error"]["message"]) == (409, CHANGED)
    assert [await camp.row(reg) for reg in camp.regs] == before and await camp.books(noah) == ([], [])
    [(text, fresh)] = await _asks(camp, of=noah)
    assert text.endswith("so $150 has to go back next.")
    assert (await camp.say(fresh)).is_success
    assert await camp.books(noah) == ([PRICE], [15000])


@pytest.mark.parametrize("day_first", [False, True])
async def test_a_question_in_to_do_is_asked_again_after_a_closing(api: httpx.AsyncClient, day_first: bool) -> None:
    camp = await OldCamp(api).open()
    [noah] = camp.regs
    if day_first:
        await camp.gives_up(noah, camp.days[0])
    [(_text, old)] = await camp.asked()
    assert (await camp.post(f"/host/registrations/{noah}/remove", {"refund": "policy"})).is_success
    refused = await camp.say(old)
    assert (refused.status_code, refused.json()["error"]["message"]) == (409, CHANGED)
    assert await camp.books(noah) == ([], [])
    [(text, fresh)] = await camp.asked()
    assert text.endswith("The booking was cancelled, so $112.50 has to go back next.")
    assert (await camp.say(fresh)).is_success
    assert await camp.books(noah) == ([PRICE], [11250])


async def test_a_question_for_two_is_asked_again_once_one_child_is_answered(api: httpx.AsyncClient) -> None:
    camp, noah, leo = await _siblings(api, together=True)
    for reg in (noah, leo):
        await camp.gives_up(reg, camp.days[0])
    [(_text, both)] = await _asks(camp)
    assert (await camp.post("/coach/money/claim-answers", {"registrationId": leo, "got": True})).is_success
    refused = await camp.say(both)
    assert (refused.status_code, refused.json()["error"]["message"]) == (409, CHANGED)
    assert (await camp.books(noah), await camp.books(leo)) == (([], []), ([PRICE], [7500]))
    [(text, rest)] = await _asks(camp)
    assert "(Noah)" in text and (await camp.say(rest)).is_success
    assert await camp.books(noah) == ([PRICE], [7500])


@pytest.mark.parametrize("answer", ["gotIt", "notReceived"])
async def test_an_answer_never_counts_for_a_newer_report(api: httpx.AsyncClient, answer: str) -> None:
    camp = await OldCamp(api).open(first_in=20)
    [noah] = camp.regs
    await camp.gives_up(noah, camp.days[0])
    [(_text, old)] = await _asks(camp, answer)
    assert (await camp.post("/coach/money/claim-answers", {"registrationId": noah, "got": False})).is_success
    assert (await camp.post(f"/registrations/{noah}/mark-sent", {"method": "venmo"}, camp.dave)).is_success
    assert (await camp.say(old)).status_code == 409
    assert await camp.books(noah) == ([], []) and (await camp.row(noah))["sent"] == 15000


async def _signup_row(camp: OldCamp, reg: str) -> dict[str, Any]:
    rows = (await camp.api.get(f"/v1/host/events/{camp.event}/registrations", headers=camp.alex)).json()["items"]
    return next(r for r in rows if r["registrationId"] == reg)


async def _marks(camp: OldCamp, row: dict[str, Any]) -> httpx.Response:
    return await camp.post(f"/host/registrations/{row['registrationId']}/mark-paid", {"method": "venmo", "seenCents": row["gotItCents"]})


@pytest.mark.parametrize("asked_before", [False, True])
async def test_sign_ups_never_confirms_the_old_bill(api: httpx.AsyncClient, asked_before: bool) -> None:
    camp = await OldCamp(api).open(first_in=20)
    [noah] = camp.regs
    if asked_before:
        await camp.gives_up(noah, camp.days[2])
    old = await _signup_row(camp, noah)
    await camp.gives_up(noah, camp.days[0])
    now = await _signup_row(camp, noah)
    assert (old["gotItCents"], now["gotItCents"]) == ((15000, 7500) if asked_before else (PRICE, 15000))
    refused = await _marks(camp, old)
    assert (refused.status_code, refused.json()["error"]["details"]) == (409, {"reason": "amount_changed", "amountCents": now["gotItCents"]})
    assert await camp.books(noah) == ([], [])
    assert (await _marks(camp, now)).is_success
    assert await camp.books(noah) == ([PRICE], [PRICE - now["gotItCents"]])


@pytest.mark.parametrize(("first_in", "says"), [(3, "The amount changed to $112.50."), (20, "This is already paid.")], ids=["late", "in time"])
async def test_sign_ups_never_confirms_a_bill_that_was_cancelled(api: httpx.AsyncClient, first_in: int, says: str) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    [noah] = camp.regs
    old = await _signup_row(camp, noah)
    assert (await camp.post(f"/registrations/{noah}/cancel", {}, camp.dave)).is_success
    refused = await _marks(camp, old)
    assert (refused.status_code, refused.json()["error"]["message"]) == (409, says)
    assert await camp.books(noah) == ([], [])


async def _child_page(camp: OldCamp, reg: str) -> dict[str, Any]:
    [child] = await db.db.query("SELECT player_id AS id FROM event_registrations WHERE id = $1", [reg])
    page = (await camp.api.get(f"/v1/coach/clients/{child['id']}", headers=camp.alex)).json()
    return next(r for r in page["notPaid"]["rows"] if r["registrationId"] == reg)


async def test_the_childs_page_never_confirms_another_report(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open(first_in=20)
    [noah] = camp.regs
    first = await _child_page(camp, noah)
    assert (first["amountCents"], first["reportedText"] is not None, len(first["markPaidMethods"]) > 0) == (PRICE, True, True)
    assert (await camp.post("/coach/money/claim-answers", {"registrationId": noah, "got": False})).is_success
    await camp.gives_up(noah, camp.days[0])
    assert (await camp.post(f"/registrations/{noah}/mark-sent", {"method": "zelle"}, camp.dave)).is_success
    refused = await camp.post(f"/host/registrations/{noah}/mark-paid", {"method": "venmo"})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "report_open")
    assert await camp.books(noah) == ([], [])
    now = await _child_page(camp, noah)
    assert (now["amountCents"], now["reportedText"] is not None, now["markPaidMethods"]) == (15000, True, [])
    [(text, request)] = await _asks(camp)
    assert text.startswith("Received $150 from Dave by Zelle") and (await camp.say(request)).is_success
    assert await camp.books(noah) == ([15000], [])


@pytest.mark.parametrize("together", [False, True])
async def test_a_newer_report_replaces_the_open_question(api: httpx.AsyncClient, together: bool) -> None:
    camp = await OldCamp(api).open(kids=2 if together else 1, together=together)
    noah = camp.regs[0]
    await camp.left(noah, 18750, 11250)
    await camp.marked_paid(noah, 18750)
    await upgrade()
    assert (await camp.post(f"/host/registrations/{noah}/mark-not-paid")).is_success
    [(_text, old)] = await camp.asked() if not together else [a for a in await camp.asked() if noah in str(a[1]) or "check" in str(a[1])]
    path = f"/orders/{camp.order}" if together else f"/registrations/{noah}"
    assert (await camp.post(f"{path}/mark-sent", {"method": "zelle"}, camp.dave)).is_success
    assert (await camp.say(old)).status_code == 409
    [(text, request)] = await _asks(camp, of=noah)
    assert text.startswith("Received $412.50 from Dave" if together else "Received $187.50 from Dave by Zelle") and "back" not in text
    assert (await camp.say(request)).is_success
    got, back = await camp.books(noah)
    assert (sum(got), back, (await camp.row(noah))["pay"]) == (18750, [], "paid_external")
    assert [await camp.books(reg) for reg in camp.regs[1:]] == [([PRICE], [])] * (len(camp.regs) - 1)
    assert await camp.asked() == []


async def test_a_question_on_moneys_list_names_its_terms(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    [noah] = camp.regs
    check = await camp.left(noah, 18750, 11250)
    await camp.marked_paid(noah, 18750)
    await upgrade()

    async def listed() -> dict[str, Any]:
        [row] = (await api.get("/v1/coach/money/summary", headers=camp.alex)).json()["claimChecks"]["rows"]
        return row

    old = await listed()
    assert old["id"].startswith(f"{check}.") and "so this adds $37.50" in old["text"]
    assert (await camp.post(f"/host/registrations/{noah}/mark-not-paid")).is_success
    now = await listed()
    assert now["id"] != old["id"] and "adds" not in now["text"]
    for got in (True, False):
        refused = await camp.post(f"/coach/money/checks/{old['id']}/answer", {"got": got})
        assert (refused.status_code, refused.json()["error"]["message"]) == (409, CHANGED)
    before = await camp.books(noah)
    assert (await camp.post(f"/coach/money/checks/{now['id']}/answer", {"got": True})).is_success
    got, back = await camp.books(noah)
    assert (sum(got) - sum(before[0]), back) == (PRICE, [3750])


async def test_a_lessons_answer_waits_for_a_change_that_is_under_way(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    rule = "venmo_handle = 'alexr', safety_status = 'verified', cancel_window_hours = 72, late_cancel_fee_pct = 50"
    await db.db.query(f"UPDATE providers SET {rule} WHERE id = $1", [teacher["providerId"]])
    alex, person = await on_the_phone(teacher), await world.player("Maya Reyes")
    family = await on_the_phone(person)
    group = await world.lesson(teacher, priceCents=9000, methods=["venmo"], audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    booking = (await world.booked(person, session["id"]))["booking"]["id"]
    assert (await api.post(f"/v1/bookings/{booking}/mark-sent", headers=keyed(family), json={"method": "venmo"})).is_success
    assert (await api.post(f"/v1/bookings/{booking}/cancel", headers=keyed(family), json={})).is_success
    cards = (await api.get("/v1/todo", headers=alex)).json()["cards"]
    [request] = [a["request"] for c in cards for a in c["actions"] if a["key"] == "yes"]
    async with db.tx() as t:
        await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [teacher["providerId"]])
        answer = asyncio.create_task(api.request(request["method"], request["path"], headers=keyed(alex), json=request["body"]))
        await asyncio.sleep(0.4)
        assert not answer.done()
        await t.query("UPDATE claim_checks SET back_cents = 9000 WHERE booking_id = $1", [booking])
    refused = await answer
    assert (refused.status_code, refused.json()["error"]["message"]) == (409, CHANGED)
    assert await db.db.query("SELECT 1 FROM outside_receipts WHERE booking_id = $1", [booking]) == []
    cards = (await api.get("/v1/todo", headers=alex)).json()["cards"]
    [request] = [a["request"] for c in cards for a in c["actions"] if a["key"] == "yes"]
    assert "Send Maya $90 back" in (await api.request(request["method"], request["path"], headers=keyed(alex), json=request["body"])).json()["message"]
