from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.bookings.repo.status import OPEN_SQL, OPEN_STATUSES
from app.domains.schedule.repo import series_status as repo
from app.domains.schedule.repo import session_edit as edit_repo
from app.domains.schedule.repo import sessions as session_repo
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.phone import format_phone
from app.shared.wording import COACH_CALENDAR_COPY, SERIES_STATUS_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import ChangeCounts, SessionInvitee, SessionView


def _student_text(s: dict[str, object], repeating: bool) -> str:
    if not s["confirmed"]:
        return fill(SERIES_STATUS_COPY["notConfirmed"], name=s["name"])
    if s["confirmed"] != s["total"]:
        return fill(SERIES_STATUS_COPY["someConfirmed"], name=s["name"], confirmed=s["confirmed"], total=s["total"])
    if repeating:
        return fill(SERIES_STATUS_COPY["allConfirmed"], name=s["name"], total=s["total"])
    return fill(SERIES_STATUS_COPY["booked"], name=s["name"])


def with_started(row: SessionView) -> SessionView:
    row["started"] = clock.ms(row["startsAt"]) <= clock.ms(clock.business_now())
    return row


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
        if r["sessionScoped"]:
            out.setdefault(r["sessionId"], []).append(
                {"bookingId": None, "inviteId": r["inviteId"], "name": "", "kid": None, "phone": format_phone(r["phone"])}
            )
            continue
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


async def change_counts(db: Db, session_id: str) -> ChangeCounts:
    changes = await db.query(edit_repo.CHANGE_COUNTS_SQL, [session_id, list(OPEN_STATUSES)])
    first = changes[0] if changes else None
    rev = first["rev"] if first else None
    return {
        "rev": clock.iso(rev) if rev else None,
        "pending": first["pending"] if first else 0,
        "accepted": first["accepted"] if first else 0,
        "declined": first["declined"] if first else 0,
    }


_PLAY_NOUNS = {
    "private": "private lesson",
    "semi_private": "semi-private lesson",
    "group": "group lesson",
    "hitting": "paid hitting session",
    "camp": "camp",
    "tournament": "tournament",
}


def _clash_range(starts_at: Any, ends_at: Any, tz: str) -> str:
    def part(t: str) -> tuple[int, str, str]:
        h, m = (int(v) for v in t.split(":"))
        return h % 12 or 12, f":{m:02d}" if m else "", "AM" if h < 12 else "PM"

    a = part(ttime.zoned_parts(starts_at, tz)["time"])
    b = part(ttime.zoned_parts(ends_at, tz)["time"])
    if a[2] == b[2]:
        return f"{a[0]}{a[1]}–{b[0]}{b[1]} {b[2]}"
    return f"{a[0]}{a[1]} {a[2]}–{b[0]}{b[1]} {b[2]}"


async def session_clash(db: Db, provider_id: str, coach_user_id: str, self_id: str, starts_at: Any, ends_at: Any, tz: str, live: bool) -> str | None:
    if not live:
        return None
    rows = await db.query(session_repo.CLASH_SQL, [provider_id, self_id, ends_at, starts_at, coach_user_id])
    if not rows:
        return None
    out = []
    for row in rows:
        span = _clash_range(row["startsAt"], row["endsAt"], tz)
        if row["side"] == "teach":
            out.append(f"Clashes with your {row['title']}, {span}")
        else:
            out.append(f"Clashes with your {_PLAY_NOUNS[row['kind']]} with {first_name(row['coach'])}, {span}")
    return " · ".join(out)


async def event_day_clash(db: Db, provider_id: str, row: dict[str, Any]) -> str | None:
    if row["dayStatus"] != "scheduled":
        return None
    tz_row = await maybe_one(db, edit_repo.PROVIDER_TZ_SQL, [provider_id])
    assert tz_row is not None
    return await session_clash(db, provider_id, row["providerUserId"], row["dayId"], row["startsAt"], row["endsAt"], str(tz_row["tz"]), True)
