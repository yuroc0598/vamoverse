import datetime

import httpx
import pytest

from app.core import db
from app.shared.events_format import event_days_label
from app.shared.fees import processing_fee_cents
from app.shared.format import format_money
from app.shared.time import format_date_time
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _day_ids, _family, _in, _weekday

DAY = {"hour": None, "minute": None}


def _head(starts_at: str, zone: str) -> str:
    return format_date_time(starts_at, zone, DAY)


async def _detail(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> dict:
    return (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()


async def _signup(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, wishes: list[tuple[str, str]], method: str) -> tuple[list[str], str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": pid, "optionId": oid} for pid, oid in wishes], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    body = made.json()
    order = body["order"]
    return [r["id"] for r in body["registrations"]], order["id"] if order else None


async def _ledger_date(api: httpx.AsyncClient, headers: dict[str, str], refs: list[str]) -> str:
    ledger = (await api.get("/v1/money/ledger", headers=headers)).json()
    rows = [r for r in ledger["pending"] if r["ref"] in refs]
    assert len(rows) == 1, [(r["ref"], r.get("dateText")) for r in ledger["pending"]]
    return rows[0]["dateText"]


async def _topay_due(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> str:
    pay = (await api.get("/v1/payments/to-pay", headers=parent)).json()
    items = [i for i in pay["items"] if i["registrationId"] == reg_id]
    assert len(items) == 1, pay
    return items[0]["dueText"]


async def _bill_date(api: httpx.AsyncClient, parent: dict[str, str], order_id: str) -> str:
    return (await api.get(f"/v1/orders/{order_id}/payment", headers=parent)).json()["dateText"]


async def _receipt_pay(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> str | None:
    detail = (await api.get(f"/v1/registrations/{reg_id}", headers=parent)).json()
    return (detail.get("headline") or {}).get("body")


async def _todo_due(api: httpx.AsyncClient, parent: dict[str, str]) -> str:
    cards = (await api.get("/v1/todo/thread", headers=parent)).json()["open"]
    pays = [c for c in cards if c["kind"] == "pay"]
    assert pays, [c["kind"] for c in cards]
    return pays[0]["dueAt"]


async def _give_up(api: httpx.AsyncClient, parent: dict[str, str], day_id: str, player_ids: list[str]) -> None:
    look = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(parent), json={"dayId": day_id, "playerIds": player_ids})
    assert look.is_success, look.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day_id, "playerIds": player_ids, "version": look.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]


async def _take_off(api: httpx.AsyncClient, coach: dict[str, str], reg_id: str, day_id: str) -> None:
    look = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff-preview", headers=coach, json={"dayIds": [day_id]})
    assert look.status_code == 200, look.text[:300]
    done = await api.post(
        f"/v1/host/registrations/{reg_id}/days/takeoff",
        headers=keyed(coach),
        json={"dayIds": [day_id], "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert done.status_code == 200, done.text[:300]


async def _move_day(
    api: httpx.AsyncClient, coach: dict[str, str], parent: dict[str, str], event_id: str, day_id: str, player_ids: list[str], wish: dict
) -> None:
    look = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert look.status_code == 200, look.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach),
        json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=parent)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(parent),
        json={"version": seen["version"], "answers": [{"playerId": pid, "choice": "yes"} for pid in player_ids]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied", done.text[:400]


async def _reminded_title(api: httpx.AsyncClient, coach: dict[str, str], parent: dict[str, str], reg_id: str) -> str:
    remind = await api.post(f"/v1/host/registrations/{reg_id}/remind", headers=keyed(coach), json={})
    assert remind.status_code == 200, remind.text[:300]
    threads = (await api.get("/v1/threads", headers=parent)).json()["items"]
    assert threads, "no chat thread after reminding"
    messages = (await api.get(f"/v1/threads/{threads[0]['id']}/messages", headers=parent)).json()["messages"]
    bodies = [m.get("text") or m.get("body") or "" for m in messages]
    found = [b for b in bodies if b.startswith("Reminder:") and "Winter Junior Camp" in b]
    assert found, bodies
    return found[0]


def _bare_head(starts_at: str, zone: str) -> str:
    return format_date_time(starts_at, zone, {"weekday": None, "hour": None, "minute": None})


def _due_head(first_starts_at: str, zone: str) -> str:
    due = datetime.datetime.fromisoformat(first_starts_at) - datetime.timedelta(days=7)
    return format_date_time(due.isoformat(), zone, DAY)


@pytest.mark.parametrize(("method", "children"), [("venmo", 1), ("venmo", 2), ("card", 2)])
async def test_the_bill_names_every_day_on_it(api: httpx.AsyncClient, database: db.Db, method: str, children: int) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card"] if method == "card" else ["card", "venmo"])
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    kids = [noah_id, leo_id][:children]
    regs, order_id = await _signup(api, parent, event_id, [(pid, option_id) for pid in kids], method)
    dates = sorted(d["date"] for d in detail["days"] if d["status"] == "scheduled")
    want = event_days_label(dates)
    assert await _ledger_date(api, parent, [r for r in [order_id, *regs] if r]) == want
    if method == "venmo":
        assert await _ledger_date(api, coach, [r for r in [order_id, *regs] if r]) == want
    earliest = min(d["startsAt"] for d in detail["days"] if d["status"] == "scheduled")
    if method == "venmo":
        assert _due_head(earliest, zone) in await _topay_due(api, parent, regs[0])
        if order_id:
            assert await _bill_date(api, parent, order_id) == _due_head(earliest, zone)
        assert _due_head(earliest, zone) in (await _receipt_pay(api, parent, regs[0]) or "")


@pytest.mark.parametrize("method", ["venmo", "card"])
async def test_the_bill_keeps_a_day_given_up_by_the_family(api: httpx.AsyncClient, database: db.Db, method: str) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card"] if method == "card" else ["card", "venmo"])
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], method)
    days = await _day_ids(event_id)
    await _give_up(api, parent, days[0], [noah_id])
    fresh = await _detail(api, coach, event_id)
    dates = sorted(d["date"] for d in fresh["days"] if d["status"] == "scheduled")
    want = event_days_label(dates)
    assert await _ledger_date(api, parent, [r for r in [order_id, *regs] if r]) == want, "Noah gave up the first day, Leo is still on both"
    if method == "venmo":
        assert await _ledger_date(api, coach, [r for r in [order_id, *regs] if r]) == want
        earliest = min(d["startsAt"] for d in fresh["days"] if d["status"] == "scheduled")
        assert _due_head(earliest, zone) in await _topay_due(api, parent, regs[0])
        assert await _bill_date(api, parent, order_id) == _due_head(earliest, zone)
        due_day = (datetime.datetime.fromisoformat(earliest) - datetime.timedelta(days=7)).date().isoformat()
        assert (await _todo_due(api, parent))[:10] == due_day
        title = await _reminded_title(api, coach, parent, regs[1])
        for d in fresh["days"]:
            if d["status"] == "scheduled":
                assert _bare_head(d["startsAt"], zone) in title, title


async def test_the_bill_keeps_a_day_taken_off_by_the_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "venmo")
    days = await _day_ids(event_id)
    await _take_off(api, coach, regs[0], days[0])
    fresh = await _detail(api, coach, event_id)
    dates = sorted(d["date"] for d in fresh["days"] if d["status"] == "scheduled")
    assert await _ledger_date(api, parent, [r for r in [order_id, *regs] if r]) == event_days_label(dates)
    earliest = min(d["startsAt"] for d in fresh["days"] if d["status"] == "scheduled")
    assert _due_head(earliest, zone) in await _topay_due(api, parent, regs[0])
    assert await _bill_date(api, parent, order_id) == _due_head(earliest, zone)


async def test_the_bill_follows_a_moved_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "venmo")
    days = await _day_ids(event_id)
    target = _in(40)
    await _move_day(api, coach, parent, event_id, days[0], [noah_id, leo_id], {"date": target, "startTime": "09:00", "endTime": "12:00"})
    after = await _detail(api, coach, event_id)
    [moved_id] = [d["id"] for d in after["days"] if d["date"] == target]
    await _give_up(api, parent, moved_id, [noah_id])
    fresh = await _detail(api, coach, event_id)
    dates = sorted(d["date"] for d in fresh["days"] if d["status"] == "scheduled")
    assert target in dates, dates
    assert await _ledger_date(api, parent, [r for r in [order_id, *regs] if r]) == event_days_label(dates)
    earliest = min(d["startsAt"] for d in fresh["days"] if d["status"] == "scheduled")
    assert await _bill_date(api, parent, order_id) == _due_head(earliest, zone)


async def test_children_on_different_days_share_one_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    start, end = _in(30), _in(33)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(30), _weekday(33)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card", "venmo"],
            "options": [
                {"label": "First day", "priceCents": 7500, "dates": [start]},
                {"label": "Second day", "priceCents": 7500, "dates": [end]},
            ],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    [opt1, opt2] = [o["id"] for o in created.json()["options"]]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, order_id = await _signup(api, parent, event_id, [(leo_id, opt2), (noah_id, opt1)], "venmo")
    assert order_id, "one bill for both children"
    days = sorted(d["date"] for d in detail["days"] if d["status"] == "scheduled")
    assert await _ledger_date(api, parent, [r for r in [order_id, *regs] if r]) == event_days_label(days)
    earliest = min(d["startsAt"] for d in detail["days"] if d["status"] == "scheduled")
    assert _due_head(earliest, zone) in await _topay_due(api, parent, regs[0])
    assert await _bill_date(api, parent, order_id) == _due_head(earliest, zone)
    due_day = (datetime.datetime.fromisoformat(earliest) - datetime.timedelta(days=7)).date().isoformat()
    assert (await _todo_due(api, parent))[:10] == due_day


@pytest.mark.parametrize("leaves", ["Noah", "Leo", None])
async def test_money_and_its_questions_name_the_same_days_for_both_children(api: httpx.AsyncClient, database: db.Db, leaves: str | None) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["venmo", "cash"])
    await _signup(api, parent, event_id, [(noah, option_id), (leo, option_id)], "venmo")
    days = [d["startsAt"] for d in (await _detail(api, coach, event_id))["days"] if d["status"] == "scheduled"]
    zone = (await _detail(api, coach, event_id))["event"]["timezone"]
    both = " and ".join(_bare_head(day, zone) for day in days)
    [one, _] = [d["id"] for d in (await _detail(api, coach, event_id))["days"] if d["status"] == "scheduled"]
    if leaves is not None:
        await _give_up(api, parent, one, [noah if leaves == "Noah" else leo])
    owed = "$225" if leaves else "$300"
    for headers in (parent, coach):
        [row] = (await api.get("/v1/money/ledger", headers=headers)).json()["pending"]
        assert (row["amountText"][1:], row["dateText"], row["whenText"], row["forText"]) == (owed, both, both, None)
        asked = {action["key"]: action.get("confirm") for action in row["actions"]}
    assert asked["gotIt"] == f"Received {owed} from Pat for Winter Junior Camp (Noah and Leo), {both}?"
    assert asked["remind"] == f"Remind Pat about {owed} for Winter Junior Camp · Noah and Leo, {both}?"
    sent = await api.post("/v1/coach/money/reminders", headers=keyed(coach), json={"orderId": row["ref"]})
    assert sent.is_success, sent.text[:300]
    [note] = await db.db.query("SELECT title, body FROM notifications WHERE kind = 'payment.reminder' ORDER BY created_at DESC LIMIT 1")
    assert note["title"].endswith(both) and note["body"] == f"Noah and Leo · {owed}."


@pytest.mark.parametrize("way", ["family", "coach", "called off"])
async def test_an_unfinished_card_bill_shows_the_sum_the_card_page_takes(api: httpx.AsyncClient, database: db.Db, way: str) -> None:
    coach = await _coach(api)
    parent, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card"])
    regs, _ = await _signup(api, parent, event_id, [(noah, option_id), (leo, option_id)], "card")
    [one, _] = await _day_ids(event_id)
    if way == "family":
        await _give_up(api, parent, one, [noah])
    elif way == "coach":
        await _take_off(api, coach, regs[0], one)
    else:
        off = await api.post(f"/v1/host/events/{event_id}/days/{one}/cancel", headers=keyed(coach), json={"reasonKey": "weather"})
        assert off.is_success, off.text[:300]
    price = 15000 if way == "called off" else 22500
    fee = processing_fee_cents(price)
    [row] = (await api.get("/v1/money/ledger", headers=parent)).json()["pending"]
    assert (row["amountText"][1:], row["label"]) == (format_money(price + fee), f"To pay (includes {format_money(fee)} card fee)")
    [bill] = (await api.get("/v1/payments/to-pay", headers=parent)).json()["items"]
    [card] = [c for c in (await api.get("/v1/todo/thread", headers=parent)).json()["open"] if c["kind"] == "pay"]
    assert bill["amountText"] == format_money(price + fee) and f"{format_money(price + fee)} due" in card["context"]
    opened = await api.post(f"/v1/registrations/{regs[0]}/checkout", headers=keyed(parent), json={})
    assert opened.status_code == 200, opened.text[:300]
    [taken] = await db.db.query("SELECT sum(amount_cents)::int AS price, sum(processing_fee_cents)::int AS fee FROM payments WHERE status = 'pending'")
    assert (taken["price"], taken["fee"]) == (price, fee)


async def test_a_refund_names_the_days_it_gives_back_and_none_between(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah, _ = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["venmo", "cash"])
    [reg_id], _ = await _signup(api, parent, event_id, [(noah, option_id)], "venmo")
    assert (await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})).status_code == 200
    detail = await _detail(api, coach, event_id)
    days = " and ".join(_bare_head(d["startsAt"], detail["event"]["timezone"]) for d in detail["days"] if d["status"] == "scheduled")
    left = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(parent), json={})
    assert left.status_code == 200, left.text[:300]
    for headers in (coach, parent):
        [owed] = [r for r in (await api.get("/v1/money/ledger", headers=headers)).json()["pending"] if r["ref"] == reg_id]
        assert (owed["amountText"][1:], owed["whenText"]) == ("$150", days)
    [ask] = [a for a in (await api.get("/v1/money/ledger", headers=coach)).json()["pending"][0]["actions"] if a["key"] == "iRefunded"]
    sent = await api.request(ask["request"]["method"], ask["request"]["path"], headers=keyed(coach), json=ask["request"]["body"])
    assert sent.is_success, sent.text[:300]
    [came] = [r for r in (await api.get("/v1/money/ledger", headers=parent)).json()["pending"] if r["ref"] == reg_id]
    assert (came["state"], came["whenText"]) == ("sent", days)
    [got] = [a for a in came["actions"] if a["key"] == "gotIt"]
    assert (await api.request(got["request"]["method"], got["request"]["path"], headers=keyed(parent), json=got["request"]["body"])).is_success
    for headers in (coach, parent):
        months = (await api.get("/v1/money/ledger", headers=headers)).json()["completed"]
        [back] = [r for m in months for r in m["rows"] if r["refund"] and r["ref"] == reg_id]
        assert (back["state"], back["whenText"]) == ("refunded", days)


async def test_the_receipt_counts_from_the_childs_first_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    start, end = _in(30), _in(33)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(30), _weekday(33)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card", "venmo"],
            "options": [
                {"label": "First day", "priceCents": 7500, "dates": [start]},
                {"label": "Second day", "priceCents": 7500, "dates": [end]},
            ],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    opt2 = created.json()["options"][1]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, order_id = await _signup(api, parent, event_id, [(noah_id, opt2), (leo_id, opt2)], "venmo")
    kept_at = next(d["startsAt"] for d in detail["days"] if d["date"] == end)
    assert _due_head(kept_at, zone) in (await _receipt_pay(api, parent, regs[0]) or "")
    assert _due_head(kept_at, zone) in await _topay_due(api, parent, regs[0])
    assert await _bill_date(api, parent, order_id) == _due_head(kept_at, zone)


async def test_pay_by_stays_when_a_day_moves_earlier(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["card", "venmo"])
    detail = await _detail(api, coach, event_id)
    regs, _order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "venmo")
    before = await _receipt_pay(api, parent, regs[0])
    days = await _day_ids(event_id)
    first = min(detail["days"], key=lambda d: d["startsAt"])
    earlier = (datetime.date.fromisoformat(first["date"]) - datetime.timedelta(days=1)).isoformat()
    await _move_day(api, coach, parent, event_id, days[0], [noah_id, leo_id], {"date": earlier, "startTime": "09:00", "endTime": "12:00"})
    assert await _receipt_pay(api, parent, regs[0]) == before
    assert before is not None and before in await _topay_due(api, parent, regs[0])


async def _cash_camp(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str, str, str, str]:
    coach = await _coach(api)
    parent, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach, 30, 33, methods=["cash"])
    return coach, parent, event_id, option_id, noah_id, leo_id


async def test_cash_is_brought_on_the_moved_earlier_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, event_id, option_id, noah_id, leo_id = await _cash_camp(api)
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, _order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "cash")
    days = await _day_ids(event_id)
    first = min(detail["days"], key=lambda d: d["startsAt"])
    earlier = (datetime.date.fromisoformat(first["date"]) - datetime.timedelta(days=1)).isoformat()
    await _move_day(api, coach, parent, event_id, days[0], [noah_id, leo_id], {"date": earlier, "startTime": "09:00", "endTime": "12:00"})
    fresh = await _detail(api, coach, event_id)
    [moved_at] = [d["startsAt"] for d in fresh["days"] if d["date"] == earlier]
    assert (await _receipt_pay(api, parent, regs[0]) or "") == f"Bring $300 cash on {_bare_head(moved_at, zone)}"
    assert (await _topay_due(api, parent, regs[0]) or "") == f"Bring $300 cash on {_head(moved_at, zone)}"


async def test_cash_is_brought_on_the_only_day_left(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, event_id, option_id, noah_id, leo_id = await _cash_camp(api)
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, _order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "cash")
    days = await _day_ids(event_id)
    await _give_up(api, parent, days[0], [noah_id, leo_id])
    kept_at = detail["days"][1]["startsAt"]
    assert (await _receipt_pay(api, parent, regs[0]) or "") == f"Bring $150 cash on {_bare_head(kept_at, zone)}"
    assert (await _topay_due(api, parent, regs[0]) or "") == f"Bring $150 cash on {_head(kept_at, zone)}"


async def test_cash_is_brought_on_the_moved_later_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, parent, event_id, option_id, noah_id, leo_id = await _cash_camp(api)
    detail = await _detail(api, coach, event_id)
    zone = detail["event"]["timezone"]
    regs, _order_id = await _signup(api, parent, event_id, [(noah_id, option_id), (leo_id, option_id)], "cash")
    days = await _day_ids(event_id)
    first = min(detail["days"], key=lambda d: d["startsAt"])
    later = (datetime.date.fromisoformat(first["date"]) + datetime.timedelta(days=1)).isoformat()
    await _move_day(api, coach, parent, event_id, days[0], [noah_id, leo_id], {"date": later, "startTime": "09:00", "endTime": "12:00"})
    fresh = await _detail(api, coach, event_id)
    [moved_at] = [d["startsAt"] for d in fresh["days"] if d["date"] == later]
    assert (await _receipt_pay(api, parent, regs[0]) or "") == f"Bring $300 cash on {_bare_head(moved_at, zone)}"
    assert (await _topay_due(api, parent, regs[0]) or "") == f"Bring $300 cash on {_head(moved_at, zone)}"
