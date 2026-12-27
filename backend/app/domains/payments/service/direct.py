from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import TYPE_CHECKING, Any, Literal

from app.core import text as textmod
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.numbers import round_half_up, to_fixed
from app.domains.payments.repo import direct as repo
from app.domains.payments.repo.direct import CLEAR_CLAIM, PAID_WITH_CLAIMED_METHOD
from app.domains.payments.service.pay_source import load_pay_method_source
from app.shared.fees import processing_fee_cents
from app.shared.format import name_list
from app.shared.format_money import format_money
from app.shared.names import first_name
from app.shared.pay_methods import method_or_none
from app.shared.time import format_date_time
from app.shared.wording import CLAIMS_COPY, PAY_COPY, PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import OwedBooking
    from app.domains.events.types import RefundBasis, RegistrationRow
    from app.domains.payments.types import ClaimColumns, CountedClaim, HowToPay, NoticeText, OpenMoney, OwedSqlRow, Payee, PayHowInput, SentClaim
    from app.shared.types import PayMethod, SentMethod

__all__ = [
    "CLEAR_CLAIM",
    "PAID_WITH_CLAIMED_METHOD",
    "ask_back_text",
    "check_sent_method",
    "claim_coach_text",
    "claim_for",
    "claim_frees",
    "claim_left",
    "claim_preview_text",
    "clear_claim_if_settled",
    "get_payee",
    "how_to_pay",
    "paid_by_card_too_text",
    "pay_line",
    "pay_note",
    "sends_back_text",
    "sent_claim_of",
    "sent_text",
    "unclaimed",
]


def sent_claim_of(r: ClaimColumns | OwedBooking | OwedSqlRow | RefundBasis | RegistrationRow, check_id: str | None = None) -> CountedClaim | None:
    method = method_or_none(r.get("sentMethod"))
    at = r.get("sentAt")
    if method and at:
        sent_cents = r.get("sentCents")
        back_cents = r.get("sentBackCents")
        claim: CountedClaim = {
            "method": method,
            "at": at,
            "amountCents": sent_cents if sent_cents is not None else 0,
            "backCents": back_cents if back_cents is not None else 0,
            "overCents": r.get("sentOverCents") or 0,
            "checkId": check_id,
        }
        return claim
    return None


def claim_left(claim: SentClaim) -> int:
    return max(0, claim["amountCents"] - claim["backCents"])


def claim_frees(claim: CountedClaim | None, stays: int = 0, pct: int = 100) -> int:
    if claim is None:
        return 0
    return max(0, round_half_up(max(0, claim_left(claim) - stays) * pct / 100) - claim["overCents"])


def unclaimed(owed_cents: int, claim: SentClaim | None) -> int:
    return max(0, owed_cents - (claim_left(claim) if claim else 0))


def confirm_cents(owed_cents: int, claim: SentClaim | None) -> int:
    if claim:
        left = claim_left(claim)
        if 0 < left < owed_cents:
            return left
    return owed_cents


def open_money(owed: bool, markable: bool, owed_cents: int, claim: SentClaim | None) -> OpenMoney:
    if not markable:
        return {"owedCents": 0, "gotItCents": 0, "seenCents": 0}
    seen = max(owed_cents, claim_left(claim) if claim else 0)
    return {"owedCents": unclaimed(owed_cents, claim) if owed else 0, "gotItCents": confirm_cents(owed_cents, claim), "seenCents": seen}


async def claim_for(db: Db, table: Literal["bookings", "event_registrations"], record_id: str) -> ClaimColumns | None:
    return await maybe_one(db, repo.claim_for_sql(table), [record_id])


async def clear_claim_if_settled(
    t: Db, table: Literal["bookings", "event_registrations"], record_id: str, owed_cents: int, on_cleared: Callable[..., Any] | None = None
) -> None:
    if owed_cents > 0:
        return
    row = await claim_for(t, table, record_id)
    claim = row and sent_claim_of(row)
    if not claim:
        return
    await t.query(repo.clear_claim_sql(table), [record_id])
    if on_cleared is not None:
        await on_cleared(claim)


def paid_by_card_too_text(player_name: str, claim: SentClaim) -> NoticeText:
    return {
        "title": f"Check for a double payment from {player_name}",
        "body": (
            f"{player_name} paid by card and also says they sent {format_money(claim['amountCents'])} "
            f"by {PAY_METHOD_LABELS[claim['method']]}. If it arrived, send it back."
        ),
    }


def claim_coach_text(player_name: str, claim: SentClaim, _back_cents: int, _rule: Literal["none", "policy"] = "policy") -> str:
    return textmod.fill(CLAIMS_COPY["pendingCoach"], name=player_name, amount=format_money(claim["amountCents"]), method=PAY_METHOD_LABELS[claim["method"]])


def claim_preview_text(payee_name: str, claim: SentClaim, back_cents: int) -> str:
    coach = first_name(payee_name)
    if back_cents <= 0:
        return textmod.fill(CLAIMS_COPY["pendingFamilyKept"], coach=coach, amount=format_money(claim["amountCents"]))
    return textmod.fill(
        CLAIMS_COPY["pendingFamily"],
        coach=coach,
        amount=format_money(claim["amountCents"]),
        back=format_money(min(back_cents, claim["amountCents"])),
    )


def sends_back_text(payee_name: str, cents: int, method: str | None = None) -> str:
    first = first_name(payee_name)
    how = " in cash" if method == "cash" else " by Venmo" if method == "venmo" else " by Zelle" if method == "zelle" else ""
    return f"{first} sends {format_money(cents)} back{how}."


def ask_back_text(payee_name: str, cents: int, method: str | None = None) -> str:
    return f" {sends_back_text(payee_name, cents, method)}" if cents > 0 else ""


async def get_payee(db: Db, provider_id: str) -> Payee:
    source = await load_pay_method_source(db, provider_id)
    return {
        "userId": source["userId"],
        "name": source["name"],
        "venmoHandle": source["venmoHandle"],
        "venmoQr": source["venmoQr"],
        "zelleQr": source["zelleQr"],
        "zelleContact": source["zelleContact"],
    }


def _direct_methods(payee: Payee, accepted: list[PayMethod]) -> list[str]:
    out: list[str] = []
    if "venmo" in accepted and payee.get("venmoHandle"):
        out.append("venmo")
    if "zelle" in accepted and (payee.get("zelleContact") or payee.get("zelleQr")):
        out.append("zelle")
    if "cash" in accepted:
        out.append("cash")
    return out


def _clip_note(note: str) -> str:
    capped = textmod.cut(note, 0, 280)
    if capped == note:
        return note
    head, _, _ = capped.rpartition(" ")
    return head if head else capped


def pay_note(title: str, starts_at: str | datetime, time_zone: str, player_name: str) -> str:
    day = format_date_time(starts_at, time_zone, {"weekday": None, "hour": None, "minute": None})
    words = textmod.split_words(player_name)
    first = words[0] if words else ""
    return _clip_note(f"{title} {day} – {first}")


def pay_note_many(title: str, days: list[str], players: list[str]) -> str:
    dated = f"{title} {name_list(days)}" if days else title
    return _clip_note(f"{dated} – {name_list(players)}")


def how_to_pay(data: PayHowInput) -> HowToPay | None:
    payee = data["payee"]
    claim = data["claim"]
    methods = _direct_methods(payee, data["accepted"])
    if not methods or data["amountCents"] <= 0:
        return None
    sent = sent_claim_of(claim)
    amount_cents = unclaimed(data["amountCents"], sent)
    amount_text = to_fixed(amount_cents / 100, 2)
    note = data["note"]
    handle = payee.get("venmoHandle")
    encoded_handle = textmod.encode_uri_component(handle) if handle else ""
    query = f"amount={amount_text}&note={textmod.encode_uri_component(note)}"
    chosen = data.get("chosen")
    picked = chosen if chosen in ("venmo", "zelle", "cash") and chosen in methods else None
    direct_only = [m for m in methods if m == "venmo" or m == "zelle"]
    if chosen and chosen != "card" and chosen != "cash" and chosen in methods:
        known = chosen
    elif len(direct_only) == 1:
        known = direct_only[0]
    else:
        known = None
    return {
        "method": picked,
        "amountCents": amount_cents,
        "amountText": format_money(amount_cents),
        "note": note,
        "payeeName": payee["name"],
        "venmo": {
            "handle": handle,
            "appUrl": f"venmo://paycharge?txn=pay&recipients={encoded_handle}&{query}",
            "webUrl": f"https://venmo.com/{encoded_handle}?txn=pay&{query}",
            "qr": payee.get("venmoQr"),
        }
        if "venmo" in methods
        else None,
        "zelle": {"qr": payee.get("zelleQr"), "contact": payee.get("zelleContact")} if "zelle" in methods else None,
        "cash": "cash" in methods,
        "sent": sent,
        "notReceivedAt": None if sent else claim.get("notReceivedAt"),
        "canMarkSent": not sent and ("venmo" in methods or "zelle" in methods),
        "sentLabel": PAY_COPY["sentWith"].replace("{method}", PAY_METHOD_LABELS[known], 1) if known else PAY_COPY["sentButton"],
        "payNow": amount_cents > 0,
    }


def pay_line(amount_cents: int, payee_name: str, method: Literal["card", "venmo", "zelle", "cash"] | None, keep_by: str | None = None) -> str:
    if amount_cents <= 0:
        return ""
    first = first_name(payee_name)
    if not method:
        return f" Pay {format_money(amount_cents)} to {first}."
    if method == "card":
        if keep_by:
            return f" Pay {format_money(amount_cents + processing_fee_cents(amount_cents))} by card by {keep_by} to keep the spot."
        return ""
    if method == "cash":
        return f" Pay {format_money(amount_cents)} to {first} in cash."
    return f" Pay {format_money(amount_cents)} to {first} by {PAY_METHOD_LABELS[method]}."


def check_sent_method(payee: Payee, accepted: list[PayMethod], method: SentMethod) -> None:
    if method not in _direct_methods(payee, accepted):
        raise fail.bad_request(
            f"{payee['name']} doesn’t take {PAY_METHOD_LABELS[method]} for this.",
            {"reason": "method_not_accepted", "method": method},
        )


def sent_text(player_name: str, amount_cents: int, method: SentMethod) -> str:
    return f"{player_name} says they paid {format_money(amount_cents)} by {PAY_METHOD_LABELS[method]}"
