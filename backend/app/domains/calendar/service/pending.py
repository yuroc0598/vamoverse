from __future__ import annotations

from datetime import datetime
from typing import cast

from app.core.db import Db
from app.domains.accounts.types import Actor
from app.domains.bookings.service import move_views
from app.domains.bookings.service.records import as_dt
from app.domains.calendar.repo import pending as repo
from app.domains.calendar.service.calendar_text import short_range, time_range_text, zone_name
from app.domains.calendar.types import BookingItem, Entry, ListItem, SignupItem, TeachItem, ZoneStamp
from app.shared import time as time_


def place_at(view_tz: str | None, tz: str, at: datetime, ends_at: datetime) -> ZoneStamp:
    shown = view_tz or tz
    date = time_.zoned_parts(at, shown)["date"]
    note = None
    if view_tz and view_tz != tz:
        note = f"{short_range(at, ends_at, tz)} {zone_name(tz)}"
        if time_.zoned_parts(at, tz)["date"] != date:
            note = f"{time_.format_date_time(at, tz, {'hour': None, 'minute': None})} · {note}"
    return {
        "timezone": tz,
        "zoneNote": note,
        "date": date,
        "timeText": time_range_text(at, ends_at, shown),
    }


async def attach_pending_moves(db: Db, actor: Actor, items: list[ListItem], view_tz: str | None) -> None:
    user_id = actor.get("userId", "")
    fresh = [i for i in items if "pendingMove" in i and not i["id"].endswith("#new") and i["pendingMove"] is None]
    mine = [i for i in fresh if not i["id"].startswith("booking:") and not i["id"].startswith("signup:")]
    booking_sids = list({str(i["link"]["sessionId"]) for i in fresh if i["id"].startswith("booking:") and i["link"]["sessionId"]})
    teach_sids = list({str(i["link"]["sessionId"]) for i in mine if i["link"]["sessionId"]})
    teach_days = list({str(i["link"]["dayId"]) for i in mine if i["link"]["dayId"]})
    signup_days = list({str(i["link"]["dayId"]) for i in fresh if i["id"].startswith("signup:") and i["link"]["dayId"]})

    moves = await move_views.pending_for_sessions(db, booking_sids, user_id, coach=False)
    moves.update(await move_views.pending_for_sessions(db, teach_sids, user_id, coach=True))
    moves.update(await move_views.pending_for_days(db, teach_days, user_id, coach=True))
    moves.update(await move_views.pending_for_days(db, signup_days, user_id, coach=False))
    if not moves:
        return
    dupes: list[ListItem] = []
    for item in fresh:
        target = cast("BookingItem | TeachItem | SignupItem", item)
        key = target["link"]["dayId"] or target["link"]["sessionId"]
        if key is None or key not in moves:
            continue
        pm = moves[key]
        target["pendingMove"] = pm
        if "time" in pm["changes"] and pm["newStartsAt"] is not None and pm["newEndsAt"] is not None:
            twin = cast(
                "BookingItem | TeachItem | SignupItem",
                {
                    **target,
                    "id": f"{target['id']}#new",
                    "startsAt": pm["newStartsAt"],
                    "endsAt": pm["newEndsAt"],
                    **place_at(view_tz, target["timezone"], as_dt(pm["newStartsAt"]), as_dt(pm["newEndsAt"])),
                    "pendingMove": {**pm, "which": "new"},
                },
            )
            dupes.append(twin)
    items.extend(dupes)


async def attach_pending_entries(db: Db, user_id: str, entries: list[Entry], time_zone: str) -> None:
    booking_ids = list({e["item"]["link"]["bookingId"] for e in entries if e["item"]["id"].startswith("booking:") and e["item"]["link"]["bookingId"]})
    own_sessions = {r["id"]: r["sessionId"] for r in await db.query(repo.SESSIONS_FOR_BOOKINGS, [booking_ids])} if booking_ids else {}
    booking_sids = list({own_sessions[b] for b in booking_ids if own_sessions.get(b)})
    teach_sids = list({str(e["item"]["link"]["sessionId"]) for e in entries if e["item"]["link"]["sessionId"]})
    day_ids = list({str(e["item"]["link"]["dayId"]) for e in entries if e["item"]["link"]["dayId"]})
    moves = await move_views.pending_for_sessions(db, booking_sids, user_id, coach=False)
    moves.update(await move_views.pending_for_sessions(db, teach_sids, user_id, coach=True))
    moves.update(await move_views.pending_for_days(db, day_ids, user_id, coach=True))
    if not moves:
        return
    twins: list[Entry] = []
    for entry in entries:
        item = entry["item"]
        sid = item["link"]["sessionId"] or own_sessions.get(item["link"]["bookingId"] or "")
        key = item["link"]["dayId"] or sid
        if key is None or key not in moves:
            continue
        pm = moves[key]
        item["pendingMove"] = pm
        if "time" in pm["changes"] and pm["newStartsAt"] is not None and pm["newEndsAt"] is not None:
            placed = place_at(time_zone, time_zone, as_dt(pm["newStartsAt"]), as_dt(pm["newEndsAt"]))
            twin = cast(
                "Entry",
                {
                    **entry,
                    "date": placed["date"],
                    "item": {
                        **item,
                        "id": f"{item['id']}#new",
                        "startsAt": pm["newStartsAt"],
                        "endsAt": pm["newEndsAt"],
                        **placed,
                        "pendingMove": {**pm, "which": "new"},
                    },
                },
            )
            twins.append(twin)
    entries.extend(twins)


def same_session_or_day(a: ListItem, b: ListItem) -> bool:
    return (a["link"]["sessionId"] is not None and a["link"]["sessionId"] == b["link"]["sessionId"]) or (
        a["link"]["dayId"] is not None and a["link"]["dayId"] == b["link"]["dayId"]
    )
