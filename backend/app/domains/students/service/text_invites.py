from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import AppError, fail
from app.core.ids import new_id
from app.core.text import fill
from app.domains.accounts.service.contact import normalize_phone
from app.domains.schedule.service.phone_invites import player_with_phone, refuse_own_number, text_invite
from app.domains.students.repo import text_invites as repo
from app.domains.students.service.blocks import either_blocked, is_blocked
from app.shared.phone import format_phone
from app.shared.wording import PHONE_INVITE_COPY

if TYPE_CHECKING:
    from app.domains.students.schemas import TextInvites
    from app.domains.students.types import CoachRef, TextInviteResult

MAX_PENDING_INVITES = 2000


def _phone_of(name: str | None, raw: str, i: int) -> str:
    try:
        phone = normalize_phone(raw)
        if phone:
            return phone
    except Exception:
        pass
    raise AppError(
        "invalid_input",
        fill(PHONE_INVITE_COPY["badPhone"], name=name) if name else PHONE_INVITE_COPY["badPhoneNoName"],
        {"reason": "invalid_phone", "field": f"people.{i}.phone"},
    )


async def _hold_invite(db: Db, provider_id: str, name: str, phone: str) -> str:
    await db.query(repo.HOLD_INVITE_SQL, [new_id("inv"), provider_id, name, phone])
    return (await db.query(repo.HELD_INVITE_SQL, [provider_id, phone]))[0]["id"]


async def text_invites(db: Db, coach: CoachRef, data: TextInvites) -> TextInviteResult:
    seen: dict[str, str] = {}
    for i, p in enumerate(data.people):
        phone = _phone_of(p.name, p.phone, i)
        await refuse_own_number(db, coach["userId"], phone)
        seen[phone] = p.name if p.name is not None else format_phone(phone) or phone
    people = list(seen.items())
    pending = (await db.query(repo.PENDING_COUNT_SQL, [coach["providerId"]]))[0]["n"]
    if pending + len(people) > MAX_PENDING_INVITES:
        raise fail.conflict(f"You can have up to {MAX_PENDING_INVITES} pending invites. Remove some first.")
    texted = 0
    for phone, name in people:
        account = await player_with_phone(db, phone)
        if account is not None:
            quiet = (
                account["userId"] == coach["userId"]
                or await is_blocked(db, coach["providerId"], account["userId"])
                or await either_blocked(db, coach["userId"], account["userId"])
            )
        else:
            quiet = False
        invite_id = await _hold_invite(db, coach["providerId"], name, phone)
        if not (await text_invite(db, invite_id, account["userId"] if account else None, "join", not quiet)).get("capped"):
            texted += 1
    if texted == len(people):
        message = PHONE_INVITE_COPY["sent"] if texted == 1 else PHONE_INVITE_COPY["sentMany"]
    elif texted == 0:
        message = PHONE_INVITE_COPY["sentNone"]
    else:
        message = fill(PHONE_INVITE_COPY["sentSome"], n=str(texted))
    return {"invited": len(people), "texted": texted, "message": message}
