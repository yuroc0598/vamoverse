from __future__ import annotations

from typing import TYPE_CHECKING, Any, TypedDict

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.chat.repo import message_details as repo
from app.domains.chat.service.members import member_photo
from app.domains.chat.types import Shown, UpdateButton, UpdateButtons
from app.shared.wording import CHAT_UPDATE_ACTIONS, CHAT_UPDATE_SECOND_ACTIONS

if TYPE_CHECKING:
    from app.domains.chat.types import InviteKind, InviteState, MessageRow, ThreadPhotoTile, ViewerThreadIds

THREAD_TILE_CAP = 4

INVITE_BOOKING_KIND: dict[str, InviteKind] = {"private": "private", "semi_private": "private", "group": "group", "hitting": "hitting"}

INVITE_EVENT_KIND: dict[str, InviteKind] = {"camp": "camp", "match": "tournament"}


class TileRow(TypedDict):
    id: str
    viewerHost: bool


async def group_photo_tiles(db: Db, viewer_user_id: str, rows: list[TileRow]) -> dict[str, list[ThreadPhotoTile]]:
    out: dict[str, list[ThreadPhotoTile]] = {}
    if not rows:
        return out
    host_of = {r["id"]: r["viewerHost"] for r in rows}
    members = await db.query(
        repo.PHOTO_TILE_MEMBERS_SQL,
        [[r["id"] for r in rows], viewer_user_id],
    )
    for m in members:
        tiles = out.setdefault(m["conversationId"], [])
        if len(tiles) >= THREAD_TILE_CAP:
            continue
        tiles.append(
            {
                "photoUrl": member_photo(
                    host_of.get(m["conversationId"], False),
                    Shown(mine=False, host=m["host"], showName=m["showName"], alias=None, name="", photoUrl=m["photoUrl"]),
                )
            }
        )
    return out


async def unread_count(db: Db, user_id: str) -> int:
    row: Any = await maybe_one(
        db,
        repo.UNREAD_SQL,
        [user_id],
    )
    return row["n"]


async def invite_state_for(db: Db, subject_type: str | None, subject_id: str | None, update_kind: str) -> InviteState:
    if update_kind != "invite" or subject_type != "booking" or not subject_id:
        return None
    rows = await db.query(repo.INVITE_BOOKING_STATUS, [subject_id])
    if not rows:
        return None
    status = rows[0]["status"]
    if status == "invited" or status == "requested":
        return "waiting"
    if status == "confirmed" or status == "attended":
        return "accepted"
    if status == "declined":
        return "declined"
    if status == "expired":
        return "expired"
    return "cancelled"


class InviteKindRef(TypedDict):
    key: str
    subjectType: str | None
    subjectId: str | None


async def invite_kinds_for(db: Db, refs: list[InviteKindRef]) -> dict[str, InviteKind]:
    out: dict[str, InviteKind] = {}

    def put(key: str, kind: str | None) -> None:
        mapped = (INVITE_BOOKING_KIND.get(kind) if kind else None) or (INVITE_EVENT_KIND.get(kind) if kind else None)
        if mapped:
            out[key] = mapped

    bookings = [r for r in refs if r["subjectType"] == "booking"]
    regs = [r for r in refs if r["subjectType"] == "registration"]
    if bookings:
        rows = await db.query(
            repo.BOOKINGS_KIND,
            [[r["subjectId"] for r in bookings]],
        )
        kind_by_id = {r["id"]: r["kind"] for r in rows}
        for r in bookings:
            put(r["key"], kind_by_id.get(r["subjectId"]))
    if regs:
        rows = await db.query(
            repo.REGS_KIND,
            [[r["subjectId"] for r in regs]],
        )
        kind_by_id = {r["id"]: r["kind"] for r in rows}
        for r in regs:
            put(r["key"], kind_by_id.get(r["subjectId"]))
    return out


async def resolve_payment_id(
    db: Db,
    kind: str,
    subject_type: str | None,
    subject_id: str | None,
) -> str | None:
    if not subject_id or (subject_type != "booking" and subject_type != "registration"):
        return None
    col = "booking_id" if subject_type == "booking" else "registration_id"

    async def latest(table: str, order: str) -> str | None:
        rows = await db.query(repo.latest_sql(table, col, order), [subject_id])
        return rows[0]["id"] if rows else None

    if kind == "payment_remind":
        return await latest("payment_reminders", "sent_at")
    if kind == "payment_sent":
        return await latest("claim_checks", "claimed_at")
    if kind == "payment_received":
        return await latest("outside_receipts", "received_at")
    if kind == "refund" and subject_type == "booking":
        pay = await db.query(repo.LATEST_PAYMENT, [subject_id])
        if not pay:
            return None
        refund = await db.query(repo.LATEST_REFUND, [pay[0]["id"]])
        return refund[0]["id"] if refund else None
    return None


async def _coach_side(db: Db, message_id: str) -> bool:
    rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
    row = rows[0] if rows else None
    return not row or not row["audience"] or row["audience"] == "coach"


async def _join_buttons(db: Db, subject_id: str | None, message_id: str, fallback: Any) -> UpdateButtons:
    found = await db.query(repo.INVITE_BOOKING_SESSION, [subject_id])
    s = found[0] if found else None
    rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
    row = rows[0] if rows else None
    if row and row["audience"] and row["audience"] != "coach" and (not s or s["status"] not in ("confirmed", "offered", "waitlisted")):
        return UpdateButtons(action=None, secondAction=None)
    if not s:
        return UpdateButtons(action=None, secondAction=None)
    coach_side = await _coach_side(db, message_id)
    view = UpdateButton(label="View booking", path=f"/sessions/{s['id']}" if coach_side else f"/b/{subject_id}")
    return UpdateButtons(action=view, secondAction=None)


async def _camp_invite_buttons(db: Db, subject_id: str | None, message_id: str, fallback: Any) -> UpdateButtons:
    found = await db.query(repo.REG_EVENT, [subject_id])
    r = found[0] if found else None
    if r is None:
        return UpdateButtons(action=fallback, secondAction=None)
    base = f"/events/{r['eventId']}?option={r['optionId']}" if await _coach_side(db, message_id) else f"/e/{r['eventId']}?option={r['optionId']}"
    return UpdateButtons(action=UpdateButton(label="View invite", path=base), secondAction=None)


async def _camp_day_buttons(db: Db, kind: str, subject_id: str | None, message_id: str, fallback: Any) -> UpdateButtons:
    coach_side = await _coach_side(db, message_id)
    label = "Day plan" if kind == "camp_day_plan" else "View day"
    if kind == "camp_day_cancelled" and not coach_side:
        own = await db.query(repo.OWN_SIGNUP_ON_DAY, [message_id, subject_id])
        return UpdateButtons(action=UpdateButton(label=label, path=f"/r/{own[0]['id']}?day={subject_id}") if own else None, secondAction=None)
    found = await db.query(repo.EVENT_OF_DAY, [subject_id])
    e = found[0] if found else None
    view = UpdateButton(label=label, path=f"/events/{e['id']}/days/{subject_id}" if coach_side else f"/e/{e['id']}") if e else fallback
    return UpdateButtons(action=view, secondAction=None)


async def _camp_booking_buttons(db: Db, subject_id: str | None, message_id: str, fallback: Any) -> UpdateButtons:
    found = await db.query(repo.REG_EVENT, [subject_id])
    r = found[0] if found else None
    coach_side = await _coach_side(db, message_id)
    view = UpdateButton(label="View booking", path=f"/events/{r['eventId']}" if coach_side else f"/e/{r['eventId']}") if r else fallback
    return UpdateButtons(action=view, secondAction=None)


async def _change_answer_buttons(db: Db, message_id: str) -> UpdateButtons:
    refs = await db.query(repo.MESSAGE_REFS, [message_id])
    booking = (refs[0]["refs"] or {}).get("booking") if refs else None
    if not booking or not booking.get("id"):
        return UpdateButtons(action=None, secondAction=None)
    coach_side = await _coach_side(db, message_id)
    path = f"/sessions/{booking['sessionId']}" if coach_side and booking.get("sessionId") else f"/b/{booking['id']}"
    return UpdateButtons(action=UpdateButton(label="View booking", path=path), secondAction=None)


async def _session_view_label(db: Db, session_id: str) -> str:
    found = await db.query(repo.SESSION_KIND, [session_id])
    offering = found[0]["kind"] if found else None
    if offering == "hitting":
        return "View session"
    if offering in ("group", "semi_private"):
        return "View class"
    return "View lesson"


async def resolve_update_buttons(
    db: Db,
    kind: str,
    subject_type: str | None,
    subject_id: str | None,
    message_id: str,
) -> UpdateButtons:
    second_action: Any = CHAT_UPDATE_SECOND_ACTIONS.get(kind)
    fallback: Any = CHAT_UPDATE_ACTIONS.get(kind)

    def done(action: UpdateButton | None, second: UpdateButton | None = second_action) -> UpdateButtons:
        return UpdateButtons(action=action, secondAction=second)

    if kind == "change_answer" and subject_type == "change":
        return await _change_answer_buttons(db, message_id)
    if kind == "payment_sent":
        rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
        row = rows[0] if rows else None
        if row and row["audience"] == "coach" and subject_id:
            live = await db.query(repo.CLAIM_LIVE_SQL, [subject_id, list(OPEN_STATUSES)])
            if live:
                return UpdateButtons(action=UpdateButton(label="Got it", path=None), secondAction=UpdateButton(label="Remind", path=None))
            return done(UpdateButton(label="View payment", path="/money"), None)
        if row and row["audience"] == "coach":
            return UpdateButtons(action=UpdateButton(label="Got it", path=None), secondAction=UpdateButton(label="Remind", path=None))
        return done(UpdateButton(label="View payment", path="/money"), None)
    if not subject_id:
        return done(fallback)
    if subject_type == "booking" and kind in ("invite", "invite_cancelled", "invite_declined", "invite_reminder") and subject_id:
        found = await db.query(repo.INVITE_BOOKING_SESSION if kind == "invite" else repo.BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        coach_side = await _coach_side(db, message_id)
        label = "View booking" if kind == "invite" else "View invite"
        view: Any = {"label": label, "path": f"/sessions/{s['id']}" if coach_side else f"/b/{subject_id}"} if s else None
        rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
        row = rows[0] if rows else None
        if kind == "invite" and row and row["audience"] and row["audience"] != "coach" and s and s["status"] == "invited":
            return UpdateButtons(action=view, secondAction=UpdateButton(label="Decline", path=None))
        return done(view, None)
    if subject_type == "booking" and kind == "booking_moved" and subject_id:
        rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
        row = rows[0] if rows else None
        if row and row["audience"] and row["audience"] != "coach":
            found = await db.query(
                repo.MOVED_UNANSWERED,
                [subject_id, list(OPEN_STATUSES)],
            )
            b = found[0] if found else None
            if b and b["unanswered"]:
                return UpdateButtons(action=UpdateButton(label="OK", path=None), secondAction=UpdateButton(label="Can’t make it", path=None))
    if subject_type == "booking" and kind in ("booking_confirmed", "booking_moved", "booking_cancelled", "booking_cancelled_family", "admitted"):
        found = await db.query(repo.BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        coach_side = await _coach_side(db, message_id)
        return done(UpdateButton(label="View booking", path=f"/sessions/{s['id']}" if coach_side else f"/b/{subject_id}") if s else None)
    if subject_type == "booking" and kind == "join_request":
        return await _join_buttons(db, subject_id, message_id, fallback)
    if subject_type == "registration" and kind in ("booking_cancelled_family", "camp_took_off", "camp_signed_up"):
        return await _camp_booking_buttons(db, subject_id, message_id, fallback)
    if subject_type == "booking" and kind == "waitlist":
        found = await db.query(repo.BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        return done(UpdateButton(label="View class", path=f"/s/{s['id']}") if s else fallback)
    if subject_type == "session" and kind in ("lesson_moved", "lesson_cancelled", "court_changed"):
        return done(UpdateButton(label=await _session_view_label(db, subject_id), path=f"/s/{subject_id}"))
    if subject_type == "session" and kind == "waitlist_left":
        label = "View class"
        if await _coach_side(db, message_id):
            return done(UpdateButton(label=label, path=f"/sessions/{subject_id}"))
        return done(UpdateButton(label=label, path=f"/s/{subject_id}"))
    if subject_type == "purchase" and kind in ("pack_bought", "pack_bought_cash"):
        return done(UpdateButton(label="View payment", path="/money"))
    if subject_type == "registration" and kind == "invite":
        return await _camp_invite_buttons(db, subject_id, message_id, fallback)
    if subject_type == "registration" and kind in ("invite_cancelled", "invite_declined"):
        return await _camp_invite_buttons(db, subject_id, message_id, fallback)
    if subject_type == "event_day" and kind in ("camp_day_cancelled", "camp_day_plan"):
        return await _camp_day_buttons(db, kind, subject_id, message_id, fallback)
    return done(fallback)


async def update_lookups(
    db: Db, rows: list[MessageRow]
) -> tuple[dict[str, UpdateButtons], dict[str, str | None], dict[str, InviteState], dict[str, InviteKind]]:
    buttons: dict[str, UpdateButtons] = {}
    for r in rows:
        if r["kind"] == "update" and r["updateKind"] and r["updateTitle"]:
            buttons[r["id"]] = await resolve_update_buttons(db, r["updateKind"], r["subjectType"], r["subjectId"], r["id"])
    pay_ids: dict[str, str | None] = {}
    for r in rows:
        if r["kind"] == "update" and r["updateKind"]:
            pay_ids[r["id"]] = await resolve_payment_id(db, r["updateKind"], r["subjectType"], r["subjectId"])
    invite_states: dict[str, InviteState] = {}
    for r in rows:
        if r["kind"] == "update" and r["updateKind"]:
            invite_states[r["id"]] = await invite_state_for(db, r["subjectType"], r["subjectId"], r["updateKind"])
    invite_kinds = await invite_kinds_for(
        db,
        [
            {"key": r["id"], "subjectType": r["subjectType"], "subjectId": r["subjectId"]}
            for r in rows
            if r["kind"] == "update" and r["updateKind"] == "invite" and r["subjectId"]
        ],
    )
    return buttons, pay_ids, invite_states, invite_kinds


async def viewer_thread_ids(db: Db, viewer_id: str, session_ids: list[str], next_day_by_event: dict[str, str]) -> ViewerThreadIds:
    booking_by_session: dict[str, str] = {}
    if session_ids:
        for r in await db.query(
            repo.VIEWER_BOOKINGS,
            [session_ids, viewer_id, list(OPEN_STATUSES)],
        ):
            booking_by_session[r["sid"]] = r["id"]
    reg_by_event: dict[str, str] = {}
    event_ids = list(next_day_by_event.keys())
    if event_ids:
        for r in await db.query(
            repo.VIEWER_REGS_SQL,
            [event_ids, viewer_id],
        ):
            wanted = next_day_by_event.get(r["eid"])
            if r["eid"] not in reg_by_event and wanted is not None and wanted in (r["days"] or []):
                reg_by_event[r["eid"]] = r["id"]
    return {"bookingBySession": booking_by_session, "regByEvent": reg_by_event}


async def thread_needs_action(db: Db, user_id: str, conversation_id: str) -> bool:
    rows = await db.query(
        repo.NEEDS_ACTION_SQL,
        [user_id, conversation_id],
    )
    return rows[0]["action"] if rows else False


def preview(body: str) -> str:
    return f"{text.cut(body, 0, 157)}…" if text.length(body) > 160 else body


async def thread_previews(db: Db, user_id: str, thread_ids: list[str | None]) -> dict[str, str]:
    ids = list(dict.fromkeys(x for x in thread_ids if x is not None))
    out: dict[str, str] = {}
    if not ids:
        return out
    rows = await db.query(
        repo.PREVIEWS_SQL,
        [ids, user_id],
    )
    for r in rows:
        out[r["threadId"]] = f"{text.cut(r['body'], 0, 157)}…" if text.length(r["body"]) > 160 else r["body"]
    return out
