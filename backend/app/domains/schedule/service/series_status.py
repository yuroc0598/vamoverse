from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.core.text import fill
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.schedule.repo import series_status as repo
from app.domains.schedule.repo import session_edit as edit_repo
from app.shared import format as fmt
from app.shared.names import first_name
from app.shared.phone import format_phone
from app.shared.wording import COACH_CALENDAR_COPY, SERIES_STATUS_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import SessionInvitee


def _student_text(s: dict[str, object], repeating: bool) -> str:
    if not s["confirmed"]:
        return fill(SERIES_STATUS_COPY["notConfirmed"], name=s["name"])
    if s["confirmed"] != s["total"]:
        return fill(SERIES_STATUS_COPY["someConfirmed"], name=s["name"], confirmed=s["confirmed"], total=s["total"])
    if repeating:
        return fill(SERIES_STATUS_COPY["allConfirmed"], name=s["name"], total=s["total"])
    return fill(SERIES_STATUS_COPY["booked"], name=s["name"])


async def series_statuses(db: Db, offering_ids: list[str]) -> dict[str, str]:
    if not offering_ids:
        return {}
    rows = await db.query(repo.STUDENT_COUNTS_SQL, [offering_ids, clock.business_now()])
    out: dict[str, list[str]] = {}
    for r in rows:
        out.setdefault(r["offeringId"], []).append(_student_text(r, bool(r["repeating"])))
    return {k: ", ".join(v) for k, v in out.items()}


async def invite_text(db: Db, *, offering_id: str | None = None, session_id: str | None = None) -> str | None:
    rows = await db.query(repo.invited_names_sql(session_id is not None), [session_id if session_id is not None else offering_id, clock.business_now()])
    names = [r["name"] for r in rows]
    if not names:
        return None
    return fill(SERIES_STATUS_COPY["invited"], who=fmt.name_list(names))


async def session_who(db: Db, session_ids: list[str]) -> dict[str, str]:
    if not session_ids:
        return {}
    rows = await db.query(repo.SESSION_WHO_SQL, [session_ids, COACH_CALENDAR_COPY["invitedWho"]])
    out = {r["sessionId"]: r["text"] for r in rows}
    for g in await db.query(repo.GONE_NAMES_SQL, [session_ids]):
        if g["sessionId"] not in out:
            out[g["sessionId"]] = fill(COACH_CALENDAR_COPY["cancelledBy"], name=g["names"])
    return out


async def empty_invite_dates(db: Db, offering_id: str) -> list[str]:
    rows = await db.query(repo.empty_invite_sql(OPEN_SQL), [offering_id, clock.business_now()])
    return [r["id"] for r in rows]


async def session_invitees(db: Db, session_ids: list[str]) -> dict[str, list[SessionInvitee]]:
    out: dict[str, list[SessionInvitee]] = {}
    if not session_ids:
        return out
    for r in await db.query(edit_repo.INVITED_SQL, [session_ids]):
        out.setdefault(r["sessionId"], []).append(
            {
                "bookingId": r["bookingId"],
                "inviteId": None,
                "name": first_name(r["booker"]) if r["guardian"] else first_name(r["playerName"]),
                "kid": first_name(r["playerName"]) if r["guardian"] else None,
                "phone": None,
            }
        )
    now = clock.ms(clock.business_now())
    rows = await db.query(edit_repo.PHONE_WAITING_SQL, [session_ids])
    phones: dict[str, dict[str, str]] = {}
    first_session: dict[str, str] = {}
    for r in rows:
        phones.setdefault(r["offeringId"], {})[r["phone"]] = r["inviteId"]
        if r["offeringId"] not in first_session and clock.ms(r["startsAt"]) > now:
            first_session[r["offeringId"]] = r["sessionId"]
    for offering_id, by_phone in phones.items():
        target = first_session.get(offering_id)
        if not target:
            continue
        lst = out.setdefault(target, [])
        for phone, invite_id in by_phone.items():
            lst.append({"bookingId": None, "inviteId": invite_id, "name": "", "kid": None, "phone": format_phone(phone)})
    return out
