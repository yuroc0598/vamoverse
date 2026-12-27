import re

import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _day_ids, _family, _in, _order_signup

PRICE = 15000
ORDERS = {"day by day": ["0", "1"], "the other way round": ["1", "0"], "a day, then the rest": ["0", "all"], "at once": ["all"]}


async def _ok(answer: httpx.Response) -> httpx.Response:
    assert answer.is_success, answer.text[:300]
    return answer


async def _world(api: httpx.AsyncClient, paid: str, late_pct: int = 50, first_in: int = 5) -> dict:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, first_in, first_in + 3, late_pct=late_pct, methods=["card", "venmo"])
    noah, leo = await _order_signup(api, parent, event_id, option_id, noah_id, leo_id, method="venmo")
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations")
    bill = f"/v1/orders/{order['id']}"
    if paid == "reported":
        await _ok(await api.post(f"{bill}/mark-sent", headers=keyed(parent), json={"method": "venmo"}))
    if paid == "received":
        await _ok(await api.post(f"{bill}/mark-paid", headers=keyed(coach), json={"method": "venmo", "seenCents": 2 * PRICE}))
    if paid == "card":
        opened = await _ok(await api.post(f"{bill}/pay-by-card", headers=keyed(parent), json={}))
        payment = re.search(r"id=(pay_[0-9a-f]+)", opened.text)
        assert payment
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment.group(1)})
    days = await _day_ids(event_id)
    return {"coach": coach, "parent": parent, "event": event_id, "days": days, "ids": {"noah": noah_id, "leo": leo_id}, "noah": noah, "leo": leo, "bill": bill}


async def _back(reg_id: str) -> int:
    [row] = await db.db.query(
        "SELECT COALESCE((SELECT sum(amount_cents) FROM refunds_due WHERE registration_id = $1), 0)::int"
        " + COALESCE((SELECT sum(refund_requested_cents) FROM payments WHERE registration_id = $1), 0)::int"
        " + COALESCE((SELECT sum(back_cents) FROM claim_checks WHERE registration_id = $1), 0)::int"
        " + (SELECT CASE WHEN payment_status = 'due' AND sent_at IS NULL THEN $2 - COALESCE(balance_due_cents, price_cents) ELSE 0 END"
        " FROM event_registrations WHERE id = $1) AS cents",
        [reg_id, PRICE],
    )
    return row["cents"]


async def _cancel(api: httpx.AsyncClient, at: dict, step: str, child: str = "leo") -> int:
    whole = step == "all"
    path = "/v1/registrations/cancel" if whole else "/v1/registrations/days/cancel"
    what = {"playerIds": [at["ids"][child]], **({"eventId": at["event"]} if whole else {"dayId": at["days"][int(step)]})}
    asked = (await _ok(await api.post(f"{path}-preview", headers=keyed(at["parent"]), json=what))).json()
    await _ok(await api.post(path, headers=keyed(at["parent"]), json={**what, "version": asked["version"], "reasonKey": "sick"}))
    [player] = asked["players"]
    return sum(line["priceCents"] for line in player["money"]["back"]["lines"])


async def _questions(api: httpx.AsyncClient, coach: dict) -> list[tuple[str, dict]]:
    ledger = (await api.get("/v1/money/ledger", headers=coach)).json()
    todo = (await api.get("/v1/todo", headers=coach)).json()
    found = [(a["confirm"], a["request"]) for row in ledger["pending"] for a in row["actions"] if a["key"] == "gotIt"]
    claims = [card for card in todo["cards"] if card["kind"].startswith("claim")]
    return found + [(a["confirm"]["text"], a["request"]) for card in claims for a in card["actions"] if a["key"] == "yes"]


async def _yes(api: httpx.AsyncClient, coach: dict, request: dict, **other: object) -> httpx.Response:
    return await api.request(request["method"], request["path"], headers=keyed(coach), json={**request["body"], **other})


async def _received() -> list[int]:
    return [r["cents"] for r in await db.db.query("SELECT amount_cents AS cents FROM outside_receipts ORDER BY created_at, id")]


@pytest.mark.parametrize("late_pct", [25, 50])
@pytest.mark.parametrize("paid", ["open", "reported", "received", "card"])
@pytest.mark.parametrize("order", ORDERS)
async def test_a_late_fee_is_kept_once_in_every_order(api: httpx.AsyncClient, database: db.Db, order: str, paid: str, late_pct: int) -> None:
    at = await _world(api, paid, late_pct)
    came = 0
    for step in ORDERS[order]:
        named = await _cancel(api, at, step)
        now = await _back(at["leo"])
        assert named == now - came, f"{step}: the question said {named}, {now - came} came"
        came = now
    assert (came, await _back(at["noah"])) == (PRICE * late_pct // 100, 0)
    if paid == "reported":
        for words, request in await _questions(api, at["coach"]):
            if "Leo" in words:
                assert "$75 has to go back" in words or late_pct == 25, words
                await _ok(await _yes(api, at["coach"], request))
                break
        assert (await _received(), await _back(at["leo"])) == ([PRICE], 2 * came)


@pytest.mark.parametrize("paid", ["open", "reported", "received", "card"])
async def test_a_day_the_coach_moved_stays_free_when_everything_is_cancelled(api: httpx.AsyncClient, database: db.Db, paid: str) -> None:
    at = await _world(api, paid)
    day = f"/v1/host/events/{at['event']}/days/{at['days'][0]}"
    wish = {"date": _in(6), "startTime": "15:00", "endTime": "18:00"}
    look = await _ok(await api.post(f"{day}/move-preview", headers=at["coach"], json={"wish": wish}))
    await _ok(await api.post(f"{day}/move-now", headers=keyed(at["coach"]), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"}))
    assert (await _cancel(api, at, "all"), await _back(at["leo"])) == (11250, 11250)


@pytest.mark.parametrize("child", ["noah", "leo"])
async def test_the_child_in_the_question_is_the_only_one_paid(api: httpx.AsyncClient, database: db.Db, child: str) -> None:
    at = await _world(api, "open")
    await _ok(await api.post(f"/v1/registrations/{at['noah']}/mark-sent", headers=keyed(at["parent"]), json={"method": "venmo"}))
    asked = [(words, request) for words, request in await _questions(api, at["coach"]) if f"({child.title()})" in words]
    assert asked and all(words.startswith("Received $150 from Pat") for words, _ in asked)
    old = await _yes(api, at["coach"], asked[0][1], seenCents=9900)
    assert (old.status_code, old.json()["error"]["details"]["amountCents"], await _received()) == (409, PRICE, [])
    await _ok(await _yes(api, at["coach"], asked[0][1]))
    rows = await db.db.query("SELECT id, payment_status AS now FROM event_registrations")
    assert {r["id"]: r["now"] for r in rows} == {at["noah"]: "due", at["leo"]: "due", at[child]: "paid_external"}
    assert await _received() == [PRICE]


async def test_one_question_about_both_children_pays_both(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, "reported")
    [(words, request), *_] = await _questions(api, at["coach"])
    assert words.startswith("Received $300 from Pat") and "(Noah and Leo)" in words
    await _ok(await _yes(api, at["coach"], request))
    assert (await _received(), await _questions(api, at["coach"])) == ([PRICE, PRICE], [])


@pytest.mark.parametrize("gone", [["leo"], ["leo", "noah"]])
async def test_every_question_answers_only_what_it_names(api: httpx.AsyncClient, database: db.Db, gone: list[str]) -> None:
    at = await _world(api, "reported", first_in=30)
    for child in gone:
        assert await _cancel(api, at, "all", child) == PRICE
    seen: list[str] = []
    while questions := await _questions(api, at["coach"]):
        words, request = questions[0]
        before = len(await _received())
        await _ok(await _yes(api, at["coach"], request))
        assert words.startswith("Received $150 from Pat") and len(await _received()) == before + 1, words
        seen.append("noah" if "Noah" in words else "leo")
    assert sorted(seen) == ["leo", "noah"]
    dues = await db.db.query("SELECT registration_id AS id, amount_cents AS cents FROM refunds_due")
    assert sorted((d["id"], d["cents"]) for d in dues) == sorted((at[child], PRICE) for child in gone)
