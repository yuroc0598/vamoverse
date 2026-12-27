from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text as textmod
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.bookings.service.links import booking_path
from app.domains.events.service.links import registration_path
from app.domains.notifications.service.outbox import enqueue
from app.domains.payments.repo import claim_checks as repo
from app.domains.payments.service.claim_answers import (
    adds_cents,
    answer_id,
    back_parts,
    check_back_text,
    claim_to_answer,
    close_signup_claim,
    deny_signup_claim,
    got_text,
    lock_reported,
    open_in_order,
    plain_id,
    recorded_text,
    refuse_if_changed,
    refuse_if_left_open,
    refuse_if_not_shown,
    refuse_if_recorded,
    refuse_if_reported_anew,
    still_open,
)
from app.domains.payments.service.receipts import claim_key, record_receipt
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import CLAIMS_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.payments.types import ClaimAnswered, ClaimCheckRow, ClaimSqlRow, ClaimState, OpenClaimCheck, Target


async def open_claim_check(t: Db, check: OpenClaimCheck) -> None:
    if check["claimCents"] <= 0 or (check["method"] != "venmo" and check["method"] != "zelle"):
        return
    booking_id = check["target"].get("bookingId")
    column = "booking_id" if booking_id else "registration_id"
    target_id = booking_id or check["target"].get("registrationId")
    claim_text = textmod.cut(check["reason"], 0, 200)
    over = check.get("overCents", 0)
    before = check.get("beforeCents", 0) + over
    opened = await maybe_one(t, repo.open_existing_sql(column), [target_id])
    if opened is not None:
        await t.query(repo.BUMP_CLAIM, [opened["id"], max(0, check["backCents"]), claim_text, before if over else 0])
        return
    await t.query(
        repo.INSERT_CLAIM,
        [
            new_id("clc"),
            check["providerId"],
            booking_id,
            check["target"].get("registrationId"),
            check["claimCents"],
            check["method"],
            check["claimedAt"],
            max(0, check["backCents"]) + before,
            check.get("feeCents") or 0,
            check.get("kind") or "closed",
            claim_text,
        ],
    )


def _what_text(c: ClaimSqlRow) -> str:
    kid = first_name(c["playerName"])
    starts_at = c.get("startsAt")
    if starts_at and c.get("playerName") == c.get("payerName"):
        date = format_date_time(starts_at, c["timezone"], {"hour": None, "minute": None})
        return textmod.fill(CLAIMS_COPY["forOwnLesson"], date=date)
    if starts_at:
        date = format_date_time(starts_at, c["timezone"], {"hour": None, "minute": None})
        return textmod.fill(CLAIMS_COPY["forLesson"], kid=kid, date=date)
    return textmod.fill(CLAIMS_COPY["forEvent"], kid=kid, title=c["title"])


async def open_claim_checks(db: Db, provider_id: str, to_answer: bool = False) -> list[ClaimCheckRow]:
    rows = await db.query(repo.LIST_OPEN, [provider_id])
    return [
        {
            "id": answer_id(still_open(c)) if to_answer else c["id"],
            "bookingId": c["bookingId"],
            "registrationId": c["registrationId"],
            "orderId": c["orderId"],
            "sharedOrder": c["sharedOrder"],
            "payerName": first_name(c["payerName"]),
            "yesLabel": CLAIMS_COPY["yes"],
            "text": textmod.fill(
                CLAIMS_COPY["question"],
                payer=first_name(c["payerName"]),
                amount=format_money(c["claimCents"]),
                method=PAY_METHOD_LABELS[c["method"]],
                what=_what_text(c),
            )
            + (recorded_text(c["claimCents"], [c]) + check_back_text(still_open(c)) if c["recordedCents"] or c.get("backUnsure") else ""),
        }
        for c in rows
    ]


async def open_check_ids(db: Db, booking_ids: list[str], registration_ids: list[str]) -> dict[str, str]:
    if not booking_ids and not registration_ids:
        return {}
    out: dict[str, str] = {}
    for c in await db.query(repo.OPEN_FOR_TARGETS, [booking_ids, registration_ids]):
        out.setdefault(c["bookingId"] or c["registrationId"], answer_id(still_open(c)))
    return out


async def answer_claim_check(
    t: Db,
    provider_id: str,
    check_id: str,
    got: bool = True,
    method: str | None = None,
    *,
    whole_order: bool = False,
    one_child: bool = False,
    shown: list[str] | None = None,
) -> tuple[ClaimAnswered, str | None]:
    answer, check_id = check_id, plain_id(check_id)
    await lock_reported(t, provider_id, check_id=check_id)
    c = await claim_to_answer(t, check_id, provider_id)
    if c is None:
        raise fail.not_found("Check")
    if c.get("answeredAt"):
        return {"message": CLAIMS_COPY["alreadyAnswered"]}, None
    refuse_if_changed([c], shown, answer)
    if not whole_order and not one_child and c["orderId"] and await maybe_one(t, repo.SIBLING_OPEN, [provider_id, check_id, c["orderId"], c["claimedAt"]]):
        raise fail.conflict("Answer the whole order.", {"reason": "order_open", "orderId": c["orderId"]})
    if not got:
        refuse_if_recorded([c])
        return await deny_claim_check(t, c), None
    how = method or c["method"]
    target: Target = {"bookingId": c["bookingId"]} if c["bookingId"] else {"registrationId": c["registrationId"]}
    await t.query(repo.MARK_ANSWERED, [check_id])
    link = booking_path(c["bookingId"]) if c["bookingId"] else registration_path(c["registrationId"] or "")
    receipt_id = await record_receipt(
        t,
        provider_id=provider_id,
        target=target,
        amount_cents=adds_cents(c),
        method=how,
        at=c["claimedAt"],
        claim_key=None if c["recordedCents"] else claim_key(target, c["claimedAt"]),
    )
    if c["backCents"] > 0:
        column = "booking_id" if c["bookingId"] else "registration_id"
        target_id = c["bookingId"] or c["registrationId"] or ""
        parts = await back_parts(t, c, column, target_id)
        for day_id, cents in parts:
            await t.query(
                repo.refund_due_sql(column),
                [new_id("rfd"), provider_id, target_id, cents, how, c["reason"], day_id],
            )
    if c["bookingId"]:
        await t.query(repo.CONSUME_BOOKING, [c["bookingId"], max(0, c["claimCents"] - c["backCents"])])
    else:
        assert c["registrationId"] is not None
        await close_signup_claim(t, c, c["registrationId"])
    if adds_cents(c) or c["backCents"]:
        await _tell_family(t, c, how, link)
    if receipt_id and not whole_order:
        await _post_single_received(t, c, receipt_id)
    return {"message": got_text([c], method)}, receipt_id


async def _tell_family(t: Db, c: ClaimSqlRow, how: str, link: str) -> None:
    if c["backCents"] <= 0:
        body = CLAIMS_COPY["gotFamilyKept"]
    elif c["backCents"] >= c["claimCents"]:
        body = CLAIMS_COPY["gotFamilyAll"]
    else:
        body = CLAIMS_COPY["gotFamilyBack"]
    await enqueue(
        t,
        {
            "userId": c["payerId"],
            "kind": "payment.received",
            "title": textmod.fill(CLAIMS_COPY["gotTitle"], title=c["title"]),
            "body": textmod.fill(
                body,
                coach=first_name(c["coachName"]),
                amount=format_money(c["claimCents"]),
                back=format_money(c["backCents"]),
                how=f"by {PAY_METHOD_LABELS[how]}",
            ),
            "link": link,
            "dedupeKey": f"claim_check:{c['id']}",
        },
    )


async def _post_single_received(t: Db, c: ClaimSqlRow, receipt_id: str) -> None:
    if c["bookingId"]:
        from app.domains.bookings.service import booking_updates as updates

        [booking] = await t.query(repo.CLAIM_BOOKINGS, [[c["bookingId"]]])
        [session] = await t.query(repo.CLAIM_SESSIONS, [[booking["sessionId"]]])
        await updates.post_payment_received_update(t, booking, session, adds_cents(c), receipt_id)
        return
    from app.domains.events.service import camp_money_lines as camp_lines
    from app.domains.events.service.events import get_event_row
    from app.domains.events.service.registration_records import get_registration

    assert c["registrationId"] is not None
    reg = await get_registration(t, c["registrationId"])
    assert reg is not None
    event = await get_event_row(t, reg["eventId"])
    assert event is not None
    await camp_lines.post_received_line(t, event, [reg], reg["bookedByUserId"], adds_cents(c), reg["id"], receipt_id)


async def _post_order_received(t: Db, answered: list[ClaimSqlRow], receipt_id: str) -> None:
    total = sum(adds_cents(c) for c in answered)
    reg_ids = [c["registrationId"] for c in answered if c["registrationId"]]
    if reg_ids:
        from app.domains.events.service import camp_money_lines as camp_lines
        from app.domains.events.service.events import get_event_row
        from app.domains.events.service.registration_records import get_registration

        regs = [r for r in [await get_registration(t, rid) for rid in reg_ids] if r is not None]
        if not regs:
            return
        event = await get_event_row(t, regs[0]["eventId"])
        assert event is not None
        await camp_lines.post_received_line(t, event, regs, regs[0]["bookedByUserId"], total, regs[0]["id"], receipt_id)
        return
    from app.domains.bookings.service import booking_updates as updates
    from app.domains.bookings.service import booking_updates_bills as bill_lines

    booking_ids = [c["bookingId"] for c in answered if c["bookingId"]]
    bookings = await t.query(repo.CLAIM_BOOKINGS, [booking_ids])
    if not bookings:
        return
    by_id = {s["id"]: s for s in await t.query(repo.CLAIM_SESSIONS, [[b["sessionId"] for b in bookings]])}
    sessions = [by_id[b["sessionId"]] for b in bookings]
    if len(bookings) > 1:
        await bill_lines.post_bill_received_update(t, bookings, sessions, total, receipt_id)
    else:
        await updates.post_payment_received_update(t, bookings[0], sessions[0], total, receipt_id)


async def deny_claim_check(t: Db, c: ClaimSqlRow) -> ClaimAnswered:
    await t.query(repo.MARK_DENIED, [c["id"]])
    if c["bookingId"]:
        await t.query(repo.DENY_BOOKING, [c["bookingId"], c["feeCents"] if c["kind"] == "no_show" else 0])
        link = booking_path(c["bookingId"])
    else:
        assert c["registrationId"] is not None
        await deny_signup_claim(t, c, c["registrationId"])
        link = registration_path(c["registrationId"])
    coach = first_name(c["coachName"])
    await enqueue(
        t,
        {
            "userId": c["payerId"],
            "kind": "payment.received",
            "title": textmod.fill(CLAIMS_COPY["neverCameTitle"], title=c["title"]),
            "body": textmod.fill(CLAIMS_COPY["neverCameFamily"], coach=coach, amount=format_money(adds_cents(c))),
            "link": link,
            "dedupeKey": f"claim_check:{c['id']}",
        },
    )
    return {"message": textmod.fill(CLAIMS_COPY["noMessage"], payer=first_name(c["payerName"]))}


async def _check_open_reports(t: Db, provider_id: str, order_id: str | None = None, booking_id: str | None = None, registration_id: str | None = None) -> None:
    for m in await t.query(repo.SENT_UNCHECKED, [provider_id, order_id, booking_id, registration_id]):
        target: Target = {"bookingId": m["id"]} if m["kind"] == "booking" else {"registrationId": m["id"]}
        await open_claim_check(
            t,
            {
                "providerId": provider_id,
                "target": target,
                "claimCents": m["cents"] or 0,
                "method": m["method"],
                "claimedAt": m["claimedAt"],
                "backCents": m["back"],
                "reason": "Reported with the order.",
            },
        )


async def answer_order_claims(
    t: Db, provider_id: str, order_id: str, got: bool, method: str | None = None, *, seen_cents: int | None = None, shown: list[str] | None = None
) -> ClaimAnswered:
    await lock_reported(t, provider_id, order_id=order_id)
    await _check_open_reports(t, provider_id, order_id)
    asked = await open_in_order(t, provider_id, order_id, shown)
    if not asked:
        return {"message": CLAIMS_COPY["alreadyAnswered"]}
    if got:
        refuse_if_left_open(asked, shown)
    else:
        refuse_if_recorded(asked)
        asked = [c for c in asked if adds_cents(c)]
    await refuse_if_not_shown(t, [c["id"] for c in asked], seen_cents, shown)
    answered: list[ClaimSqlRow] = []
    receipts: list[str] = []
    for c in asked:
        if got:
            _message, receipt_id = await answer_claim_check(t, provider_id, c["id"], True, method, whole_order=True)
            if receipt_id:
                answered.append(c)
                receipts.append(receipt_id)
        else:
            await deny_claim_check(t, c)
    if not got:
        return {"message": textmod.fill(CLAIMS_COPY["noMessage"], payer=first_name(asked[-1]["payerName"]))}
    if receipts:
        await _post_order_received(t, answered, receipts[0])
    return {"message": got_text(asked, method)}


async def answer_target_claim(
    t: Db, provider_id: str, target: Target, got: bool, method: str | None = None, *, seen_cents: int | None = None, shown: list[str] | None = None
) -> ClaimAnswered:
    column = "booking_id" if "bookingId" in target else "registration_id"
    target_id = target.get("bookingId") if "bookingId" in target else target.get("registrationId")
    await lock_reported(t, provider_id, target_id=target_id)
    await _check_open_reports(t, provider_id, None, target.get("bookingId"), target.get("registrationId"))
    row = await maybe_one(t, repo.open_target_sql(column), [target_id, provider_id])
    if row is None:
        if await maybe_one(t, repo.any_target_sql(column), [target_id, provider_id]):
            return {"message": CLAIMS_COPY["alreadyAnswered"]}
        raise fail.not_found("Check")
    await refuse_if_reported_anew(t, target_id or "", seen_cents, shown)
    asked = await claim_to_answer(t, row["id"], provider_id)
    if got and asked:
        refuse_if_left_open([asked], shown)
    await refuse_if_not_shown(t, [row["id"]], seen_cents, shown)
    return (await answer_claim_check(t, provider_id, row["id"], got, method, one_child=True, shown=shown))[0]


async def answer_claim(
    t: Db,
    provider_id: str,
    check_id: str | None,
    order_id: str | None,
    booking_id: str | None,
    registration_id: str | None,
    got: bool,
    shown: list[str] | None = None,
) -> ClaimAnswered:
    targets = [check_id, order_id, booking_id, registration_id]
    if sum(1 for v in targets if v) != 1:
        raise fail.bad_request("Point at one check, order, booking, or sign-up.", {"reason": "target_invalid"})
    if order_id:
        return await answer_order_claims(t, provider_id, order_id, got, shown=shown)
    if booking_id or registration_id:
        target: Target = {"bookingId": booking_id} if booking_id else {"registrationId": registration_id}
        return await answer_target_claim(t, provider_id, target, got, shown=shown)
    assert check_id is not None
    return (await answer_claim_check(t, provider_id, check_id, got, shown=shown))[0]


async def claim_state_for(db: Db, target: Target) -> ClaimState | None:
    column = "booking_id" if "bookingId" in target else "registration_id"
    target_id = target.get("bookingId") if "bookingId" in target else target.get("registrationId")
    c = await maybe_one(db, repo.claim_state_sql(column), [target_id])
    if c is None:
        return None
    coach = first_name(c["coach"])
    how = f"by {PAY_METHOD_LABELS[c['method']]}"
    if not c.get("answeredAt"):
        if c["backCents"] <= 0:
            text = CLAIMS_COPY["checkingKept"]
        elif c["backCents"] >= c["claimCents"]:
            text = CLAIMS_COPY["checking"]
        else:
            text = CLAIMS_COPY["checkingPart"]
        return {
            "text": textmod.fill(
                text.replace("{coach}", coach),
                amount=format_money(c["claimCents"]),
                back=format_money(c["backCents"]),
                how=how,
            ),
            "messageLabel": None,
            "providerId": c["providerId"],
        }
    if c.get("got") is False:
        return {
            "text": textmod.fill(CLAIMS_COPY["neverCameFamily"].replace("{coach}", coach), amount=format_money(c["claimCents"])),
            "messageLabel": textmod.fill(CLAIMS_COPY["messageCoach"], coach=coach),
            "providerId": c["providerId"],
        }
    return None
