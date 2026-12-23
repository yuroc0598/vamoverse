from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo import invite_texts as repo
from app.domains.payments.service import core as pay_core
from app.shared import fees, format, time
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, SeriesSession, TimedPayOption
    from app.domains.schedule.types import SessionView
    from app.shared.types import PayMethod


def day_label(session: SessionView) -> str:
    return time.format_date_time(session["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None})


async def series_sessions(db: Db, booking: Booking, status: Literal["invited", "confirmed"]) -> list[SeriesSession]:
    if not booking.get("offeringId") or not booking.get("playerId"):
        return []
    return await db.query(
        repo.SERIES_SESSIONS,
        [booking.get("offeringId"), booking.get("playerId"), status, clock.business_now()],
    )


async def last_method(db: Db, booking: Booking, options: list[TimedPayOption]) -> PayMethod | None:
    return await suggested_method(
        db,
        [o["method"] for o in options],
        user_id=booking.get("bookedByUserId", ""),
        provider_id=booking.get("providerId", ""),
        offering_id=booking.get("offeringId"),
        player_id=booking.get("playerId"),
        except_id=booking.get("id"),
    )


async def day_before_line(db: Db, booking: Booking, session: SessionView, confirmed: list[SeriesSession]) -> str:
    card = await pay_core.default_payment_method(db, booking.get("bookedByUserId", ""))
    fee = fees.processing_fee_cents(booking.get("priceCents", 0))
    amount = format.card_with_fee(booking.get("priceCents", 0), fee)
    charged = await db.query(repo.CHARGED_IDS, [[c["id"] for c in confirmed]])
    charged_ids = {x["id"] for x in charged}
    now_entry = next((c for c in confirmed if c["id"] in charged_ids), None)
    window = format.window_text(session.get("cancelWindowHours", 0))
    if now_entry:
        return fill(
            INVITE_COPY["cardNowRest"],
            date=time.format_date_time(now_entry["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None}),
            amount=format.format_money(booking.get("priceCents", 0) + fee),
            window=window,
        )
    if card:
        brand = card.get("brand")
        label = f" ({(brand[0].upper() + brand[1:] if brand else 'Card')} •••• {card.get('last4')})" if card else ""
    else:
        label = ""
    return fill(INVITE_COPY["cardDayBefore"], card=label, amount=amount, window=window)


async def suggested_method(
    db: Db,
    methods: list[PayMethod],
    *,
    user_id: str,
    provider_id: str,
    offering_id: str | None = None,
    player_id: str | None = None,
    except_id: str | None = None,
) -> Literal["card", "venmo", "zelle", "cash"] | None:
    if len(methods) == 1:
        return methods[0]
    if offering_id and player_id:
        series = await db.query(
            repo.SUGGESTED_SERIES + " AND " + repo.CHOSEN_STATUSES + repo.CHOSEN_TAIL,
            [offering_id, player_id, except_id],
        )
        found = next((r["method"] for r in series if r["method"] in methods), None)
        if found is not None:
            return found
    rows = await db.query(
        repo.SUGGESTED_USER + " AND " + repo.CHOSEN_STATUSES + repo.CHOSEN_TAIL,
        [user_id, provider_id, except_id],
    )
    return next((r["method"] for r in rows if r["method"] in methods), None)
