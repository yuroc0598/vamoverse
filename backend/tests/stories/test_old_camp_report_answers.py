import asyncio
from typing import Any

import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.old_camp_reports import PRICE, OldCamp, upgrade

DOORS = ["To do", "Sign-ups", "Money", "the person's page"]


async def _through(camp: OldCamp, door: str, reg: str) -> tuple[str, dict[str, Any]]:
    if door == "To do":
        [(text, request)] = await camp.asked()
        return text, request
    path = f"/v1/host/registrations/{reg}/mark-paid"
    if door == "Sign-ups":
        rows = (await camp.api.get(f"/v1/host/events/{camp.event}/registrations", headers=camp.alex)).json()["items"]
        [row] = [r for r in rows if r["registrationId"] == reg]
        return row["markPaidConfirm"], {"method": "POST", "path": path, "body": {"method": "venmo", "seenCents": row["gotItCents"]}}
    if door == "Money":
        rows = (await camp.api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
        [action] = [a for r in rows for a in r["actions"] if a["key"] == "gotIt"]
        return action["confirm"], action["request"]
    [player] = await db.db.query("SELECT player_id FROM event_registrations WHERE id = $1", [reg])
    page = (await camp.api.get(f"/v1/coach/clients/{player['player_id']}", headers=camp.alex)).json()
    [row] = [r for r in page["notPaid"]["rows"] if r["registrationId"] == reg]
    return row["markPaidConfirm"], {"method": "POST", "path": path, "body": {"method": "venmo"}}


@pytest.mark.parametrize("door", DOORS)
@pytest.mark.parametrize("bill,main_wrote,goes_back", [(18750, 11250, "$37.50"), (7500, 45000, "$150"), (14062, 22500, "$84.38")])
async def test_an_old_report_is_recorded_once_and_pays_the_bill(api: httpx.AsyncClient, door: str, bill: int, main_wrote: int, goes_back: str) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, bill, main_wrote)
    await upgrade()
    text, request = await _through(camp, door, reg)
    if door in ("To do", "Money"):
        assert text.startswith("Received $225 from Dave by Venmo") and text.endswith(f"Part of it was cancelled, so {goes_back} has to go back next.")
    yes = await camp.say(request)
    assert yes.is_success, yes.text[:300]
    assert yes.json()["message"] == f"Recorded. Send Dave {goes_back} back by Venmo; it’s on Money."
    paid = await camp.row(reg)
    assert (paid["pay"], paid["price"], paid["balance"], paid["paid"], paid["sent"]) == ("paid_external", bill, None, bill, None)
    assert await camp.books(reg) == ([PRICE], [PRICE - bill])
    await camp.say(request)
    assert (await camp.row(reg), await camp.books(reg)) == (paid, ([PRICE], [PRICE - bill]))
    assert await camp.asked() == []


async def test_a_further_day_counts_on_from_the_right_sum(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await upgrade()
    await camp.gives_up(reg, camp.days[1])
    bill = (await camp.row(reg))["balance"]
    [(text, request)] = await camp.asked()
    assert bill == 14062 and text.endswith("Part of it was cancelled, so $84.38 has to go back next.")
    assert (await camp.say(request)).is_success
    assert await camp.books(reg) == ([PRICE], [PRICE - bill])


async def _withdrawn(api: httpx.AsyncClient, first_in: int, bill: int, main_wrote: int) -> OldCamp:
    camp = await OldCamp(api).open(kind="match", first_in=first_in)
    await camp.left(camp.regs[0], bill, main_wrote, status="withdrawn")
    await db.db.query("UPDATE event_registrations SET sent_back_cents = $2 WHERE id = $1", [camp.regs[0], main_wrote])
    await upgrade()
    return camp


async def test_a_withdrawn_tournament_entry_keeps_its_bill(api: httpx.AsyncClient) -> None:
    camp = await _withdrawn(api, 20, 15000, PRICE)
    reg = camp.regs[0]
    [(text, request)] = await camp.asked()
    assert text.endswith("Part of it was cancelled, so $75 has to go back next.")
    assert (await camp.say(request)).is_success
    assert ((await camp.row(reg))["pay"], await camp.books(reg)) == ("paid_external", ([PRICE], [7500]))
    assert await camp.asked() == []


@pytest.mark.parametrize(
    ("first_in", "bill", "main_wrote", "choice", "back"),
    [
        (20, 15000, 7500, "full", PRICE),
        (20, 15000, 7500, "none", 7500),
        (3, 18750, 11250, "full", PRICE),
        (3, 18750, 11250, "policy", 13125),
        (3, 18750, 11250, "none", 3750),
    ],
)
async def test_removing_a_withdrawn_entry_never_sends_back_more_than_came_in(
    api: httpx.AsyncClient, first_in: int, bill: int, main_wrote: int, choice: str, back: int
) -> None:
    camp = await _withdrawn(api, first_in, bill, main_wrote)
    reg = camp.regs[0]
    rows = (await api.get(f"/v1/host/events/{camp.event}/registrations", headers=camp.alex)).json()["items"]
    offered = next(r["refundOptions"] for r in rows if r["registrationId"] == reg)
    assert [k for k, words in offered.items() if words] == (["full", "none"] if first_in == 20 else ["full", "policy", "none"])
    assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": choice})).is_success
    [(text, request)] = await camp.asked()
    assert text.endswith(f"so {_dollars(back)} has to go back next.")
    said = (await camp.say(request)).json()["message"]
    received, returned = await camp.books(reg)
    assert (received, sum(returned)) == ([PRICE], back) and f"Send Dave {_dollars(back)} back" in said


async def test_a_yes_never_writes_more_than_was_reported(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 15000, 30000, status="cancelled", pay="none", report=False)
    [(text, request)] = await camp.asked()
    assert text.endswith("The booking was cancelled, so $225 has to go back next.")
    assert "Send Dave $225 back" in (await camp.say(request)).json()["message"]
    assert await camp.books(reg) == ([PRICE], [PRICE])


SETTLED = (
    "Received $225 from Dave by Venmo for Noah’s Winter Junior Camp? $187.50 of it is already recorded, so this adds $37.50."
    " Part of it was cancelled, so $37.50 has to go back next."
)


async def _marked_paid(api: httpx.AsyncClient) -> tuple[OldCamp, str, dict[str, Any], list[Any]]:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await camp.marked_paid(reg, 18750)
    await upgrade()
    return camp, reg, await camp.row(reg), await db.db.query("SELECT * FROM outside_receipts WHERE registration_id = $1", [reg])


async def test_a_report_above_the_receipt_only_adds_the_rest(api: httpx.AsyncClient) -> None:
    camp, reg, settled, [first] = await _marked_paid(api)
    [(text, request)] = await camp.asked()
    assert text == SETTLED
    money = (await api.get("/v1/coach/money/summary", headers=camp.alex)).json()["claimChecks"]["rows"]
    assert [r["text"] for r in money] == [
        SETTLED.replace("Received $225 from Dave by Venmo for Noah’s Winter Junior Camp?", "Dave’s $225 by Venmo for Noah’s Winter Junior Camp.")
    ]
    answers = await asyncio.gather(*(camp.say(request) for _ in range(4)))
    assert {a.status_code for a in answers} == {200}
    assert {a.json()["message"] for a in answers} <= {"Recorded. Send Dave $37.50 back by Venmo; it’s on Money.", "Already answered."}
    assert await camp.row(reg) == settled
    assert await camp.books(reg) == ([18750, 3750], [3750])
    [kept] = await db.db.query("SELECT * FROM outside_receipts WHERE id = $1", [first["id"]])
    assert kept == first
    assert await camp.asked() == []


async def test_mark_paid_sent_again_never_answers_the_open_question(api: httpx.AsyncClient) -> None:
    camp, reg, settled, _receipt = await _marked_paid(api)
    for body in ({"method": "venmo"}, {"method": "venmo", "seenCents": 18750}, {"method": "cash"}):
        again = await camp.post(f"/host/registrations/{reg}/mark-paid", body)
        assert (again.status_code, again.json()["error"]["details"]) == (409, {"reason": "nothing_owed"})
    assert (await camp.row(reg), await camp.books(reg)) == (settled, ([18750], []))
    assert [text for text, _ in await camp.asked()] == [SETTLED]


@pytest.mark.parametrize("then", ["nothing", "remove"])
async def test_a_bill_marked_paid_after_a_further_day_leaves_only_the_rest_of_the_report(api: httpx.AsyncClient, then: str) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250, report=False)
    await upgrade()
    await camp.gives_up(reg, camp.days[1])
    bill = (await camp.row(reg))["balance"]
    assert (await camp.post(f"/host/registrations/{reg}/mark-paid", {"method": "venmo", "seenCents": bill})).is_success
    if then == "remove":
        assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": "none"})).is_success
    [(text, request)] = await camp.asked()
    assert f"{_dollars(bill)} of it is already recorded, so this adds {_dollars(PRICE - bill)}." in text
    assert text.endswith(f"so {_dollars(PRICE - bill)} has to go back next.")
    assert (await camp.say(request)).is_success
    assert await camp.books(reg) == ([bill, PRICE - bill], [PRICE - bill])


async def test_a_no_leaves_the_settled_bill_alone(api: httpx.AsyncClient) -> None:
    camp, reg, settled, _receipt = await _marked_paid(api)
    said = await camp.post("/coach/money/claim-answers", {"registrationId": reg, "got": False})
    assert said.json()["message"] == "Noted. Dave was told there’s nothing to send back."
    assert (await camp.row(reg), await camp.books(reg)) == (settled, ([18750], []))
    assert await camp.asked() == []


@pytest.mark.parametrize(("bill", "main_sent_back", "left"), [(15000, 7500, 0), (18750, 11250, 7500), (15000, PRICE, 15000), (7500, 45000, 7500)])
async def test_a_report_answered_on_main_covers_only_what_has_not_gone_back(api: httpx.AsyncClient, bill: int, main_sent_back: int, left: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, bill, main_sent_back)
    await camp.answered(reg, main_sent_back)
    await upgrade()
    told = await db.db.query("SELECT id FROM notifications WHERE user_id = $1", [camp.family])
    [(text, request)] = await camp.asked()
    gone = f"{_dollars(main_sent_back)} is noted to go back"
    assert text.endswith("It’s already recorded, so this adds nothing." + (f" {gone}, so {_dollars(left)} of the bill stays open." if left else ""))
    done = await camp.say(request)
    stays = f"It was already recorded, and {gone}. So {_dollars(left)} of the bill stays open."
    assert done.json()["message"] == (stays if left else "It was already recorded. Nothing else goes back.")
    row = await camp.row(reg)
    assert (row["pay"], row["balance"], row["paid"], row["sent"]) == (("due", left, bill - left, None) if left else ("paid_external", None, bill, None))
    assert (await camp.say(request)).json()["message"] == "Already answered."
    assert await camp.books(reg) == ([PRICE], [main_sent_back]) and await camp.asked() == []
    assert await db.db.query("SELECT id FROM notifications WHERE user_id = $1", [camp.family]) == told


async def test_a_refund_that_was_sent_is_not_called_open(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await camp.answered(reg, 11250)
    await upgrade()
    [(_text, old)] = await camp.asked()
    await db.db.query("UPDATE refunds_due SET sent_at = now() WHERE registration_id = $1", [reg])
    assert (await camp.say(old)).status_code == 409
    [(text, request)] = await camp.asked()
    assert text.endswith("$112.50 has gone back, so $75 of the bill stays open.")
    assert "$112.50 has gone back. So $75 of the bill stays open." in (await camp.say(request)).json()["message"]
    assert await camp.books(reg) == ([PRICE], [11250])


STEPS = ("day", "off", "rain", "family", "move", "full", "policy", "none", "camp off")


def _right(step: str, first_in: int) -> int:
    if step in ("day", "none") or (step in ("family", "policy") and first_in < 7):
        return {"day": 15000 if first_in >= 7 else 11250, "none": 7500}.get(step, 15000)
    return 15000 if step in ("off", "rain") else PRICE


async def _offered(camp: OldCamp, reg: str) -> dict[str, str] | None:
    rows = (await camp.api.get(f"/v1/host/events/{camp.event}/registrations", headers=camp.alex)).json()["items"]
    return next(r["refundOptions"] for r in rows if r["registrationId"] == reg)


async def _step(camp: OldCamp, reg: str, step: str) -> None:
    covered = (
        "SELECT d.id FROM event_registrations r JOIN event_days d ON d.id = ANY(r.day_ids) WHERE r.id = $1 AND d.status = 'scheduled' ORDER BY d.starts_at"
    )
    day = (await db.db.query(covered, [reg]))[0]["id"]
    if step == "day":
        await camp.gives_up(reg, day)
        return
    if step == "off":
        look = await camp.post(f"/host/registrations/{reg}/days/takeoff-preview", {"dayIds": [day]})
        done = await camp.post(f"/host/registrations/{reg}/days/takeoff", {"dayIds": [day], "version": look.json()["version"], "reasonKey": "sick"})
    elif step == "rain":
        done = await camp.post(f"/host/events/{camp.event}/days/{day}/cancel", {"reason": "Rain"})
    elif step == "move":
        choice = {"refund": "full"} if await _offered(camp, reg) else {}
        done = await camp.post(f"/host/registrations/{reg}/move", {"toOptionId": camp.other, **choice})
    else:
        await _closes(camp, reg, step)
        return
    assert done.is_success, done.text[:300]


@pytest.mark.parametrize("door", ["to do", "money", "sign-ups", "child", "nobody"])
@pytest.mark.parametrize("step", STEPS)
@pytest.mark.parametrize(("sent_back", "first_in"), [(PRICE, 3), (PRICE, 20), (11250, 3), (11250, 20)])
async def test_what_main_gave_back_too_much_is_never_given_back_again(api: httpx.AsyncClient, door: str, step: str, sent_back: int, first_in: int) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    reg = camp.regs[0]
    await camp.left(reg, 15000, sent_back)
    await camp.answered(reg, sent_back)
    await upgrade()
    left = 15000 - (PRICE - sent_back)
    if door == "to do":
        assert (await camp.say((await camp.asked())[0][1])).is_success
    elif door == "money":
        rows = (await api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
        [yes] = [a["request"] for r in rows for a in r["actions"] if a["key"] == "gotIt" and reg in str(a["request"])]
        assert (await camp.say(yes)).is_success
    elif door != "nobody":
        for _ in range(2):
            no = await camp.post(f"/host/registrations/{reg}/mark-paid", {"method": "venmo", **({"seenCents": 15000} if door == "sign-ups" else {})})
            stays = f"{_dollars(sent_back)} is noted to go back. So {_dollars(left)} of the bill stays open. Answer it on Money."
            assert (no.status_code, no.json()["error"]["message"]) == (409, f"This payment is already recorded, and {stays}")
    assert await camp.books(reg) == ([PRICE], [sent_back])
    offered = await _offered(camp, reg)
    assert (offered is None) == (sent_back == PRICE)
    assert offered is None or offered["full"].startswith("Full refund: $112.50 ")
    await _step(camp, reg, step)
    for _text, request in await camp.asked():
        assert (await camp.say(request)).is_success
    got, gone = await camp.books(reg)
    by_what_is_left = sent_back == 11250 and step == "policy" and first_in == 3 and door in ("to do", "money")
    assert (got, sum(gone)) == ([PRICE], 16875 if by_what_is_left else max(sent_back, _right(step, first_in)))


@pytest.mark.parametrize("step", STEPS)
@pytest.mark.parametrize(("back", "first_in"), [(PRICE, 3), (PRICE, 20), (11250, 3), (11250, 20), (15000, 3), (15000, 20)])
async def test_a_bill_main_called_paid_gives_back_only_what_is_left(api: httpx.AsyncClient, step: str, back: int, first_in: int) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    reg = camp.regs[0]
    await camp.left(reg, 15000, back)
    await camp.answered(reg, back)
    await db.db.query(
        "UPDATE event_registrations SET payment_status = 'paid_external', paid_external_cents = 15000, balance_due_cents = NULL, paid_external_at = now(),"
        " sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0 WHERE id = $1",
        [reg],
    )
    await upgrade()
    offered = await _offered(camp, reg)
    assert (offered is None) == (back == PRICE)
    assert offered is None or offered["full"].startswith(f"Full refund: {_dollars(PRICE - back)} ")
    await _step(camp, reg, step)
    got, gone = await camp.books(reg)
    assert (got, sum(gone)) == ([PRICE], max(back, _right(step, first_in)))


async def test_a_reversed_payment_is_no_money_in_hand(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open(first_in=20)
    reg = camp.regs[0]
    assert (await camp.post(f"/host/registrations/{reg}/mark-paid", {"method": "cash", "seenCents": PRICE})).is_success
    assert (await camp.post(f"/host/registrations/{reg}/mark-not-paid")).is_success
    assert (await camp.post(f"/host/registrations/{reg}/mark-paid", {"method": "venmo", "seenCents": PRICE})).is_success
    await camp.gives_up(reg, camp.days[0])
    assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": "full"})).is_success
    got, gone = await camp.books(reg)
    assert (sum(got), sum(gone)) == (PRICE, PRICE)


async def _card_page(camp: OldCamp, reg: str) -> str:
    await db.db.query("UPDATE providers SET stripe_account_id = 'acct_test', charges_enabled = true WHERE id = $1", [camp.provider])
    await db.db.query("UPDATE events SET pay_methods = array_append(array_remove(pay_methods, 'card'), 'card') WHERE id = $1", [camp.event])
    link = await camp.post(f"/registrations/{reg}/pay-balance", {}, camp.dave)
    assert link.is_success, link.text[:300]
    return link.json()["checkoutUrl"].partition("id=")[2].partition("&")[0]


async def _page_state(payment: str) -> str:
    return (await db.db.query("SELECT status FROM payments WHERE id = $1", [payment]))[0]["status"]


async def test_card_money_paid_later_goes_back_to_the_card(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open(first_in=20)
    reg = camp.regs[0]
    await camp.left(reg, 15000, PRICE)
    await camp.answered(reg, PRICE)
    await upgrade()
    [(_text, yes)] = await camp.asked()
    assert (await camp.say(yes)).is_success
    payment = await _card_page(camp, reg)
    assert (await camp.say(yes)).json()["message"] == "Already answered." and await _page_state(payment) == "pending"
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})).is_success
    assert (await camp.row(reg))["pay"] == "paid"
    await camp.gives_up(reg, camp.days[1])
    [card] = await db.db.query("SELECT amount_cents AS paid, refund_requested_cents AS back FROM payments WHERE registration_id = $1", [reg])
    assert (card["paid"], card["back"]) == (15000, 7500)
    assert await camp.books(reg) == ([PRICE], [PRICE])


async def _yeses(camp: OldCamp, page: str) -> list[dict[str, Any]]:
    if page == "to do":
        return [request for _text, request in await camp.asked()]
    rows = (await camp.api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
    return [a["request"] for r in rows for a in r["actions"] if a["key"] == "gotIt"]


@pytest.mark.parametrize("kind", ["camp", "match"])
@pytest.mark.parametrize("ends", ["rain", "rain, the last date", "off", "family", "withdrawn"])
@pytest.mark.parametrize("first_in", [3, 20])
async def test_a_question_without_a_report_follows_every_day_that_goes(api: httpx.AsyncClient, kind: str, ends: str, first_in: int) -> None:
    camp = await OldCamp(api).open(kind=kind, first_in=first_in)
    reg = camp.regs[0]
    await camp.gives_up(reg, camp.days[0])
    await db.db.query("UPDATE event_registrations SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0 WHERE id = $1", [reg])
    await upgrade()
    fee = 3750 if first_in == 3 else 0
    [(text, old)] = await camp.asked()
    assert text.endswith(f"so {_dollars(7500 - fee)} has to go back next.")
    if ends == "withdrawn":
        await _step(camp, reg, "rain")
        await db.db.query("UPDATE event_registrations SET status = 'withdrawn' WHERE id = $1", [reg])
        back = 15000 - fee
    else:
        if ends == "rain, the last date":
            assert (await camp.post(f"/host/events/{camp.event}/days/{camp.days[0]}/cancel", {"reason": "Rain"})).is_success
        for _ in range(2):
            await _step(camp, reg, {"off": "off", "family": "day"}.get(ends, "rain"))
        back = {"off": PRICE, "family": PRICE - 3 * fee}.get(ends, PRICE - fee)
        row = await camp.row(reg)
        assert row["status"] == ("confirmed" if ends == "rain, the last date" else "cancelled" if ends != "family" or not fee else "late_cancelled")
    [(text, yes)] = await camp.asked()
    assert f"so {_dollars(back)} has to go back next." in text, text
    assert (await camp.say(old)).status_code == 409
    assert (await camp.say(yes)).json()["message"] == f"Recorded. Send Dave {_dollars(back)} back by Venmo; it’s on Money."
    got, gone = await camp.books(reg)
    assert (got, sum(gone)) == ([PRICE], back)


async def _noes(camp: OldCamp, page: str) -> list[dict[str, Any]]:
    if page == "to do":
        cards = (await camp.api.get("/v1/todo", headers=camp.alex)).json()["cards"]
        return [a["request"] for c in cards if c["kind"] == "claim_check" for a in c["actions"] if a["key"] == "no"]
    rows = (await camp.api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
    return [a["request"] for r in rows for a in r["actions"] if a["key"] == "notReceived"]


async def _all(camp: OldCamp) -> list[Any]:
    told = await db.db.query("SELECT id, body FROM notifications WHERE user_id = $1 ORDER BY id", [camp.family])
    checks = await db.db.query("SELECT back_cents, answered_at, got FROM claim_checks WHERE registration_id = ANY($1) ORDER BY id", [camp.regs])
    return [told, checks, *[(await camp.books(reg), await camp.row(reg)) for reg in camp.regs]]


NO = "This payment is already recorded, so it can only be confirmed."


@pytest.mark.parametrize("sent_back", [7500, 11250, PRICE])
async def test_not_received_is_refused_for_a_recorded_report(api: httpx.AsyncClient, sent_back: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 15000, sent_back)
    await camp.answered(reg, sent_back)
    await upgrade()
    left, before = sent_back - 7500, await _all(camp)
    [(_text, yes)] = await camp.asked()
    noes = await _noes(camp, "money") or [
        {"method": "POST", "path": "/v1/coach/money/claim-answers", "body": {"registrationId": reg, "got": False, "shown": yes["body"]["shown"]}}
    ]
    for no in [*noes, *noes]:
        said = await camp.say(no)
        stays = f" {_dollars(sent_back)} is noted to go back, so {_dollars(left)} of the bill stays open." if left else ""
        assert (said.status_code, said.json()["error"]["message"]) == (409, NO + stays)
    assert await _all(camp) == before
    assert (await camp.say(yes)).is_success
    after = await _all(camp)
    assert after[0] == before[0] and after[2][0] == ([PRICE], [sent_back])
    assert (await camp.say(noes[0])).json()["message"] == "Already answered." and await _all(camp) == after
    if left:
        page = await _card_page(camp, reg)
        assert (await db.db.query("SELECT amount_cents AS cents FROM payments WHERE id = $1", [page]))[0]["cents"] == left


async def test_a_no_for_two_children_only_denies_what_is_not_recorded(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open(kids=2, together=True)
    noah = camp.regs[0]
    await camp.left(noah, 15000, 11250)
    await camp.answered(noah, 11250)
    await upgrade()
    before = await _all(camp)
    [(_text, yes)] = await camp.asked()
    no = {"method": "POST", "path": "/v1/coach/money/claim-answers", "body": {"orderId": camp.order, "got": False, "shown": yes["body"]["shown"]}}
    assert (await camp.say(no)).json()["message"] == "Noted. Dave was told there’s nothing to send back."
    after = await _all(camp)
    assert after[2] == before[2] and after[3] == (([], []), {**before[3][1], "sent": None, "denied": True})
    [new] = [r["body"] for r in after[0] if r not in before[0]]
    assert new == "Alex didn’t get your $225, so there’s nothing to send back. If you did send it, message Alex."
    assert (await camp.say(no)).status_code == 409 and await _all(camp) == after
    [(text, rest)] = await camp.asked()
    assert "$112.50 is noted to go back, so $37.50 of the bill stays open." in text
    assert (await camp.say(rest)).is_success
    row = await camp.row(noah)
    assert (row["pay"], row["balance"], await camp.books(noah)) == ("due", 3750, ([PRICE], [11250]))


async def test_a_no_never_writes_the_refund_that_is_still_missing(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await camp.answered(reg, 11250)
    await upgrade()
    assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": "policy"})).is_success
    before = await _all(camp)
    [no] = await _noes(camp, "money") + await _noes(camp, "to do")
    for _ in range(2):
        said = await camp.say(no)
        assert (said.status_code, said.json()["error"]["message"]) == (409, NO)
    assert await _all(camp) == before
    [(text, yes)] = await camp.asked()
    assert text.endswith("so $18.75 has to go back next.") and (await camp.say(yes)).is_success
    assert await camp.books(reg) == ([PRICE], [11250, 1875])


async def test_a_no_for_a_partly_recorded_report_names_only_the_rest(api: httpx.AsyncClient) -> None:
    camp, reg, settled, _receipt = await _marked_paid(api)
    before = await _all(camp)
    [no] = await _noes(camp, "to do")
    assert (await camp.say(no)).is_success
    after = await _all(camp)
    [new] = [r["body"] for r in after[0] if r not in before[0]]
    says = "Alex didn’t get your $37.50, so there’s nothing to send back. If you did send it, message Alex."
    assert new == says and await camp.row(reg) == settled and await camp.books(reg) == ([18750], [])
    page = (await api.get(f"/v1/registrations/{reg}", headers=camp.dave)).json()
    assert page["claimState"]["text"] == says
    assert (await camp.say(no)).json()["message"] == "Already answered." and await _all(camp) == after


async def test_sign_ups_name_the_reason_after_another_day_too(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await camp.answered(reg, 11250)
    await db.db.query("UPDATE refunds_due SET sent_at = now() WHERE registration_id = $1", [reg])
    await upgrade()
    await camp.gives_up(reg, camp.days[1])
    owed = (await camp.row(reg))["balance"]
    assert owed == 14062
    for seen in (owed, 11250):
        no = await camp.post(f"/host/registrations/{reg}/mark-paid", {"method": "venmo", "seenCents": seen})
        stays = "$112.50 has gone back. So $28.12 of the bill stays open. Answer it on Money."
        assert (no.status_code, no.json()["error"]["message"]) == (409, f"This payment is already recorded, and {stays}")


@pytest.mark.parametrize("page", ["to do", "money"])
@pytest.mark.parametrize("sent_back", [7500, 11250, PRICE])
async def test_two_children_on_a_bill_are_answered_once(api: httpx.AsyncClient, page: str, sent_back: int) -> None:
    camp = await OldCamp(api).open(kids=2, together=True)
    noah, leo = camp.regs
    await camp.left(noah, 15000, sent_back)
    await camp.answered(noah, sent_back)
    await upgrade()
    sent = await db.db.query("SELECT id, sent_at AS at, sent_method AS way, sent_cents AS cents FROM event_registrations WHERE id = ANY($1)", [camp.regs])
    reported = "UPDATE event_registrations SET sent_at = $2, sent_method = $3, sent_cents = $4 WHERE id = $1"
    for row in sent:
        await db.db.query(reported, [row["id"], None, None, None])
    older = await _card_page(camp, leo)
    for row in sent:
        await db.db.query(reported, [row["id"], row["at"], row["way"], row["cents"]])
    asked = await _yeses(camp, page)
    for request in asked:
        done = await camp.say(request)
        assert done.is_success, done.text[:300]
    left = sent_back - 7500
    now = {reg: (await camp.books(reg), await camp.row(reg)) for reg in camp.regs}
    assert now[noah][0] == ([PRICE], [sent_back]) and (now[noah][1]["pay"], now[noah][1]["balance"]) == (("due", left) if left else ("paid_external", None))
    assert now[leo][0] == ([PRICE], []) and now[leo][1]["pay"] == "paid_external"
    assert await _page_state(older) == "canceled"
    newer = await _card_page(camp, noah) if left else None
    for request in asked:
        again = await camp.say(request)
        assert again.is_success or again.json()["error"]["message"] == "This is already paid."
    assert {reg: (await camp.books(reg), await camp.row(reg)) for reg in camp.regs} == now
    assert newer is None or await _page_state(newer) == "pending"


@pytest.mark.parametrize("closing,back", [("full", PRICE), ("policy", 13125), ("none", 11250)])
async def test_a_report_answered_on_main_then_closed_sends_only_what_is_missing(api: httpx.AsyncClient, closing: str, back: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250)
    await camp.answered(reg, 11250)
    await upgrade()
    assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": closing})).is_success
    [(text, request)] = await camp.asked()
    assert ("go back next" in text) == (back > 11250) and (back == 11250 or text.endswith(f"so {_dollars(back - 11250)} has to go back next."))
    assert (await camp.say(request)).is_success
    assert await camp.books(reg) == ([PRICE], [11250, back - 11250] if back > 11250 else [11250])


@pytest.mark.parametrize("sent_back,left", [(11250, 11250), (PRICE, 0), (45000, 0)])
async def test_a_second_question_for_the_same_money_only_sends_what_is_missing(api: httpx.AsyncClient, sent_back: int, left: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, sent_back)
    await camp.answered(reg, sent_back)
    await camp.left(reg, 18750, PRICE, status="cancelled", pay="none", report=False)
    await camp.notice(f"event.removed:{reg}", "Alex will check that your $225 arrived, then send $225 back.")
    await upgrade()
    [(text, request)] = await camp.asked()
    assert "It’s already recorded, so this adds nothing." in text
    assert ("$112.50 has to go back next." in text) == bool(left) and ("go back next" in text) == bool(left)
    closed = await camp.row(reg)
    said = "Recorded. Send Dave $112.50 back by Venmo; it’s on Money." if left else "It was already recorded. Nothing else goes back."
    assert (await camp.say(request)).json()["message"] == said
    assert (await camp.row(reg), await camp.books(reg)) == (closed, ([PRICE], [sent_back, left] if left else [sent_back]))


@pytest.mark.parametrize("before", [[], ["a day"]])
@pytest.mark.parametrize("refund,first_in", [("policy", 3), ("none", 3), ("none", 20), ("full", 3), ("policy", 20)])
@pytest.mark.parametrize("closing", ["move", "remove"])
async def test_question_answer_and_books_agree_after_a_closing(api: httpx.AsyncClient, before: list[str], refund: str, first_in: int, closing: str) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    reg = camp.regs[0]
    kept_day = 0
    if before:
        await camp.gives_up(reg, camp.days[0])
        kept_day = PRICE - (await camp.row(reg))["balance"]
    body = {"refund": refund, **({"toOptionId": camp.other} if closing == "move" else {})}
    assert (await camp.post(f"/host/registrations/{reg}/{closing}", body)).is_success
    full = refund == "full" or (refund == "policy" and first_in == 20)
    back = PRICE if full else PRICE // 2 if refund == "policy" else kept_day
    asked = [(t, r) for t, r in await camp.asked() if "$225" in t]
    [(text, request)] = asked
    ledger = (await api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
    money = [a["confirm"] for r in ledger for a in r["actions"] if a["key"] == "gotIt" and "$225" in a["confirm"]]
    said = f"so {_dollars(back)} has to go back next." if back else "?"
    assert text.endswith(said) and all(t.endswith(said) for t in money)
    yes = await camp.say(request)
    assert yes.is_success, yes.text[:300]
    assert yes.json()["message"] == (
        f"Recorded. Send Dave {_dollars(back)} back by Venmo; it’s on Money." if back else "Recorded. Nothing goes back under your policy."
    )
    assert await camp.books(reg) == ([PRICE], [back] if back else [])


def _dollars(cents: int) -> str:
    return f"${cents // 100}" if cents % 100 == 0 else f"${cents / 100:.2f}"


@pytest.mark.parametrize("first,second,back", [("none", "policy", 11250), ("none", "none", 0), ("full", "none", PRICE), (None, "none", 0)])
async def test_siblings_on_a_bill_name_only_what_really_goes_back(api: httpx.AsyncClient, first: str | None, second: str, back: int) -> None:
    camp = await OldCamp(api).open(kids=2, together=True)
    noah, leo = camp.regs
    for reg, refund in ((noah, first), (leo, second)):
        if refund:
            assert (await camp.post(f"/host/registrations/{reg}/remove", {"refund": refund})).is_success
    asked = await camp.asked()
    ledger = (await api.get("/v1/money/ledger", headers=camp.alex)).json()["pending"]
    money = [a["confirm"] for r in ledger for a in r["actions"] if a["key"] == "gotIt"]
    for texts in ([text for text, _ in asked], money):
        named = [text.split("so ")[1].split(" has to go back next.")[0] for text in texts if "go back next" in text]
        assert texts and named == ([_dollars(back)] if back else [])
    for _text, request in asked:
        assert (await camp.say(request)).is_success
    books = [await camp.books(noah), await camp.books(leo)]
    assert [got for got, _ in books] == [[PRICE], [PRICE]] and sum(sum(gone) for _, gone in books) == back
    assert await camp.asked() == []


UNSURE = "The booking ended while nothing counted as paid, so the app can’t say how much goes back. Check with Dave."


async def _closes(camp: OldCamp, reg: str, closing: str) -> None:
    if closing == "camp off":
        done = await camp.post(f"/host/events/{camp.event}/cancel", {"reason": "Rain"})
    elif closing == "family":
        done = await camp.post(f"/registrations/{reg}/cancel", {}, camp.dave)
    elif closing == "move":
        done = await camp.post(f"/host/registrations/{reg}/move", {"toOptionId": camp.other})
    else:
        done = await camp.post(f"/host/registrations/{reg}/remove", {"refund": closing})
    assert done.is_success, done.text[:300]


@pytest.mark.parametrize("state", ["not paid", "waived"])
@pytest.mark.parametrize(("closing", "first_in"), [("full", 3), ("camp off", 3), ("family", 20)])
async def test_a_closing_that_gives_everything_back_names_it(api: httpx.AsyncClient, state: str, closing: str, first_in: int) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250, pay="waived" if state == "waived" else "due", report=False)
    await upgrade()
    await _closes(camp, reg, closing)
    [(text, request)] = await camp.asked()
    assert text.endswith("The booking was cancelled, so $225 has to go back next.")
    assert (await camp.say(request)).is_success
    received, returned = await camp.books(reg)
    assert (received, sum(returned)) == ([PRICE], PRICE)


@pytest.mark.parametrize("state", ["not paid", "waived"])
@pytest.mark.parametrize("first_in", [3, 20])
@pytest.mark.parametrize("closing", ["policy", "none", "move"])
async def test_nobody_was_asked_about_a_refund_so_none_is_written(api: httpx.AsyncClient, state: str, first_in: int, closing: str) -> None:
    camp = await OldCamp(api).open(first_in=first_in)
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250, pay="waived" if state == "waived" else "due", report=False)
    await upgrade()
    [(_text, old)] = await camp.asked()
    await _closes(camp, reg, closing)
    assert (await camp.say(old)).status_code == 409
    [(text, request)] = await camp.asked()
    assert text == f"Received $225 from Dave by Venmo for Noah’s Winter Junior Camp? {UNSURE}"
    listed = (await api.get("/v1/coach/money/summary", headers=camp.alex)).json()["claimChecks"]["rows"]
    assert [row["text"].endswith(UNSURE) for row in listed] == [True]
    done = await camp.say(request)
    assert done.json()["message"] == "Recorded. The app can’t say how much goes back, so check with Dave."
    assert await camp.books(reg) == ([PRICE], [])
    assert (await camp.say(request)).json()["message"] == "Already answered."
    assert await camp.books(reg) == ([PRICE], []) and await camp.asked() == []


async def test_a_late_cancel_after_not_paid_keeps_the_late_fee_the_family_read(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250, report=False)
    await upgrade()
    [quote] = (await api.get(f"/v1/registrations/{reg}", headers=camp.dave)).json()["cancelQuote"]["players"]
    assert [(line["shareCents"], line["feeCents"]) for line in quote["feeLines"]] == [(9375, 4687)] * 2
    assert quote["money"]["lateFeeCents"] == quote["money"]["remainingBillCents"] == 9374
    await _closes(camp, reg, "family")
    assert (await camp.row(reg))["price"] == 9374
    [(text, request)] = await camp.asked()
    assert text.endswith("Part of it was cancelled, so $131.26 has to go back next.")
    assert (await camp.say(request)).is_success
    assert ((await camp.row(reg))["pay"], await camp.books(reg)) == ("paid_external", ([PRICE], [PRICE - 9374]))


async def test_what_main_closed_without_a_word_about_money_is_not_guessed(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 11250, status="cancelled", pay="none", report=False)
    await camp.notice(f"event.signup_cancelled:{reg}:family", "Cancel for free.")
    await upgrade()
    [(text, request)] = await camp.asked()
    assert text.endswith(UNSURE)
    assert (await camp.say(request)).is_success
    assert await camp.books(reg) == ([PRICE], [])


async def test_money_recorded_before_the_report_is_no_part_of_it(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await db.db.query(
        "INSERT INTO outside_receipts (id, provider_id, registration_id, amount_cents, method, received_at, created_at)"
        " VALUES ('orc_before', $1, $2, 7500, 'venmo', now() - interval '1 day', now() - interval '1 day')",
        [camp.provider, reg],
    )
    await db.db.query("UPDATE event_registrations SET paid_external_cents = 7500, balance_due_cents = 15000, sent_cents = 15000 WHERE id = $1", [reg])
    [(text, request)] = await camp.asked()
    assert text.startswith("Received $150") and "recorded" not in text
    assert (await camp.say(request)).is_success
    assert await camp.books(reg) == ([7500, 15000], [])
    paid = await camp.row(reg)
    assert (paid["pay"], paid["paid"], paid["balance"]) == ("paid_external", PRICE, None)


async def test_a_report_below_the_bill_and_an_old_page_are_still_refused(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    await camp.left(reg, 18750, 3750)
    old = {"method": "venmo", "seenCents": 15000}
    stale = await camp.post(f"/host/registrations/{reg}/mark-paid", old)
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "amount_changed")
    await db.db.query("UPDATE claim_checks SET back_cents = 11250 WHERE registration_id = $1", [reg])
    short = await api.post("/v1/coach/money/claim-answers", headers=keyed(camp.alex), json={"registrationId": reg, "got": True})
    assert (short.status_code, short.json()["error"]["details"]) == (409, {"reason": "amount_changed", "amountCents": 18750})
    row = await camp.row(reg)
    assert (row["pay"], row["balance"], row["sent"], await camp.books(reg)) == ("due", 18750, PRICE, ([], []))
