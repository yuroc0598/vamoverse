from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any, TypedDict

from app.core import text
from app.core.db import Db, maybe_one
from app.domains.bookings.repo.status import OPEN_STATUSES
from app.domains.chat.repo import message_details as repo
from app.domains.chat.service.members import member_photo
from app.domains.chat.types import MessageContact, Shown, UpdateButton, UpdateButtons
from app.shared.wording import CHAT_UPDATE_ACTIONS, CHAT_UPDATE_SECOND_ACTIONS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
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

    if kind == "payment_sent":
        rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
        row = rows[0] if rows else None
        if row and row["audience"] == "coach" and subject_id:
            live = await db.query(
                repo.CLAIM_LIVE_SQL,
                [subject_id, list(OPEN_STATUSES)],
            )
            if live:
                return UpdateButtons(action=UpdateButton(label="Got it", path=None), secondAction=UpdateButton(label="Remind", path=None))
            return done(UpdateButton(label="View payment", path="/money"), None)
        if row and row["audience"] == "coach":
            return UpdateButtons(action=UpdateButton(label="Got it", path=None), secondAction=UpdateButton(label="Remind", path=None))
        return done(UpdateButton(label="View payment", path="/money"), None)
    if not subject_id:
        return done(fallback)
    if subject_type == "booking" and kind == "invite" and subject_id:
        found = await db.query(repo.INVITE_BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        view: Any = {"label": "View booking", "path": f"/sessions/{s['id']}"} if s else fallback
        rows = await db.query(repo.MESSAGE_AUDIENCE, [message_id])
        row = rows[0] if rows else None
        if row and row["audience"] and row["audience"] != "coach" and s and s["status"] == "invited":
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
    if subject_type == "booking" and kind in ("booking_confirmed", "booking_moved", "booking_cancelled"):
        found = await db.query(repo.BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        return done(UpdateButton(label="View booking", path=f"/sessions/{s['id']}") if s else fallback)
    if subject_type == "booking" and kind == "waitlist":
        found = await db.query(repo.BOOKING_SESSION, [subject_id])
        s = found[0] if found else None
        return done(UpdateButton(label="View lesson", path=f"/s/{s['id']}") if s else fallback)
    if subject_type == "session" and kind in ("lesson_moved", "lesson_cancelled", "court_changed"):
        return done(UpdateButton(label="View lesson", path=f"/s/{subject_id}"))
    if subject_type == "registration" and kind == "invite":
        found = await db.query(repo.REG_EVENT, [subject_id])
        r = found[0] if found else None
        return done(UpdateButton(label="View invite", path=f"/events/{r['eventId']}?option={r['optionId']}") if r else fallback)
    if subject_type == "event_day" and kind in ("camp_day_cancelled", "camp_day_plan"):
        found = await db.query(repo.EVENT_OF_DAY, [subject_id])
        e = found[0] if found else None
        label = "Day plan" if kind == "camp_day_plan" else "View day"
        return done(UpdateButton(label=label, path=f"/events/{e['id']}/days/{subject_id}") if e else fallback)
    return done(fallback)


async def resolve_contacts(db: Db, actor: Actor, rows: Sequence[Mapping[str, Any]]) -> dict[str, MessageContact]:
    out: dict[str, MessageContact] = {}
    c_rows = [r for r in rows if r["kind"] == "contact" and (r["contactPlayerId"] or r["contactProviderId"])]
    if not c_rows:
        return out
    player_ids = list(dict.fromkeys(r["contactPlayerId"] for r in c_rows if r["contactPlayerId"]))
    provider_ids = list(dict.fromkeys(r["contactProviderId"] for r in c_rows if r["contactProviderId"]))
    players = (
        await db.query(
            repo.CONTACT_PLAYERS,
            [player_ids],
        )
        if player_ids
        else []
    )
    by_player = {p["id"]: p for p in players}
    coached = {r["id"] for r in await db.query(repo.COACHED_PLAYERS, [actor["providerId"], player_ids])} if player_ids and actor["providerId"] else set()
    providers = (
        await db.query(
            repo.CONTACT_PROVIDERS,
            [provider_ids],
        )
        if provider_ids
        else []
    )
    by_provider = {p["id"]: p for p in providers}
    for r in c_rows:
        if r["contactProviderId"]:
            p = by_provider.get(r["contactProviderId"])
            out[r["id"]] = (
                MessageContact(playerId=None, providerId=p["id"], name=p["name"], slug=p["slug"], username=p["username"], viewHref=f"/p/{p['slug']}")
                if p
                else MessageContact(playerId=None, providerId=None, name=r["body"], slug=None, username=None, viewHref=None)
            )
        elif r["contactPlayerId"]:
            p = by_player.get(r["contactPlayerId"])
            visible = bool(p) and (
                r["contactPlayerId"] in coached
                or (p["userId"] is not None and p["userId"] == actor["userId"])
                or (p["guardian"] is not None and p["guardian"] == actor["userId"])
            )
            out[r["id"]] = (
                MessageContact(
                    playerId=p["id"],
                    providerId=None,
                    name=p["name"],
                    slug=None,
                    username=p["username"],
                    viewHref=f"/people/{p['id']}" if visible else None,
                )
                if p
                else MessageContact(playerId=None, providerId=None, name=r["body"], slug=None, username=None, viewHref=None)
            )
    return out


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
