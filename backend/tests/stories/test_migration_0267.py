from datetime import datetime, timedelta
from uuid import uuid4

import httpx
import pytest

from app.core import db
from tests.stories.old_camp_reports import PRICE, OldCamp, upgrade

KEPT = "Alex will check that your $225 arrived."
REST = """SELECT (SELECT json_agg(to_jsonb(r) - 'sent_back_cents' ORDER BY r.id) FROM event_registrations r)::text AS signups,
  (SELECT json_agg(to_jsonb(c) - 'back_cents' - 'back_unsure' ORDER BY c.id) FROM claim_checks c)::text AS checks,
  (SELECT json_agg(to_jsonb(o) ORDER BY o.id) FROM outside_receipts o)::text AS receipts,
  (SELECT json_agg(to_jsonb(d) ORDER BY d.id) FROM refunds_due d)::text AS refunds,
  (SELECT json_agg(to_jsonb(n) ORDER BY n.id) FROM notifications n)::text AS notices"""


def sends(back: str, said: str = "$225") -> str:
    return f"Alex will check that your {said} arrived, then send {back} back."


async def _upgraded(checks: dict[str, int], sent_back: dict[str, int] | None = None, unsure: str | None = None) -> None:
    before = await db.db.query(REST)
    for _ in range(2):
        await upgrade()
        rows = await db.db.query("SELECT id, back_cents, back_unsure FROM claim_checks WHERE id = ANY($1)", [list(checks)])
        assert {r["id"]: r["back_cents"] for r in rows} == checks
        assert [r["id"] for r in rows if r["back_unsure"]] == ([unsure] if unsure else [])
        rows = await db.db.query("SELECT id, sent_back_cents FROM event_registrations WHERE id = ANY($1)", [list(sent_back or {})])
        assert {r["id"]: r["sent_back_cents"] for r in rows} == (sent_back or {})
    assert await db.db.query(REST) == before


@pytest.mark.parametrize(
    "bill,back,right",
    [(18750, 11250, 3750), (7500, 45000, 15000), (14062, 22500, 8438), (PRICE, 0, 0), (15000, 7500, 7500)],
    ids=["a part left", "nothing left", "two late days", "nothing goes back", "right already"],
)
async def test_an_open_bill_keeps_exactly_its_sum(api: httpx.AsyncClient, bill: int, back: int, right: int) -> None:
    camp = await OldCamp(api).open()
    check = await camp.left(camp.regs[0], bill, back)
    await _upgraded({check: right}, {camp.regs[0]: right})


async def test_each_child_of_a_bill_is_corrected_by_itself(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open(kids=2)
    noah, leo = camp.regs
    checks = {await camp.left(noah, 18750, 11250): 3750, await camp.left(leo, 15000, 7500): 7500}
    await _upgraded(checks, {noah: 3750, leo: 7500})


@pytest.mark.parametrize("bill", [18750, 15000])
async def test_marked_paid_leaves_only_what_is_above_the_receipt(api: httpx.AsyncClient, bill: int) -> None:
    camp = await OldCamp(api).open()
    check = await camp.left(camp.regs[0], 18750, 11250)
    await camp.marked_paid(camp.regs[0], 18750)
    await db.db.query("UPDATE event_registrations SET price_cents = $2, paid_external_cents = $2 WHERE id = $1", [camp.regs[0], bill])
    await _upgraded({check: 3750}, {camp.regs[0]: 0})


async def test_a_reversed_receipt_counts_for_nothing(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, 18750, 11250, report=False)
    receipt = await camp.receipt(reg, 18750)
    await db.db.query("UPDATE outside_receipts SET claim_key = NULL WHERE id = $1", [receipt])
    await db.db.query(
        "INSERT INTO outside_receipts (id, provider_id, registration_id, amount_cents, method, received_at, reverses_id)"
        " SELECT $2, provider_id, registration_id, -amount_cents, method, received_at, id FROM outside_receipts WHERE id = $1",
        [receipt, f"orc_{uuid4().hex}"],
    )
    await _upgraded({check: 3750}, {reg: 0})


@pytest.mark.parametrize("pay,right", [("waived", 3750), ("paid", PRICE)])
async def test_a_bill_that_is_settled_without_a_receipt(api: httpx.AsyncClient, pay: str, right: int) -> None:
    camp = await OldCamp(api).open()
    check = await camp.left(camp.regs[0], 18750, 11250, pay=pay, report=False)
    await _upgraded({check: right}, {camp.regs[0]: 0})


@pytest.mark.parametrize(
    "bill,back,notices,right",
    [
        (18750, 11250, {"event.moved:{reg}": KEPT}, 3750),
        (18750, 22500, {"event.moved:{reg}": f"Winter Junior Camp. {sends('$112.50')} $75 to pay for Small group in cash."}, 13125),
        (18750, 33750, {"event.removed:{reg}": sends("$225")}, PRICE),
        (15000, 45000, {"event.signup_cancelled:{reg}:family": sends("$225")}, PRICE),
        (11250, 22500, {"event.day_cancelled:day1:{reg}": sends("$75"), "event.moved:{reg}": sends("$75")}, 16875),
        (15000, 22500, {"event.day_cancelled:day1:{reg}": sends("$75"), "event.cancelled:{reg}": sends("$150")}, PRICE),
        (18750, 11250, {"event.cancelled:{reg}": "Alex cancelled it."}, PRICE),
        (15000, 7500, {"event.day_cancelled:day1:{reg}": sends("$75"), "event.removed:{reg}": KEPT}, 7500),
    ],
    ids=[
        "no refund",
        "by the rule",
        "full refund",
        "cancelled in time",
        "rain first, by the rule",
        "camp called off",
        "called off, no sum",
        "right already",
    ],
)
async def test_a_closed_signup_follows_the_notice_of_its_closing(api: httpx.AsyncClient, bill: int, back: int, notices: dict[str, str], right: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, bill, back, status="cancelled", pay="none", report=False)
    for key, body in notices.items():
        await camp.notice(key.format(reg=reg), body)
    await _upgraded({check: right}, {reg: 0})


@pytest.mark.parametrize(
    "notices",
    [
        {},
        {"event.moved:{reg}": "Winter Junior Camp."},
        {"event.moved:{reg}": sends("$112.50"), "event.cancelled:{reg}": sends("$225")},
        {"event.moved:{reg}": sends("$300")},
        {"event.day_cancelled:day1:{reg}": sends("$225"), "event.moved:{reg}": sends("$75")},
        {"event.moved:{other}": sends("$225")},
    ],
    ids=["no notice", "without a sum", "two closings", "more than reported", "nothing was left", "another sign-up"],
)
@pytest.mark.parametrize("back", [0, 11250, 45000])
@pytest.mark.parametrize("pay", ["none", "waived"])
async def test_without_a_clear_notice_no_sum_is_named(api: httpx.AsyncClient, notices: dict[str, str], back: int, pay: str) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, 18750, back, status="cancelled", pay=pay, report=False)
    for key, body in notices.items():
        await camp.notice(key.format(reg=reg, other=f"reg_{uuid4().hex}"), body)
    await _upgraded({check: 0}, {reg: 0}, unsure=check)


@pytest.mark.parametrize("closed_by", ["event.cancelled:{reg}", "event.moved:{reg}"])
async def test_a_report_recorded_in_full_sends_nothing_a_second_time(api: httpx.AsyncClient, closed_by: str) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, PRICE, 0, status="cancelled", pay="paid_external", report=False)
    await camp.receipt(reg, PRICE)
    await camp.refund(reg, PRICE)
    await camp.notice(closed_by.format(reg=reg), "Full refund. Alex will send your $225 back by Venmo.")
    await _upgraded({check: 0}, {reg: 0})


async def _tournament(api: httpx.AsyncClient) -> OldCamp:
    return await OldCamp(api).open(kind="match")


async def test_a_tournament_with_a_day_given_up_follows_the_same_rule(api: httpx.AsyncClient) -> None:
    open_bill, paid, withdrawn = [await _tournament(api) for _ in range(3)]
    checks = {await open_bill.left(open_bill.regs[0], 18750, 11250): 3750, await paid.left(paid.regs[0], 18750, 11250): 3750}
    await paid.marked_paid(paid.regs[0], 18750)
    checks[await withdrawn.left(withdrawn.regs[0], 15000, PRICE, status="withdrawn")] = 7500
    await _upgraded(checks, {open_bill.regs[0]: 3750, paid.regs[0]: 0, withdrawn.regs[0]: 7500})


async def test_a_tournament_whose_sums_are_right_stays_as_it_is(api: httpx.AsyncClient) -> None:
    plain, removed, withdrawn, paid = [await _tournament(api) for _ in range(4)]
    checks = {await plain.left(plain.regs[0], PRICE, 0, days=3): 0}
    checks[await removed.left(removed.regs[0], PRICE, 11250, status="cancelled", pay="none", days=3, report=False)] = 11250
    await removed.notice(f"event.removed:{removed.regs[0]}", sends("$112.50"))
    checks[await withdrawn.left(withdrawn.regs[0], PRICE, 0, status="withdrawn", days=3)] = 0
    checks[await paid.left(paid.regs[0], PRICE, 0, days=3)] = 0
    await paid.marked_paid(paid.regs[0], PRICE)
    before = await db.db.query("SELECT * FROM event_registrations ORDER BY id")
    await _upgraded(checks)
    assert await db.db.query("SELECT * FROM event_registrations ORDER BY id") == before


async def test_answered_new_and_short_reports_stay_as_they_are(api: httpx.AsyncClient) -> None:
    answered, new, short = [await OldCamp(api).open() for _ in range(3)]
    checks = {await answered.left(answered.regs[0], 18750, 11250): 11250}
    await answered.answered(answered.regs[0], 11250)
    checks[await new.left(new.regs[0], 18750, 11250, status="cancelled", pay="none")] = 11250
    await db.db.query(
        "INSERT INTO event_day_cancel_outcomes (registration_id, day_id, cancelled_by, late, fee_cents) VALUES ($1, $2, 'family', true, 3750)",
        [new.regs[0], new.days[0]],
    )
    await new.notice(f"event.moved:{new.regs[0]}", sends("$75"))
    checks[await short.left(short.regs[0], 24000, 3750)] = 3750
    await _upgraded(checks, {answered.regs[0]: 3750, new.regs[0]: 0, short.regs[0]: 0})


async def test_a_newer_report_takes_over_the_open_question(api: httpx.AsyncClient) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, 18750, 11250)
    [old] = await db.db.query("SELECT sent_at FROM event_registrations WHERE id = $1", [reg])
    later: datetime = old["sent_at"] + timedelta(minutes=5)
    await db.db.query("UPDATE event_registrations SET sent_at = $2, sent_cents = 18750, sent_method = 'zelle' WHERE id = $1", [reg, later])
    for _ in range(2):
        await upgrade()
        [now] = await db.db.query("SELECT claim_cents, back_cents, method, claimed_at FROM claim_checks WHERE id = $1", [check])
        assert tuple(now.values()) == (18750, 0, "zelle", later.replace(microsecond=later.microsecond // 1000 * 1000))


@pytest.mark.parametrize("main_wrote", [0, 7500, 22500])
async def test_a_report_answered_on_main_counts_what_is_off_the_bill(api: httpx.AsyncClient, main_wrote: int) -> None:
    camp = await OldCamp(api).open()
    reg = camp.regs[0]
    check = await camp.left(reg, 15000, 7500)
    await camp.answered(reg, 7500)
    await db.db.query("UPDATE event_registrations SET sent_back_cents = $2 WHERE id = $1", [reg, main_wrote])
    await _upgraded({check: 7500}, {reg: 7500})
