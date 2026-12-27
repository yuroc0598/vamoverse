from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo import invite_texts as repo
from app.domains.bookings.service.booking_rule import rule_from
from app.shared import format, time
from app.shared.format_groups import name_list
from app.shared.wording import INVITE_COPY

if TYPE_CHECKING:
    from app.domains.bookings.types import Booking, SeriesSession, TimedPayOption
    from app.domains.schedule.types import SessionView
    from app.shared.types import PayMethod


def day_label(session: SessionView) -> str:
    return time.format_date_time(session["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None})


def possessive(names: list[str]) -> str:
    if len(names) == 1:
        return f"{names[0]}’s"
    return f"{', '.join(names[:-1]) + ', ' if len(names) > 2 else ''}{' and '.join(names[-2:])}’s"


def cancel_entry_label(names: list[str], n: int, is_self: bool) -> str:
    if is_self:
        return fill(INVITE_COPY["cancelAll"], n=str(n))
    if len(names) > 1:
        return fill(INVITE_COPY["cancelAllPlayers"], whose=possessive(names))
    whose = possessive(names)
    if n == 1:
        return fill(INVITE_COPY["cancelOneOf"], whose=whose)
    if n == 2:
        return fill(INVITE_COPY["cancelBothOf"], whose=whose)
    return fill(INVITE_COPY["cancelAllOf"], n=str(n), whose=whose)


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
    card = {row["id"]: row for row in await db.query(repo.CARD_PER_DATE, [[c["id"] for c in confirmed]])}
    now_entry = next((c for c in confirmed if c["id"] in card and card[c["id"]]["charged"]), None)
    window = format.window_text(rule_from(booking, session)["cancelWindowHours"])

    def heads(entries: list[SeriesSession]) -> str:
        return name_list([time.format_date_time(c["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None}) for c in entries])

    charged = [c for c in confirmed if c["id"] in card]
    if now_entry:
        now = card[now_entry["id"]]
        return fill(
            INVITE_COPY["cardNowRest"],
            date=time.format_date_time(now_entry["startsAt"], session["timezone"], {"weekday": None, "hour": None, "minute": None}),
            amount=format.format_money(now["priceCents"] + now["feeCents"]),
            window=window,
        )
    if charged and len(card) < len(confirmed):
        sums = {(card[c["id"]]["priceCents"], card[c["id"]]["feeCents"]) for c in charged}
        if len(sums) != 1:
            return fill(INVITE_COPY["cardDayBeforeDates"].replace(" {amount}", ""), card="", window=window, dates=heads(charged))
        [(price, fee)] = sums
        return fill(INVITE_COPY["cardDayBeforeDates"], card="", amount=format.card_with_fee(price, fee), window=window, dates=heads(charged))
    sums = {(row["priceCents"], row["feeCents"]) for row in card.values()}
    if len(sums) != 1:
        return fill(INVITE_COPY["cardDayBefore"].replace(" {amount}", ""), card="", window=window)
    [(price, fee)] = sums
    return fill(INVITE_COPY["cardDayBefore"], card="", amount=format.card_with_fee(price, fee), window=window)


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
