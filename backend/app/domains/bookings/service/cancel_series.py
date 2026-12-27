from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo import records as booking_repo
from app.domains.bookings.service.cancelling import announce_family_cancel, cancel_booking
from app.domains.bookings.service.records import add_effects, get_booking, no_effects, notify_booker, notify_provider
from app.domains.bookings.service.series_span import all_cancelled_text, cancelled_many_text, you_cancelled_text
from app.domains.bookings.service.terms import refunded_so_far
from app.domains.payments.service.direct import claim_coach_text, claim_for, claim_preview_text, sends_back_text, sent_claim_of
from app.domains.payments.service.refunds_due import paid_you_text
from app.domains.schedule.service.sessions import require_session
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.pay_methods import collection_of
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import SeriesCancelled, SeriesCancelledEntry
    from app.domains.payments.types import SentClaim


def _late_fees(done: list[SeriesCancelledEntry]) -> tuple[int, int]:
    charged = owed = 0
    for d in done:
        if collection_of(pay_method=d["before"].get("payMethod"), card_timing=d["before"].get("cardTiming")) == "card_after":
            charged += d["terms"]["feeCents"]
        elif not d["claim"]:
            owed += d["terms"]["feeCents"]
    return charged, owed


def _reports(done: list[SeriesCancelledEntry]) -> list[tuple[SentClaim, int]]:
    sums: dict[str, tuple[SentClaim, int]] = {}
    for d in done:
        claim = d["claim"]
        if claim:
            told, back = sums.get(claim["method"], ({**claim, "amountCents": 0}, 0))
            sums[claim["method"]] = ({**told, "amountCents": told["amountCents"] + claim["amountCents"]}, back + d["terms"]["claimBackCents"])
    return list(sums.values())


def _family_money(done: list[SeriesCancelledEntry], coach: str, method: str | None) -> str:
    card = sum(d["cardBack"] for d in done)
    outside = sum(d["terms"]["outsideBackCents"] for d in done)
    lessons = sum(1 for d in done if d["terms"]["returnCredit"])
    late_card, late_owed = _late_fees(done)
    parts = [
        text.fill(INVITE_COPY["refundingCard"], amount=format_money(card)) if card else "",
        sends_back_text(coach, outside, method) if outside else "",
        *(claim_preview_text(coach, claim, back) for claim, back in _reports(done)),
        text.fill(INVITE_COPY["cancelPackageBack"], n=str(lessons)) if lessons else "",
        text.fill(INVITE_COPY["cancelLateCard"], amount=format_money(late_card)) if late_card else "",
        text.fill(INVITE_COPY["cancelLateAsk"], amount=format_money(late_owed)) if late_owed else "",
    ]
    return " ".join(part for part in parts if part) or INVITE_COPY["noCharge"]


def _coach_money(done: list[SeriesCancelledEntry], payer: str, method: str | None) -> str:
    outside = sum(d["terms"]["outsideBackCents"] for d in done)
    send = f" {paid_you_text(payer, method)}. Send {first_name(payer)} {format_money(outside)} back." if outside else ""
    return send + "".join(claim_coach_text(first_name(payer), claim, back) for claim, back in _reports(done))


async def cancel_family_series(
    t: Db, ids: list[str], primary_id: str, reason_key: str | None = None, note: str | None = None, cancelled_by: str | None = None
) -> SeriesCancelled:
    effects = no_effects()
    done: list[SeriesCancelledEntry] = []
    for booking_id in ids:
        before = await get_booking(t, booking_id)
        assert before is not None
        refunded_before = await refunded_so_far(t, booking_id)
        reported = await claim_for(t, "bookings", booking_id)
        result = await cancel_booking(t, booking_id, by_provider=False, quiet=True, reason_key=reason_key, note=note, cancelled_by=cancelled_by)
        add_effects(effects, result["effects"])
        done.append(
            {
                "booking": result["booking"],
                "before": before,
                "session": await require_session(t, before["sessionId"]),
                "terms": result["terms"],
                "cardBack": (await refunded_so_far(t, booking_id)) - refunded_before,
                "claim": sent_claim_of(reported) if reported else None,
            }
        )
    first = next((d for d in done if d["booking"]["id"] == primary_id), done[0])
    sessions = [d["session"] for d in done]
    tz = first["session"]["timezone"]
    method = first["before"]["payMethod"]
    if not first["before"]["playerId"]:
        self = True
    else:
        owner = await maybe_one(t, booking_repo.PLAYER_USER_BY_ID, [first["before"]["playerId"]])
        self = owner is not None and owner["userId"] == first["before"]["bookedByUserId"]
    payer_row = await maybe_one(t, booking_repo.USER_NAME_BY_ID, [first["before"]["bookedByUserId"]])
    payer_name = payer_row["name"] if payer_row else first["before"]["playerName"]
    await notify_booker(
        t,
        first["booking"],
        "booking.cancelled",
        you_cancelled_text("your" if self else f"{first_name(first['before']['playerName'])}’s", sessions, tz),
        _family_money(done, first["session"]["providerName"], method),
        f"booking.cancelled:series:{primary_id}",
    )
    await notify_provider(
        t,
        first["session"],
        "booking.cancelled",
        cancelled_many_text(first["before"]["playerName"], first["session"]["kind"], sessions, tz),
        f"{first['session']['title']}.{_coach_money(done, payer_name, method)}",
        f"booking.cancelled:series-coach:{primary_id}",
    )
    await announce_family_cancel(t, [d["booking"]["id"] for d in done], reason_key, note)
    return {"booking": first["booking"], "effects": effects, "summary": all_cancelled_text(sessions, tz)}
