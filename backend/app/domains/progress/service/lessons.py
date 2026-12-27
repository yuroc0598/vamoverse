from __future__ import annotations

import re
import unicodedata
from datetime import datetime
from typing import Literal

from app.core import text
from app.core.db import Db, tx
from app.core.errors import AppError, fail
from app.core.whitespace import SPACE
from app.domains.coaches.repo.blocks import blocks_any
from app.domains.progress.repo import lessons as repo
from app.domains.progress.service.lesson_clock import lesson_now
from app.domains.progress.service.progress import booking_tags, focus_view, progress_for, session_focus, set_level, set_session_focus
from app.domains.progress.types import (
    HistoryLessonRow,
    HistoryRow,
    LessonPayment,
    LessonRow,
    LessonView,
    LessonWhenTexts,
    RosterLine,
    RosterRow,
    Skill,
    Viewer,
)
from app.domains.students.service.blocks import lock_block_pair
from app.shared.format import payment_label
from app.shared.time import format_date_time, format_time
from app.shared.time_base import parse, zone_info
from app.shared.wording import ERROR_REASONS

NOTE_MAX = 2000

RECAP_PREVIEW_MAX = 80

GROUP_KINDS = ["group", "semi_private"]

PAID_STATES = {"paid", "paid_external", "credit", "waived", "none", "refunded"}


def paid_state(payment_status: str, sent_method: str | None, sent_at: datetime | None) -> Literal["paid", "reported", "not_paid"]:
    if sent_method and sent_at and payment_status not in PAID_STATES:
        return "reported"
    return "paid" if payment_status in PAID_STATES else "not_paid"


def lesson_payment(row: LessonRow | RosterRow, role: str) -> LessonPayment:
    payment: LessonPayment = {
        "status": row["paymentStatus"],
        "text": payment_label(row["paymentStatus"], row["payMethod"]),
        "paidState": paid_state(row["paymentStatus"], row["sentMethod"], row["sentAt"]),
    }
    if role != "coach" or row["paymentStatus"] not in ("due", "failed", "charging"):
        return payment
    open_cents, sent = row["openCents"], row["sentCents"]
    return {**payment, "seenCents": max(open_cents, sent), "gotItCents": sent if 0 < sent < open_cents else open_cents}


_CONTROLS = re.compile("[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]")

_CONTINUE_CHARS = {"\u200d", "\ufe0e", "\ufe0f"}

_SPACE_RUN = re.compile(f"[{re.escape(SPACE)}]+")


def _continues(ch: str) -> bool:
    return ch in _CONTINUE_CHARS or "\U0001f3fb" <= ch <= "\U0001f3ff" or "\ue0020" <= ch <= "\ue007f" or unicodedata.category(ch).startswith("M")


def _regional(ch: str) -> bool:
    return "\U0001f1e6" <= ch <= "\U0001f1ff"


def normalize_note(raw: str | None) -> str | None:
    if raw is None:
        return None
    parsed = text.trim(re.sub(r"\r\n?", "\n", raw))
    if not parsed:
        return None
    if text.well_formed(parsed) != parsed or _CONTROLS.search(parsed) is not None:
        raise AppError("invalid_input", ERROR_REASONS["note_invalid"], {"reason": "note_invalid", "field": "note"})
    if len(parsed) > NOTE_MAX:
        raise AppError("invalid_input", ERROR_REASONS["note_too_long"], {"reason": "note_too_long", "field": "note", "max": NOTE_MAX})
    return parsed


def _when_texts(starts_at: datetime, ends_at: datetime, timezone: str, now: datetime) -> LessonWhenTexts:
    zone = zone_info(timezone)
    same_year = parse(starts_at).astimezone(zone).year == now.astimezone(zone).year
    date_options: dict[str, str | None] = {"weekday": None, "month": "short", "day": "numeric", "hour": None, "minute": None}
    if not same_year:
        date_options["year"] = "numeric"
    return {
        "dateText": format_date_time(starts_at, timezone, date_options),
        "weekdayText": format_date_time(starts_at, timezone, {"weekday": "short", "month": None, "day": None, "hour": None, "minute": None}),
        "timeText": f"{format_time(starts_at, timezone)} – {format_time(ends_at, timezone)}",
    }


def _completed(row: LessonRow, now: datetime) -> bool:
    return row["status"] != "cancelled" and row["endsAt"] <= now


def _role_of(row: LessonRow, viewer: Viewer) -> Literal["coach", "learner"] | None:
    if viewer.get("providerId") and viewer["providerId"] == row["providerId"] and viewer["userId"] == row["providerUserId"]:
        return "coach"
    if viewer["userId"] == row["playerUserId"] or viewer["userId"] == row["guardianUserId"]:
        return "learner"
    return None


def _not_found() -> AppError:
    return fail.not_found("Lesson")


async def _blocked_by_coach(db: Db, row: LessonRow, viewer: Viewer) -> bool:
    ids = [x for x in (viewer["userId"], row["playerUserId"], row["guardianUserId"]) if x]
    return await blocks_any(db, row["providerId"], ids)


async def _person_blocked(db: Db, row: LessonRow) -> bool:
    if not row["contactUserId"]:
        return False
    return await repo.person_blocked(db, row["providerId"], row["providerUserId"], row["contactUserId"])


async def _participant_photo(db: Db, row: LessonRow, role: str) -> str | None:
    if role == "coach":
        return await repo.coach_photo(db, row["playerId"], row["providerId"])
    return await repo.own_photo(db, row["playerId"])


async def _roster_of(db: Db, row: LessonRow, viewer: Viewer, role: str) -> list[RosterLine]:
    rows = await repo.lesson_roster(db, row["sessionId"], row["providerUserId"], row["providerId"], viewer["userId"], role)
    lines: list[RosterLine] = [
        {
            "bookingId": r["bookingId"],
            "playerId": r["playerId"],
            "name": r["name"],
            "guardianName": r["guardianName"],
            "attendance": r["attendance"],
            "payment": lesson_payment(r, role),
            "photoUrl": r["photoUrl"],
        }
        for r in rows
    ]
    return lines


async def lesson_past(db: Db, viewer: Viewer, session_id: str, player_id: str, now: datetime | None = None) -> LessonView:
    now = lesson_now() if now is None else now
    row = await repo.load_lesson(db, session_id, player_id)
    if row is None or row["removed"] or row["status"] == "cancelled":
        raise _not_found()
    role = _role_of(row, viewer)
    if role is None:
        raise _not_found()
    if role == "learner" and await _blocked_by_coach(db, row, viewer):
        raise _not_found()
    if await _person_blocked(db, row):
        raise _not_found()
    done = _completed(row, now)
    hitting = row["kind"] == "hitting"
    may_edit = role == "coach" and done and not hitting
    base: LessonView = {
        "role": role,
        "mayEdit": may_edit,
        "progressAvailable": not hitting,
        "session": {
            "id": row["sessionId"],
            "offeringId": row["offeringId"],
            "kind": row["kind"],
            "title": row["title"],
            "startsAt": row["startsAt"],
            "endsAt": row["endsAt"],
            "timeZone": row["timezone"],
            **_when_texts(row["startsAt"], row["endsAt"], row["timezone"], now),
            "court": {"name": row["courtName"], "status": row["courtStatus"]},
        },
        "participant": {
            "bookingId": row["bookingId"],
            "playerId": row["playerId"],
            "name": row["playerName"],
            "guardianName": row["guardianName"],
            "attendance": row["bookingStatus"],
            "payment": lesson_payment(row, role),
            "photoUrl": await _participant_photo(db, row, role),
        },
    }
    if hitting:
        return base
    skills = (await session_focus(db, [session_id])).get(session_id, [])
    progress = await progress_for(db, player_id, False)
    shared: LessonView = {
        **base,
        "workedOn": focus_view(skills),
        "radar": [{"skill": a["skill"], "label": a["label"], "tier": a["tier"], "tierLabel": a["tierLabel"]} for a in progress["axes"]],
    }
    saved = await repo.lesson_note(db, session_id, player_id)
    if role == "learner":
        learner: LessonView = {**shared, "note": saved}
        return learner
    out: LessonView = {**shared}
    if done:
        out["note"] = saved
        out["noteMax"] = NOTE_MAX
    out["levels"] = await progress_for(db, player_id, may_edit)
    out["playerTags"] = await booking_tags(db, row["bookingId"])
    if row["kind"] in GROUP_KINDS:
        out["roster"] = await _roster_of(db, row, viewer, role)
    return out


async def _authorize_edit(t: Db, viewer: Viewer, session_id: str, player_id: str, now: datetime) -> LessonRow:
    probe = await repo.load_lesson(t, session_id, player_id)
    if probe is not None and probe["contactUserId"]:
        await lock_block_pair(t, probe["providerUserId"], probe["contactUserId"])
    row = await repo.load_lesson(t, session_id, player_id, "FOR SHARE OF s")
    if row is None or row["removed"] or row["status"] == "cancelled" or _role_of(row, viewer) != "coach" or await _person_blocked(t, row):
        raise _not_found()
    if row["kind"] == "hitting":
        raise fail.bad_request(ERROR_REASONS["hitting_no_progress"], {"reason": "hitting_no_progress"})
    if not _completed(row, now):
        raise fail.conflict(ERROR_REASONS["lesson_not_completed"], {"reason": "lesson_not_completed"})
    return row


async def lesson_set_worked_on(viewer: Viewer, session_id: str, player_id: str, skills: list[Skill], now: datetime | None = None) -> LessonView:
    now = lesson_now() if now is None else now
    async with tx() as t:
        await _authorize_edit(t, viewer, session_id, player_id, now)
        provider = viewer.get("providerId")
        assert provider is not None
        await set_session_focus(t, provider, viewer["userId"], session_id, skills)
        return await lesson_past(t, viewer, session_id, player_id, now)


async def lesson_save_note(viewer: Viewer, session_id: str, player_id: str, raw: str | None, now: datetime | None = None) -> LessonView:
    note = normalize_note(raw)
    now = lesson_now() if now is None else now
    async with tx() as t:
        row = await _authorize_edit(t, viewer, session_id, player_id, now)
        if note is None:
            await repo.delete_lesson_note(t, session_id, player_id)
        else:
            await repo.upsert_lesson_note(t, session_id, player_id, row["providerId"], note)
        return await lesson_past(t, viewer, session_id, player_id, now)


async def lesson_set_level(viewer: Viewer, session_id: str, player_id: str, skill: Skill, tier: int, now: datetime | None = None) -> LessonView:
    now = lesson_now() if now is None else now
    async with tx() as t:
        await _authorize_edit(t, viewer, session_id, player_id, now)
        provider = viewer.get("providerId")
        assert provider is not None
        await set_level(t, provider, player_id, skill, tier)
        return await lesson_past(t, viewer, session_id, player_id, now)


def recap_preview(note: str | None) -> str | None:
    found = next((text.trim(_SPACE_RUN.sub(" ", part)) for part in re.split(r"\r\n?|\n", note or "") if text.trim(_SPACE_RUN.sub(" ", part))), None)
    if found is None:
        return None
    chars = list(found)
    if len(chars) <= RECAP_PREVIEW_MAX:
        return found
    cut = RECAP_PREVIEW_MAX - 1

    def splits(at: int) -> bool:
        if _continues(chars[at]) or chars[at - 1] == "\u200d":
            return True
        if not _regional(chars[at]) or not _regional(chars[at - 1]):
            return False
        run = 0
        while at - 1 - run >= 0 and _regional(chars[at - 1 - run]):
            run += 1
        return run % 2 == 1

    while cut > 1 and splits(cut):
        cut -= 1
    return f"{''.join(chars[:cut]).rstrip(SPACE)}…"


async def _history_rows(db: Db, rows: list[HistoryLessonRow], now: datetime) -> list[HistoryRow]:
    focus = await session_focus(db, [r["sessionId"] for r in rows if r["kind"] != "hitting"])
    out = []
    for r in rows:
        teaches = r["kind"] != "hitting"
        out.append(
            {
                "sessionId": r["sessionId"],
                "playerId": r["playerId"],
                "title": r["title"],
                "kind": r["kind"],
                **_when_texts(r["startsAt"], r["endsAt"], r["timezone"], now),
                "paymentText": payment_label(r["paymentStatus"], r["payMethod"]),
                "hasRecap": teaches and r["hasRecap"],
                "workedOnText": focus_view(focus.get(r["sessionId"], []))["text"] if teaches else None,
                "recapPreview": recap_preview(r["recapNote"]) if teaches else None,
                "photoUrl": r["photoUrl"],
            }
        )
    return out


async def coach_lesson_history(db: Db, provider_id: str, player_id: str, now: datetime | None = None) -> list[HistoryRow]:
    now = lesson_now() if now is None else now
    return await _history_rows(db, await repo.history(db, "s.provider_id = $3", player_id, now, [provider_id]), now)


async def learner_lesson_history(db: Db, viewer: Viewer, player_id: str, now: datetime | None = None) -> list[HistoryRow]:
    now = lesson_now() if now is None else now
    player = await repo.player_contact(db, player_id)
    if player is None or player["removed"] or (viewer["userId"] != player["userId"] and viewer["userId"] != player["guardianUserId"]):
        raise _not_found()
    ids = [x for x in (viewer["userId"], player["userId"], player["guardianUserId"]) if x]
    return await _history_rows(
        db,
        await repo.history(
            db,
            "NOT EXISTS (SELECT 1 FROM provider_blocks pb WHERE pb.provider_id = s.provider_id AND pb.user_id = ANY($3::text[]))",
            player_id,
            now,
            [ids],
        ),
        now,
    )
