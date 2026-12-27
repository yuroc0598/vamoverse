from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Literal

from app.core import clock
from app.core import text as textmod
from app.core.db import Db, maybe_one, tx
from app.domains.bookings.service.allocation_holds import let_go_held_booking
from app.domains.events.service.waitlist import let_go_held_registration
from app.domains.payments.repo import holds as repo
from app.domains.settlement.service.settlement import run_effects
from app.shared.format_groups import name_list
from app.shared.format_money import format_money
from app.shared.time import format_time
from app.shared.wording import HOLD_COPY

if TYPE_CHECKING:
    from app.domains.payments.types import HeldNotice, HeldReleased


def _clock(at: datetime, time_zone: str) -> str:
    return format_time(at, time_zone).replace("\u202f", " ")


def _held_notice(expires_at: datetime | None, time_zone: str, now: int) -> HeldNotice | None:
    if expires_at is None or clock.ms(expires_at) <= now:
        return None
    return {
        "expiresAt": expires_at,
        "text": textmod.fill(HOLD_COPY["held"], time=_clock(expires_at, time_zone)),
        "payLabel": HOLD_COPY["payNow"],
        "letGoLabel": HOLD_COPY["letGo"],
    }


async def held_for(
    db: Db,
    col: Literal["booking_id", "registration_id"],
    record_id: str,
    expires_at: datetime | None,
    time_zone: str,
    kid: str | None,
    now: int | None = None,
    *,
    saves_next: bool = False,
) -> HeldNotice | None:
    at_ms = now if now is not None else clock.ms(clock.now())
    base = _held_notice(expires_at, time_zone, at_ms)
    if base is None or expires_at is None:
        return None
    pending = await maybe_one(db, repo.held_group_sql("booking_id" if col == "booking_id" else "registration_id"), [record_id])
    words: list[str] = []
    for n in pending["names"] if pending else []:
        if not n:
            continue
        parts = textmod.split_words(textmod.trim(n))
        words.append(parts[0] if parts else "")
    names = list(dict.fromkeys(words))
    if len(names) > 1:
        whose = textmod.fill(HOLD_COPY["several"], names=name_list(names))
    elif kid:
        whose = textmod.fill(HOLD_COPY["kids"], kid=kid)
    else:
        whose = HOLD_COPY["your"]

    def fill(template: str) -> str:
        return textmod.fill(template, whose=whose, time=_clock(expires_at, time_zone))

    if saves_next if pending is None else pending["purpose"] == "card_setup":
        return {**base, "text": fill(HOLD_COPY["saveToKeep"]), "payLabel": HOLD_COPY["saveCard"]}
    if pending is not None and pending["cents"] > 0:
        return {
            **base,
            "text": textmod.fill(HOLD_COPY["payToKeep"], whose=whose, time=_clock(expires_at, time_zone), amount=format_money(pending["cents"])),
        }
    return base


async def release_checkout(db: Db, user_id: str, booking_id: str | None = None, registration_id: str | None = None) -> HeldReleased:
    async with tx() as t:
        effects = await let_go_held_booking(t, user_id, booking_id) if booking_id else await let_go_held_registration(t, user_id, registration_id or "")
    await run_effects(db, effects)
    return {"released": True, "message": HOLD_COPY["letGoDone"]}
