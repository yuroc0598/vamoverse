from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.service.names import reader_names
from app.domains.chat.repo import members as repo
from app.domains.chat.repo.threads import IN_GROUP, OPEN_REG, qualifying_sql
from app.domains.chat.service.adult_group import leave_adult_group
from app.domains.chat.service.adult_group_ref import member_ref
from app.domains.chat.service.called_off import is_history, require_reader
from app.domains.chat.service.mentions import mention_ref, mentionable_users
from app.domains.chat.service.parent_kids import parent_kids
from app.domains.chat.service.threads import group_report_access, is_host, kids_visible, one_to_one, require_member, sees_all_names
from app.domains.chat.types import (
    BookThemIn,
    CoachView,
    Convo,
    MemberEntry,
    MemberList,
    MemberSubject,
    MemberTapEntry,
    Person,
    ProfileTarget,
    Shown,
    ShownAs,
    Standing,
)
from app.domains.find.service.player_visibility import adult_visible_users
from app.shared.wording import ERROR_REASONS, MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.chat.types import LeftResult, WebBinding


def _shown(row: Any, mine: bool) -> Shown:
    return Shown(
        mine=mine,
        host=row["host"],
        showName=row["showName"],
        alias=row["alias"],
        name=row["name"],
        username=row["username"],
        photoUrl=row["photoUrl"],
    )


def removed(s: Standing) -> bool:
    return not s["upcoming"] and s["clientRows"] > 0 and s["activeRows"] == 0


async def removed_name(db: Db, provider_id: str, user_id: str) -> str:
    row: Any = await maybe_one(
        db,
        repo.REMOVED_NAME,
        [provider_id, user_id],
    )
    return row["name"] if row and row["name"] is not None else ""


async def hidden_peers(db: Db, viewer_user_id: str, peer_ids: list[str]) -> set[str]:
    if not peer_ids:
        return set()
    rows = await db.query(
        repo.HIDDEN_PEERS,
        [peer_ids, viewer_user_id],
    )
    return {r["id"] for r in rows}


async def source_players(db: Db, convo: Convo, user_id: str) -> list[Person]:
    if convo["kind"] == "offering":
        where = "p.id IN (SELECT b.player_id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $2 AND " + IN_GROUP + ")"
    elif convo["kind"] == "event":
        where = "p.id IN (SELECT r.player_id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $2 AND " + OPEN_REG + ")"
    else:
        where = "p.id IN (SELECT player_id FROM student_group_members WHERE group_id = $2)"
    source_id = convo["offeringId"] if convo["offeringId"] is not None else convo["eventId"] if convo["eventId"] is not None else convo["groupId"]
    return await db.query(
        repo.source_players_sql(where),
        [user_id, source_id],
    )


async def family_players(db: Db, provider_id: str, user_id: str, active_only: bool) -> list[Person]:
    return await db.query(
        repo.FAMILY_PLAYERS,
        [provider_id, user_id, active_only],
    )


async def book_them_in(db: Db, convo: Convo | CoachView) -> BookThemIn | None:
    if convo["kind"] != "direct":
        return None
    provider_id = convo["providerId"]
    family_id = convo["directUserId"]
    assert provider_id is not None and family_id is not None
    players = await family_players(db, provider_id, family_id, True)
    return {"players": players} if players else None


def visible(viewer_host: bool, s: Shown) -> bool:
    return viewer_host or s["host"] or s["showName"] or s["mine"]


def shown_as_of(viewer_host: bool, s: Shown) -> ShownAs:
    return "real" if visible(viewer_host, s) else "alias"


async def profile_targets(db: Db, viewer_user_id: str, subjects: list[MemberSubject]) -> dict[str, ProfileTarget | None]:
    out: dict[str, ProfileTarget | None] = {}
    for subject in subjects:
        out[subject["userId"]] = None
    real = list(dict.fromkeys(x["userId"] for x in subjects if x["shownAs"] == "real"))
    if not real:
        return out
    providers = await db.query(
        repo.PROFILE_PROVIDERS,
        [real],
    )
    viewer_provider: Any = await maybe_one(db, repo.VIEWER_PROVIDER, [viewer_user_id])
    people = (
        await db.query(
            repo.PROFILE_PEOPLE,
            [viewer_provider["id"], real],
        )
        if viewer_provider
        else []
    )
    for user_id in real:
        provider = next((x for x in providers if x["userId"] == user_id), None)
        person = next((x for x in people if x["userId"] == user_id), None)
        if provider:
            out[user_id] = {"type": "provider", "slug": provider["slug"]}
        elif person:
            out[user_id] = {"type": "person", "playerId": person["playerId"]}
    rest = [user_id for user_id in real if out[user_id] is None]
    if rest:
        blocked = {r["id"] for r in await db.query(repo.BLOCKED_ACCOUNT_IDS, [viewer_user_id, rest])}
        gone = {r["id"] for r in await db.query(repo.GONE_ACCOUNT_IDS, [rest])}
        for user_id in rest:
            if user_id not in blocked and user_id not in gone:
                out[user_id] = {"type": "account", "userId": user_id}
    return out


async def member_taps(db: Db, viewer: Actor, subjects: list[MemberSubject]) -> dict[str, MemberTapEntry]:
    targets = await profile_targets(db, viewer["userId"], subjects)
    out: dict[str, MemberTapEntry] = {}
    for subject in subjects:
        profile = targets.get(subject["userId"])
        if profile and profile["type"] == "provider":
            out[subject["userId"]] = {"profile": profile, "tap": {"kind": "provider", "slug": profile["slug"]}}
        elif profile and profile["type"] == "person":
            out[subject["userId"]] = {"profile": profile, "tap": {"kind": "student", "playerId": profile["playerId"]}}
        elif profile and profile["type"] == "account":
            out[subject["userId"]] = {"profile": profile, "tap": {"kind": "player", "userId": profile["userId"]}}
        elif subject["shownAs"] == "alias":
            out[subject["userId"]] = {"profile": profile, "tap": {"kind": "alias"}}
        else:
            out[subject["userId"]] = {"profile": profile, "tap": None}
    reals = [s["userId"] for s in subjects if (e := out.get(s["userId"])) and not e["profile"] and e["tap"] is None and s["shownAs"] == "real"]
    visible = await adult_visible_users(db, viewer["userId"], viewer["providerId"] is not None, reals)
    for user_id in reals:
        if user_id in visible:
            out[user_id] = {"profile": None, "tap": {"kind": "player", "userId": user_id}}
    if viewer["providerId"] is not None:
        real_ids = [s["userId"] for s in subjects if s["shownAs"] == "real"]
        if real_ids:
            provider_row: Any = await maybe_one(db, repo.PROVIDER_ROW, [viewer["userId"]])
            if provider_row:
                kids = await db.query(
                    repo.GUARDIAN_KIDS,
                    [provider_row["id"], real_ids],
                )
                for kid in kids:
                    entry = out.get(kid["guardianUserId"])
                    if entry and not entry["profile"]:
                        out[kid["guardianUserId"]] = {"profile": None, "tap": {"kind": "student", "playerId": kid["playerId"]}}
    ids = [s["userId"] for s in subjects]
    if ids:
        blocked = {
            r["userId"]
            for r in await db.query(
                repo.MEMBER_BLOCKED,
                [viewer["userId"], ids],
            )
        }
        for user_id in ids:
            if user_id in blocked:
                entry = out.get(user_id)
                if entry:
                    out[user_id] = {"profile": entry["profile"], "tap": None}
    return out


def member_label(viewer_host: bool, s: Shown) -> str:
    if visible(viewer_host, s):
        return s["name"]
    return s["alias"] if s["alias"] is not None else MESSAGE_COPY["memberNoName"]


def member_photo(viewer_host: bool, s: Shown) -> str | None:
    return s["photoUrl"] if visible(viewer_host, s) else None


def member_username(viewer_host: bool, s: Shown) -> str | None:
    if not visible(viewer_host, s):
        return None
    return s.get("username")


async def leave_blocker(db: Db, convo: Convo, user_id: str) -> str | None:
    if convo["kind"] == "offering":
        booked: Any = await maybe_one(
            db,
            repo.LEAVE_BOOKER,
            [convo["id"], user_id, clock.business_now()],
        )
        return MESSAGE_COPY["leaveBooked"] if booked else None
    if convo["kind"] == "event":
        booked: Any = await maybe_one(
            db,
            repo.LEAVE_BOOKER_EVENT,
            [convo["eventId"], user_id, clock.business_now()],
        )
        return MESSAGE_COPY["leaveBooked"] if booked else None
    return None


async def parent_name_warning(db: Db, convo: Convo, viewer_host: bool, user_id: str) -> bool:
    if one_to_one(convo["kind"]) or viewer_host:
        return False
    sql = qualifying_sql(convo["kind"], True, "$3")
    if not sql:
        return False
    return bool(await maybe_one(db, repo.parent_warning_sql(sql), [convo["id"], user_id, clock.business_now()]))


def _picker_entry(r: Any, conversation_id: str, actor: Actor, viewer_host: bool, shown_as: ShownAs, twins: dict[str, Any]) -> MemberEntry:
    shown = _shown(r, False)
    return {
        "mention": mention_ref(conversation_id, actor["userId"], r["userId"]),
        "label": member_label(viewer_host, shown),
        "photoUrl": member_photo(viewer_host, shown),
        "username": None,
        "showUsername": False,
        "secondName": None,
        "me": False,
        "coach": r["host"],
        "shownAs": shown_as,
        "profile": None,
    }


async def _member_entry(
    db: Db, r: Any, convo: Convo, actor: Actor, viewer_host: bool, mentionable: set[str], targets: dict[str, ProfileTarget | None], twins: dict[str, Any]
) -> MemberEntry:
    me = r["userId"] == actor["userId"]
    shown = _shown(r, me)
    names_host = sees_all_names(convo, viewer_host, actor["userId"])
    shown_as: ShownAs = "real" if one_to_one(convo["kind"]) else shown_as_of(names_host, shown)
    profile = targets.get(r["userId"]) if shown_as == "real" else None
    mention = mention_ref(convo["id"], actor["userId"], r["userId"]) if r["userId"] in mentionable else None
    if one_to_one(convo["kind"]):
        member: MemberEntry = {
            "mention": mention,
            "label": r["name"],
            "username": r["username"],
            "showUsername": bool(twins.get(r["userId"], {}).get("showUsername")),
            "secondName": None,
            "photoUrl": r["photoUrl"],
            "me": me,
            "coach": r["host"],
            "shownAs": shown_as,
            "profile": profile,
        }
    else:
        member: MemberEntry = {
            "mention": mention,
            "label": member_label(names_host, shown),
            "username": member_username(names_host, shown),
            "showUsername": bool(twins.get(r["userId"], {}).get("showUsername")),
            "secondName": None,
            "photoUrl": member_photo(names_host, shown),
            "me": me,
            "coach": r["host"],
            "shownAs": shown_as,
            "profile": profile,
        }
    member["secondName"] = f"@{member['username']}" if member["showUsername"] and member["username"] else None
    if member["secondName"] is None:
        member["showUsername"] = False
    if convo["kind"] == "adult_group":
        member["ref"] = member_ref(convo["id"], actor["userId"], r["userId"])
        member["admin"] = r["userId"] == convo["ownerUserId"]
    elif convo["kind"] == "offering" and viewer_host and not me:
        member["ref"] = member_ref(convo["id"], actor["userId"], r["userId"])
    if viewer_host and not r["host"]:
        if convo["kind"] == "direct":
            provider_id = convo["providerId"]
            assert provider_id is not None
            member["players"] = await family_players(db, provider_id, r["userId"], False) if await kids_visible(db, actor["userId"], r["userId"]) else []
        else:
            member["players"] = await source_players(db, convo, r["userId"])
    return member


async def list_members(db: Db, actor: Actor, conversation_id: str, mention_picker: bool = False, web: WebBinding | None = None) -> MemberList:
    if (
        mention_picker
        and web is not None
        and web.get("authKind") == "web"
        and (not web.get("authSessionKey") or not chat_boundary_matches(web["authSessionKey"] or "", web.get("chatBoundary")))
    ):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})
    convo = await require_reader(db, actor, conversation_id)
    viewer_host = await is_host(db, convo, actor["userId"])
    rows = [] if is_history(convo) else await db.query(repo.MEMBER_ROWS_SQL, [conversation_id])
    mentionable = set() if one_to_one(convo["kind"]) else set(await mentionable_users(db, conversation_id, convo["providerId"], actor["userId"]))

    def member_shown_as(r: Any) -> ShownAs:
        if one_to_one(convo["kind"]):
            return "real"
        return shown_as_of(sees_all_names(convo, viewer_host, actor["userId"]), _shown(r, r["userId"] == actor["userId"]))

    if mention_picker or is_history(convo):
        twins = await reader_names(db, actor["userId"], [r["userId"] for r in rows])
        members = [_picker_entry(r, conversation_id, actor, viewer_host, member_shown_as(r), twins) for r in rows if r["userId"] in mentionable]
        return {
            "members": members,
            "muted": convo["muted"],
            "notifyTier": convo["notifyTier"],
            "muteUntil": convo["muteUntil"],
            "muteChoice": convo["muteChoice"],
            "showName": False,
            "showNameParentWarning": False,
            "canLeave": False,
            "leaveReason": None,
            "canReportGroup": False,
        }
    targets = await profile_targets(db, actor["userId"], [{"userId": r["userId"], "shownAs": member_shown_as(r)} for r in rows])
    twins = await reader_names(db, actor["userId"], [r["userId"] for r in rows])
    members = [await _member_entry(db, r, convo, actor, viewer_host, mentionable, targets, twins) for r in rows]
    if viewer_host:
        kids = await parent_kids(db, convo, [r["userId"] for r in rows])
        for r, member in zip(rows, members, strict=True):
            mine = [] if r["host"] else kids.get(r["userId"], [])
            if mine and convo["kind"] == "direct" and not await kids_visible(db, actor["userId"], r["userId"]):
                mine = []
            if mine:
                member["parentOf"] = mine
    if convo["kind"] == "adult_group":
        members.sort(key=lambda m: m["ref"])
    leave_reason = None if one_to_one(convo["kind"]) or viewer_host else await leave_blocker(db, convo, actor["userId"])
    show_name = next((r["showName"] for r in rows if r["userId"] == actor["userId"]), False)
    show_name_parent_warning = await parent_name_warning(db, convo, viewer_host, actor["userId"])
    return {
        "members": members,
        "muted": convo["muted"],
        "notifyTier": convo["notifyTier"],
        "muteUntil": convo["muteUntil"],
        "muteChoice": convo["muteChoice"],
        "showName": show_name,
        "showNameParentWarning": show_name_parent_warning,
        "canLeave": not one_to_one(convo["kind"]) and not viewer_host and not leave_reason,
        "leaveReason": leave_reason,
        "canReportGroup": not one_to_one(convo["kind"]) and await group_report_access(db, actor, convo) == "ok",
    }


async def set_show_name(db: Db, actor: Actor, conversation_id: str, show: bool) -> None:
    convo = await require_member(db, actor, conversation_id)
    if one_to_one(convo["kind"]):
        raise fail.bad_request(MESSAGE_COPY["onlyGroups"])
    await db.query(repo.SET_SHOW_NAME, [conversation_id, actor["userId"], show])


async def leave_thread(db: Db, actor: Actor, conversation_id: str) -> None:
    convo = await require_member(db, actor, conversation_id)
    if one_to_one(convo["kind"]) or await is_host(db, convo, actor["userId"]):
        raise fail.bad_request(MESSAGE_COPY["cantLeave"])
    reason = await leave_blocker(db, convo, actor["userId"])
    if reason:
        raise fail.conflict(reason)
    await db.query(repo.LEAVE_THREAD, [conversation_id, actor["userId"]])


async def leave_group(db: Db, actor: Actor, conversation_id: str, web: WebBinding | None = None) -> LeftResult:
    if not await leave_adult_group(actor, conversation_id, web):
        await leave_thread(db, actor, conversation_id)
    return {"left": True}
