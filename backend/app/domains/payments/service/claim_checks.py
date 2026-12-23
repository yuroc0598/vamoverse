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
    opened = await maybe_one(t, repo.open_existing_sql(column), [target_id])
    if opened is not None:
        await t.query(repo.BUMP_CLAIM, [opened["id"], max(0, check["backCents"]), claim_text])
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
            max(0, check["backCents"]),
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


async def open_claim_checks(db: Db, provider_id: str) -> list[ClaimCheckRow]:
    rows = await db.query(repo.LIST_OPEN, [provider_id])
    return [
        {
            "id": c["id"],
            "bookingId": c["bookingId"],
            "registrationId": c["registrationId"],
            "sharedOrder": c["sharedOrder"],
            "payerName": first_name(c["payerName"]),
            "yesLabel": CLAIMS_COPY["yes"],
            "text": textmod.fill(
                CLAIMS_COPY["question"],
                payer=first_name(c["payerName"]),
                amount=format_money(c["claimCents"]),
                method=PAY_METHOD_LABELS[c["method"]],
                what=_what_text(c),
            ),
        }
        for c in rows
    ]


async def answer_claim_check(t: Db, provider_id: str, check_id: str) -> ClaimAnswered:
    c = await maybe_one(t, repo.ANSWER_ROW, [check_id, provider_id])
    if c is None:
        raise fail.not_found("Check")
    if await maybe_one(t, repo.ANSWERED_FLAG, [check_id]):
        return {"message": CLAIMS_COPY["alreadyAnswered"]}
    target: Target = {"bookingId": c["bookingId"]} if c["bookingId"] else {"registrationId": c["registrationId"]}
    await t.query(repo.MARK_ANSWERED, [check_id])
    link = booking_path(c["bookingId"]) if c["bookingId"] else registration_path(c["registrationId"])
    await record_receipt(
        t,
        provider_id=provider_id,
        target=target,
        amount_cents=c["claimCents"],
        method=c["method"],
        at=c["claimedAt"],
        claim_key=claim_key(target, c["claimedAt"]),
    )
    if c["backCents"] > 0:
        column = "booking_id" if c["bookingId"] else "registration_id"
        await t.query(
            repo.refund_due_sql(column),
            [new_id("rfd"), provider_id, c["bookingId"] or c["registrationId"], c["backCents"], c["method"], c["reason"]],
        )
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
                how=f"by {PAY_METHOD_LABELS[c['method']]}",
            ),
            "link": link,
            "dedupeKey": f"claim_check:{check_id}",
        },
    )
    if c["backCents"] > 0:
        return {
            "message": textmod.fill(
                CLAIMS_COPY["gotSendBack"], payer=first_name(c["payerName"]), amount=format_money(c["backCents"]), method=PAY_METHOD_LABELS[c["method"]]
            )
        }
    return {"message": CLAIMS_COPY["gotKept"]}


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
