from __future__ import annotations

import hashlib
from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core import text as textmod
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.events.service.spot_fees import spot_prices
from app.domains.payments.repo import claim_checks as repo
from app.domains.payments.repo.direct import clear_claim_sql
from app.domains.payments.service.receipts import claim_key
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.payments.types import ClaimSqlRow, ShownReport, StatusBookingRow, Target


async def lock_reported(t: Db, provider_id: str, order_id: str | None = None, target_id: str | None = None, check_id: str | None = None) -> None:
    for sql in repo.LOCKS:
        await t.query(sql, [provider_id, order_id, target_id, check_id])


async def same_answer_given(
    t: Db, provider_id: str, method: str | None, seen_cents: int | None, order_id: str | None = None, registration_id: str | None = None
) -> bool:
    given = await maybe_one(t, repo.ANSWERED_YES, [provider_id, order_id, registration_id])
    return given is not None and seen_cents in (None, given["claimed"], given["kept"]) and method in (None, *given["methods"])


async def answered_before(t: Db, provider_id: str, shown: list[str] | None) -> bool:
    reports = {_report_of(question) for question in shown or []}
    rows = await t.query(repo.ANSWERED_REPORTS, [provider_id, [report.partition(":")[0] for report in reports]]) if reports else []
    done = reports & {claim_key({"registrationId": row["id"]}, row["at"]) for row in rows}
    if done and done != reports:
        raise fail.conflict(CLAIMS_COPY["changed"], {"reason": "order_payment_changed"})
    return bool(done)


def refuse_if_left_open(asked: list[ClaimSqlRow], shown: list[str] | None) -> None:
    short = [c for c in asked if c["leftOpenCents"]]
    if short and shown is None:
        raise fail.conflict(_left_open_text("leftOpenHere", short), {"reason": "report_open"})


def refuse_if_recorded(asked: list[ClaimSqlRow]) -> None:
    if not any(adds_cents(c) for c in asked):
        raise fail.conflict(CLAIMS_COPY["noRecorded"] + _left_open_text("leftOpen", asked), {"reason": "already_recorded"})


async def refuse_if_not_shown(t: Db, check_ids: list[str], seen_cents: int | None, shown: list[str] | None = None) -> None:
    if seen_cents is None or shown is not None:
        return
    [bill] = await t.query(repo.BILL_NOW, [check_ids])
    if seen_cents != bill["cents"]:
        text = f"The amount changed to {format_money(bill['cents'])}." if bill["cents"] else CLAIMS_COPY["changed"]
        raise fail.conflict(text, {"reason": "amount_changed", "amountCents": bill["cents"]})


async def refuse_if_reported_anew(t: Db, target_id: str, seen_cents: int | None, shown: list[str] | None = None) -> None:
    if seen_cents is None and shown is None and await t.query(repo.ANOTHER_SUM_BEFORE, [[target_id]]):
        raise fail.conflict(CLAIMS_COPY["reportedAnew"], {"reason": "report_open"})


def _still_goes_back(claimed_cents: int, back_cents: int, c: ClaimSqlRow | StatusBookingRow) -> int:
    back = min(back_cents, claimed_cents) - c["returnedCents"]
    if c["gotCents"] is not None:
        back = min(back, c["gotCents"] + max(0, claimed_cents - c["recordedCents"]) - c["goneCents"])
    return max(0, back)


def _question(target: Target, at: str | datetime, claimed_cents: int, back_cents: int, c: ClaimSqlRow | StatusBookingRow) -> str:
    return f"{claim_key(target, at)}#{claimed_cents}-{back_cents}-{c['recordedCents']}-{c['leftOpenCents']}-{c['goneSentCents'] if c['leftOpenCents'] else 0}"


def _report_of(question: str) -> str:
    return question.partition("#")[0]


def shown_report(kind: Literal["booking", "registration"], raw: StatusBookingRow) -> ShownReport:
    if not raw["sentAt"]:
        return {"backCents": None, "recordedCents": 0, "leftOpenCents": 0, "goneCents": 0, "goneSentCents": 0, "question": None}
    target: Target = {"bookingId": raw["id"]} if kind == "booking" else {"registrationId": raw["id"]}
    claimed = raw["sentCents"] or 0
    back = None if raw["backCents"] is None else _still_goes_back(claimed, raw["backCents"], raw)
    return {
        "backCents": back,
        "recordedCents": raw["recordedCents"],
        "leftOpenCents": raw["leftOpenCents"],
        "goneCents": raw["goneCents"],
        "goneSentCents": raw["goneSentCents"],
        "question": _question(target, raw["sentAt"], claimed, back or 0, raw),
    }


def asked_question(c: ClaimSqlRow) -> str:
    target: Target = {"bookingId": c["bookingId"]} if c["bookingId"] else {"registrationId": c["registrationId"]}
    return _question(target, c["claimedAt"], c["claimCents"], c["backCents"], c) + ("?" if c.get("backUnsure") else "")


def answer_id(c: ClaimSqlRow) -> str:
    return f"{c['id']}.{hashlib.sha256(asked_question(c).encode()).hexdigest()[:16]}"


def plain_id(answer: str) -> str:
    return answer.partition(".")[0]


def refuse_if_changed(asked: list[ClaimSqlRow], shown: list[str] | None, answer: str = "") -> None:
    if (shown is not None and {asked_question(c) for c in asked} != set(shown)) or (answer != plain_id(answer) and answer not in map(answer_id, asked)):
        raise fail.conflict(CLAIMS_COPY["changed"], {"reason": "order_payment_changed"})


async def open_in_order(t: Db, provider_id: str, order_id: str, shown: list[str] | None) -> list[ClaimSqlRow]:
    every = [still_open(c) for c in await t.query(repo.ALL_FOR_ORDER, [provider_id, order_id])]
    if not every:
        raise fail.not_found("Check")
    waiting = [c for c in every if not c.get("answeredAt")]
    if shown is None:
        on_bill = {row["id"] for row in await t.query(repo.OPEN_FOR_ORDER, [provider_id, order_id])}
        return [c for c in waiting if c["id"] in on_bill] or (waiting if len(waiting) == len(every) else [])
    reports = {_report_of(question) for question in shown}
    asked = [c for c in waiting if _report_of(asked_question(c)) in reports]
    if asked or not reports <= {_report_of(asked_question(c)) for c in every if c.get("answeredAt")}:
        refuse_if_changed(asked, shown)
    return asked


async def claim_to_answer(t: Db, check_id: str, provider_id: str) -> ClaimSqlRow | None:
    c = await maybe_one(t, repo.ANSWER_ROW, [check_id, provider_id])
    return still_open(c) if c else None


def still_open(c: ClaimSqlRow) -> ClaimSqlRow:
    return {**c, "backCents": _still_goes_back(c["claimCents"], c["backCents"], c)}


def adds_cents(c: ClaimSqlRow) -> int:
    return max(0, c["claimCents"] - c["recordedCents"])


async def _owed(t: Db, registration_id: str) -> int:
    [row] = await t.query(repo.SIGNUP_OWED, [registration_id])
    return row["cents"]


async def close_signup_claim(t: Db, c: ClaimSqlRow, registration_id: str) -> None:
    owed = await _owed(t, registration_id)
    kept = max(0, c["claimCents"] - c["backCents"])
    if kept < owed:
        raise fail.conflict(f"The amount changed to {format_money(owed)}.", {"reason": "amount_changed", "amountCents": owed})
    if owed or not c["recordedCents"]:
        in_hand = max(0, adds_cents(c) - c["backCents"])
        await t.query(repo.CONSUME_REGISTRATION, [registration_id, owed if c["recordedCents"] else kept, in_hand])
    else:
        await t.query(clear_claim_sql("event_registrations"), [registration_id])


async def deny_signup_claim(t: Db, c: ClaimSqlRow, registration_id: str) -> None:
    if not c["recordedCents"] or await _owed(t, registration_id):
        await t.query(repo.DENY_REGISTRATION, [registration_id])
    else:
        await t.query(clear_claim_sql("event_registrations"), [registration_id])


def _left_open_text(copy: str, reports: list[ShownReport] | list[ClaimSqlRow]) -> str:
    short = [r for r in reports if r["leftOpenCents"]]
    if not short:
        return ""
    sent = sum(r["goneSentCents"] for r in short)
    noted = sum(r["goneCents"] for r in short) - sent
    parts = [f"{format_money(sent)} has gone back" if sent else "", f"{format_money(noted)} is noted to go back" if noted else ""]
    return textmod.fill(CLAIMS_COPY[copy], gone=" and ".join(part for part in parts if part), open=format_money(sum(r["leftOpenCents"] for r in short)))


def recorded_text(claimed: int, reports: list[ShownReport] | list[ClaimSqlRow]) -> str:
    recorded = sum(r["recordedCents"] for r in reports)
    if not recorded:
        return ""
    if recorded < claimed:
        return textmod.fill(CLAIMS_COPY["recordedPart"], recorded=format_money(recorded), adds=format_money(claimed - recorded))
    return CLAIMS_COPY["recordedAll"] + _left_open_text("leftOpen", reports)


def back_next_text(back: int, whole: bool) -> str:
    return f" {'The booking' if whole else 'Part of it'} was cancelled, so {format_money(back)} has to go back next."


def got_text(reports: list[ClaimSqlRow], method: str | None) -> str:
    payer = first_name(reports[-1]["payerName"])
    back = sum(c["backCents"] for c in reports)
    if any(c.get("backUnsure") for c in reports):
        return textmod.fill(CLAIMS_COPY["gotUnsure"], payer=payer)
    if back > 0:
        how = PAY_METHOD_LABELS[method or reports[-1]["method"]]
        return textmod.fill(CLAIMS_COPY["gotSendBack"], payer=payer, amount=format_money(back), method=how)
    return _left_open_text("gotLeftOpen", reports) or CLAIMS_COPY["gotRecorded" if all(c["recordedCents"] for c in reports) else "gotKept"]


def check_back_text(check: ClaimSqlRow) -> str:
    if check.get("backUnsure"):
        return textmod.fill(CLAIMS_COPY["unsureBack"], payer=first_name(check["payerName"]))
    back = min(check["backCents"], check["claimCents"])
    if back <= 0:
        return ""
    if check["kind"] == "no_show":
        return f" {first_name(check['playerName'] or '')} didn’t show up, so {format_money(back)} has to go back next."
    return back_next_text(back, back == check["claimCents"])


async def back_parts(t: Db, c: ClaimSqlRow, column: str, target_id: str) -> list[tuple[str | None, int]]:
    if column != "registration_id":
        return [(None, c["backCents"])]
    priced = await t.query(repo.BILLED_DAY_PRICES, [target_id])
    if not priced:
        return [(None, c["backCents"])]
    cancelled = {d["id"] for d in await t.query(repo.CANCELLED_BILLED_DAYS, [target_id])}
    if not cancelled:
        return [(None, c["backCents"])]
    prices = spot_prices(priced[0]["price"], priced[0]["perDay"], len(priced))
    shares = [(row["id"], price) for row, price in zip(priced, prices, strict=True) if row["id"] in cancelled]
    total = sum(price for _, price in shares)
    if total <= 0:
        base = c["backCents"] // len(shares)
        return [(day_id, base) for day_id, _ in shares[:-1]] + [(shares[-1][0], c["backCents"] - base * (len(shares) - 1))]
    raw = [(day_id, c["backCents"] * price / total) for day_id, price in shares]
    floors = [int(value) for _, value in raw]
    rest = c["backCents"] - sum(floors)
    order = sorted(range(len(raw)), key=lambda i: raw[i][1] - floors[i], reverse=True)
    for i in order[:rest]:
        floors[i] += 1
    return [(raw[i][0], floors[i]) for i in range(len(raw))]
