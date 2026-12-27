from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.bookings.service import cancel_preview as lesson_preview
from app.domains.bookings.service.cancel_quote import quote_version
from app.domains.events.service.money_back import direct_method_of
from app.shared.wording import CANCEL_REASON_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types_cancel import CancelPreviewFamily, CancelPreviewLine, CancelPreviewReported, CancelPreviewSession, CoachCancelPreview
    from app.domains.events.types import CancelRegRow, DayCancelOutcome, EventCancelOutcome, RegistrationRow
    from app.domains.payments.types import SentClaim


def camp_reason_text(reason: str | None, reason_key: str | None, note: str | None) -> str | None:
    if reason_key and reason_key in CANCEL_REASON_LABELS:
        label = CANCEL_REASON_LABELS[reason_key]
        return f"{label}. {note}" if note else label
    return reason


def day_reg_row(reg: RegistrationRow, reduction: int, card: int, outside: int, claim_back: int, card_fee: int, claim: SentClaim | None) -> CancelRegRow:
    return {
        "registrationId": reg["id"],
        "playerId": reg["playerId"],
        "playerName": reg["playerName"],
        "bookedByUserId": reg["bookedByUserId"],
        "cardCents": card,
        "cardFeeCents": max(0, min(card_fee, card)),
        "outsideCents": outside,
        "claimCents": claim_back,
        "billCents": max(0, reduction - card - outside - claim_back),
        "method": direct_method_of(reg, None),
        "claimMethod": direct_method_of(reg, claim),
        "status": reg["status"],
        "orderId": reg.get("orderId"),
    }


def whole_reg_row(reg: RegistrationRow, card: int, claim: SentClaim | None, claim_back: int, owed: int) -> CancelRegRow:
    return {
        "registrationId": reg["id"],
        "playerId": reg["playerId"],
        "playerName": reg["playerName"],
        "bookedByUserId": reg["bookedByUserId"],
        "cardCents": card,
        "cardFeeCents": 0,
        "outsideCents": reg["inHandCents"],
        "claimCents": claim_back,
        "billCents": max(0, owed - claim_back),
        "method": direct_method_of(reg, claim),
        "claimMethod": direct_method_of(reg, claim),
        "status": reg["status"],
        "orderId": reg.get("orderId"),
    }


async def build_camp_question(t: Db, sessions: list[CancelPreviewSession], outcome: DayCancelOutcome | EventCancelOutcome) -> CoachCancelPreview:
    by_unit: dict[str, list[CancelRegRow]] = {}
    for row in sorted(outcome["rows"], key=lambda r: (r["bookedByUserId"], r["playerName"], r["registrationId"])):
        by_unit.setdefault(row["bookedByUserId"], []).append(row)
    families: list[CancelPreviewFamily] = []
    bucket: dict[str, CancelPreviewReported] = {}
    card_cents = 0
    coach_cents = 0
    seed = [f"{s['id']}:{s['startsAt']}" for s in sessions]
    for key in sorted(by_unit):
        rows = by_unit[key]
        lines: list[CancelPreviewLine] = []
        for row in rows:
            spot, card, coach = lesson_preview.camp_row_lines(row)
            lines.extend(spot)
            card_cents += card
            coach_cents += coach
            if row["claimCents"] > 0:
                lesson_preview.add_reported(bucket, key, await lesson_preview.payer_first(t, key), row["claimCents"])
            seed.append(
                f"{row['registrationId']}:{row['status']}:{row['method']}:{row['cardCents']}:{row['outsideCents']}:{row['claimCents']}:{row['billCents']}"
            )
        payer = await lesson_preview.payer_first(t, key)
        kids = await lesson_preview.kids_by_birth(t, list({r["playerId"] for r in rows if r["playerId"]}))
        families.append({"name": lesson_preview.family_name(payer, kids), "lines": lesson_preview.merge_lines(lines)})
    families.sort(key=lambda f: f["name"])
    reported = sorted(bucket.values(), key=lambda r: (r["name"], r["amountCents"]))
    told_count = len(by_unit)
    empty = told_count == 0 and outcome["waitlisted"] == 0 and outcome["invitesClosed"] == 0
    total = card_cents + coach_cents
    return {
        "version": quote_version(total, total, "|".join(seed), None),
        "reasonNeeded": not empty,
        "empty": empty,
        "sessions": sessions,
        "told": {"count": told_count, "unit": "family", "names": [f["name"].split(" · ")[0] for f in families][:3]},
        "waitlistCount": outcome["waitlisted"],
        "invitesClose": outcome["invitesClosed"],
        "invitesStay": outcome["invitesStay"],
        "cardCents": card_cents,
        "coachCents": coach_cents,
        "reportedPayments": reported,
        "families": families,
    }
