from __future__ import annotations

from typing import Any, Literal, cast

from app.core.db import Db
from app.domains.accounts.service.players import junior_for_price
from app.domains.accounts.types import Actor
from app.domains.availability.service.open import terms_for
from app.domains.bookings.service.lesson_requests import mint_lesson_version
from app.domains.bookings.types import LessonCard
from app.domains.calendar.types import Action, TodoCardX
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.service.card_parts import SESSION_KIND, T, open_, person, when
from app.domains.todo.service.join_items import WAITLIST_LABEL
from app.domains.todo.service.lesson_outcomes import COACH_PATH, FAMILY_PATH, lesson_facts_of, lesson_title
from app.shared.action_request import ADDRESSES
from app.shared.names import first_name
from app.shared.time import today_in

Viewer = Literal["coach", "family"]

PICK_TIME_LABEL = "Pick a time"
TAKE_BACK_LABEL = "Take back"


def _level(player: Any | None) -> str | None:
    if player is None:
        return None
    for system, value in (("UTR", player["utrSingles"]), ("NTRP", player["ntrp"]), ("WTN", player["wtn"])):
        if value is not None:
            return f"{system} {value}"
    return None


def _invite_shape(bookings: dict[str, Any], sessions: dict[str, Any], booking_id: str | None) -> dict[str, Any] | None:
    if not booking_id:
        return None
    booking = bookings.get(booking_id)
    if booking is None:
        return None
    session = sessions.get(booking["sessionId"])
    if session is None:
        return None
    return {"bookingId": booking["id"], "startsAt": session["startsAt"], "endsAt": session["endsAt"], "place": session["place"]}


def _answer_state(
    row: dict[str, Any],
    invite: dict[str, Any] | None,
    other_invite_id: str | None,
    answered: dict[str, Any] | None,
    invite_status: str | None,
    invite_shape_of: Any,
) -> tuple[str, str | None, str | None, str | None, dict[str, Any] | None, dict[str, Any] | None]:
    state: str = row["status"]
    end_reason: str | None = None
    answered_by: str | None = None
    answered_ref: str | None = None
    out: dict[str, Any] | None = None
    if row["status"] in ("requested", "waitlisted"):
        if other_invite_id is not None:
            state = "invited"
            answered_by, answered_ref = "invite", other_invite_id
            invite = invite_shape_of(other_invite_id)
        elif answered is not None:
            state = "answered"
            answered_by, answered_ref = "booking", answered["id"]
            out = {"bookingId": answered["id"], "startsAt": answered["startsAt"], "endsAt": answered["endsAt"]}
        elif row["status"] == "requested":
            state = "open"
    elif row["status"] == "invited":
        answered_by, answered_ref = "invite", row["inviteBookingId"]
        if invite_status is None or invite_status == "declined":
            state, end_reason = "declined", "invite_declined"
        elif invite_status == "expired":
            state, end_reason = "expired", "invite_expired"
        elif invite_status not in ("invited", "held"):
            state = "accepted"
    elif row["status"] == "declined":
        end_reason = "invite_declined" if row["inviteBookingId"] else "coach_declined"
    elif row["status"] == "withdrawn":
        end_reason = "taken_back"
    elif row["status"] == "expired":
        end_reason = "invite_expired" if row["inviteBookingId"] else "blocked"
    return state, end_reason, answered_by, answered_ref, out, invite


async def read_lesson_cards_many(t: Db, request_ids: list[str], viewer: Viewer) -> dict[str, LessonCard]:
    ids = list(dict.fromkeys(request_ids))
    if not ids:
        return {}
    rows = {r["id"]: r for r in await t.query(repo.LESSON_ROWS_MANY, [ids])}
    if not rows:
        return {}
    order = [rid for rid in ids if rid in rows]
    players = {p["id"]: p for p in await t.query(repo.LESSON_PLAYERS_MANY, [[rows[i]["playerId"] for i in order]])}
    terms = {x["id"]: x for x in await t.query(repo.LESSON_TERMS_MANY, [[rows[i]["coachProviderId"] for i in order]])}
    user_ids = {rows[i]["bookedByUserId"] for i in order}
    for i in order:
        if rows[i]["coachProviderId"] in terms:
            user_ids.add(terms[rows[i]["coachProviderId"]]["userId"])
    users = {u["id"]: u for u in await t.query(repo.LESSON_USERS_MANY, [sorted(user_ids)])}
    asked_photos = {p["id"]: p["photoUrl"] for p in await t.query(repo.LESSON_ASKED_PHOTOS_MANY, [ids])} if viewer == "coach" else {}
    photos = {p["id"]: p["photoUrl"] for p in await t.query(repo.LESSON_PHOTOS_MANY, [[rows[i]["playerId"] for i in order]])}
    waiting = {w["pid"]: w["n"] for w in await t.query(repo.LESSON_WAITING_MANY, [[rows[i]["coachProviderId"] for i in order]])}
    pairs = [(rows[i]["coachProviderId"], rows[i]["playerId"]) for i in order]
    invites: dict[tuple[str, str], dict[str, Any]] = {}
    for inv in await t.query(repo.LESSON_PAIR_INVITES, [[p[0] for p in pairs], [p[1] for p in pairs]]):
        invites.setdefault((inv["pid"], inv["plid"]), {"id": inv["id"], "created_at": inv["created_at"]})
    booked: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for ans in await t.query(repo.LESSON_PAIR_BOOKINGS, [[p[0] for p in pairs], [p[1] for p in pairs]]):
        booked.setdefault((ans["pid"], ans["plid"]), []).append(ans)
    invite_ids = sorted({rows[i]["inviteBookingId"] for i in order if rows[i]["inviteBookingId"]} | {v["id"] for v in invites.values()})
    bookings = {b["id"]: b for b in await t.query(repo.LESSON_BOOKINGS_MANY, [invite_ids])} if invite_ids else {}
    sessions = {s["id"]: s for s in await t.query(repo.LESSON_SESSIONS_MANY, [[b["sessionId"] for b in bookings.values()]])} if bookings else {}
    look = {
        "players": players,
        "terms": terms,
        "users": users,
        "asked": asked_photos,
        "photos": photos,
        "waiting": waiting,
        "invites": invites,
        "booked": booked,
        "bookings": bookings,
        "sessions": sessions,
    }
    return _assemble_lesson_cards(order, rows, look, viewer)


def _assemble_lesson_cards(order: list[str], rows: dict[str, Any], look: dict[str, Any], viewer: Viewer) -> dict[str, LessonCard]:
    players = look["players"]
    terms = look["terms"]
    users = look["users"]
    asked_photos = look["asked"]
    photos = look["photos"]
    waiting = look["waiting"]
    invites = look["invites"]
    booked = look["booked"]
    bookings = look["bookings"]
    sessions = look["sessions"]
    out: dict[str, LessonCard] = {}
    for rid in order:
        row = rows[rid]
        played = players.get(row["playerId"])
        coach_terms = terms.get(row["coachProviderId"])
        if played is None or coach_terms is None:
            continue
        junior = junior_for_price(played, today_in(coach_terms["timezone"]))
        picked = terms_for(coach_terms, row["kind"], junior=junior)
        coach = users.get(coach_terms["userId"]) or {}
        asked = users.get(row["bookedByUserId"]) or {}
        pair = (row["coachProviderId"], row["playerId"])
        found_invite = invites.get(pair)
        other_invite = found_invite["id"] if found_invite is not None and found_invite["created_at"] > row["createdAt"] else None
        answered = next((a for a in booked.get(pair, []) if a["created_at"] > row["createdAt"]), None)
        invite = _invite_shape(bookings, sessions, row["inviteBookingId"])
        state, end_reason, answered_by, answered_ref, out_booking, invite = _answer_state(
            row, invite, other_invite, answered, (bookings.get(row["inviteBookingId"]) or {}).get("status"), lambda bid: _invite_shape(bookings, sessions, bid)
        )
        if viewer == "coach":
            allowed = ["pick_time", "add_to_waitlist", "decline"] if state == "open" else (["pick_time", "remove"] if state == "waitlisted" else [])
        else:
            allowed = ["take_back"] if state in ("open", "waitlisted") else []
        out[rid] = cast(
            LessonCard,
            {
                "requestId": row["id"],
                "version": mint_lesson_version(row["id"], row["status"]),
                "requestedAt": row["createdAt"],
                "state": state,  # type: ignore[typeddict-item]
                "endReason": end_reason,  # type: ignore[typeddict-item]
                "answeredBy": answered_by,  # type: ignore[typeddict-item]
                "answeredRef": answered_ref,
                "coach": {"providerId": row["coachProviderId"], "name": coach.get("name") or ""},
                "askedBy": {
                    "userId": row["bookedByUserId"],
                    "name": asked.get("name") or "",
                    "photoUrl": asked_photos.get(rid),
                },
                "player": {
                    "playerId": row["playerId"],
                    "name": played["displayName"],
                    "level": _level(played),
                    "photoUrl": photos.get(row["playerId"]),
                    "forChild": played["displayName"] if played["guardianUserId"] else None,
                },
                "kind": row["kind"],  # type: ignore[typeddict-item]
                "lengthMinutes": picked["minutes"] or 0,
                "priceCents": (picked["priceCents"] or 0) if state in ("open", "waitlisted") else None,
                "position": None,
                "waitingCount": waiting.get(row["coachProviderId"], 0),
                "invite": invite,  # type: ignore[typeddict-item]
                "answeredBooking": out_booking,  # type: ignore[typeddict-item]
                "allowed": allowed,
            },
        )
    return out


def _lesson_action(key: str, label: str, command: str, request_id: str, version: str, style: str, confirm: Any = None) -> Action:
    method, path = ADDRESSES[command]
    return {
        "key": key,
        "label": label,
        "style": style,  # type: ignore[typeddict-item]
        "command": command,
        "input": {"requestId": request_id},
        "request": {"method": method, "path": path.format_map({"requestId": request_id}), "body": {"version": version}},
        "path": None,
        "confirm": confirm,
    }


def decline_text(asker: str) -> str:
    first = first_name(asker)
    return f"{first} is told. Nothing is booked or charged. To keep {first} in line until you have a time, add {first} to the waitlist instead."


def lesson_actions(card: LessonCard, side: Viewer) -> list[Action]:
    if side == "family":
        return [_lesson_action("take_back", TAKE_BACK_LABEL, "lesson.taken_back", card["requestId"], card["version"], "secondary")]
    player = card["player"] if isinstance(card.get("player"), dict) else {}
    pick_path = f"/offerings/new?for={player.get('playerId')}&kind={card['kind']}&request={card['requestId']}&from=/messages/todo"
    return [
        open_("pick_time", PICK_TIME_LABEL, pick_path, "primary"),
        _lesson_action("add_to_waitlist", WAITLIST_LABEL, "lesson.waitlisted", card["requestId"], card["version"], "secondary"),
        _lesson_action(
            "decline",
            T["decline"],
            "lesson.declined",
            card["requestId"],
            card["version"],
            "secondary",
            {"text": decline_text(str((card.get("askedBy") or {}).get("name") or "")), "confirmLabel": T["decline"]},
        ),
    ]


def lesson_card(
    row: dict[str, Any], card: LessonCard, side: Viewer, card_person: Any, coach_name: str = "", timezone: str = "America/Los_Angeles"
) -> TodoCardX:
    facts = lesson_facts_of(card)
    player = card["player"] if isinstance(card.get("player"), dict) else {}
    title = lesson_title(side, facts["asker"], str(card["kind"]), facts["kid"], coach_name)
    return {
        "id": f"lesson:{card['requestId']}",
        "kind": "lesson_request",
        "badge": True,
        "path": COACH_PATH if side == "coach" else FAMILY_PATH,
        "person": card_person,
        "r6": {
            "title": title,
            "context": f"{first_name(facts['kid'] or '')} \u00b7 {when(row['createdAt'], timezone)}" if facts["kid"] else when(row["createdAt"], timezone),
            "lessonRequest": card,
            "lessonFacts": facts,
            "days": [],
            "sessionKind": SESSION_KIND.get(str(card["kind"]), "lesson"),
            "people": [] if side == "coach" else ([{"playerId": player.get("playerId"), "name": player.get("name") or ""}] if facts["kid"] else []),
        },
        "text": title,
        "actions": lesson_actions(card, side),
    }


async def lesson_cards(db: Db, actor: Actor) -> list[TodoCardX]:
    rows = await db.query(repo.LESSON_OPEN_IDS, [actor["userId"], actor["providerId"]])
    if not rows:
        return []
    coach_ids = [r["id"] for r in rows if r["coachSide"]]
    by_id = {r["id"]: r for r in rows}
    zones = {z["id"]: z["timezone"] for z in await db.query(repo.LESSON_PROVIDER_TZ, [[r["providerId"] for r in rows]])}
    cards = await read_lesson_cards_many(db, coach_ids, "coach")
    out: list[TodoCardX] = []
    for rid in coach_ids:
        card = cards.get(rid)
        if card is None or card["state"] != "open":
            continue
        player = card["player"] if isinstance(card.get("player"), dict) else {}
        out.append(
            lesson_card(
                by_id[rid],
                card,
                "coach",
                person(str(player.get("name") or ""), player.get("photoUrl")),
                "",
                zones.get(by_id[rid]["providerId"]) or "America/Los_Angeles",
            )
        )
    return out
