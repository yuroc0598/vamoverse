from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from app.core import clock
from app.core.db import Db, in_transaction, maybe_one
from app.core.errors import fail
from app.core.ids import new_id
from app.core.log import logger
from app.domains.chat.repo import threads as repo
from app.domains.chat.repo.threads import member_current_sql, qualifying_sql
from app.domains.chat.service.aliases import assign_aliases
from app.domains.chat.types import CoachView, Convo, GroupInsert, GroupReportAccess, MemberView, SessionThread, Standing, ThreadKind, ThreadPin, ThreadSpec
from app.domains.students.service.blocks import either_blocked
from app.shared.time_base import zone_info
from app.shared.time_display import SHORT_MONTHS, SHORT_WEEKDAYS
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


def one_to_one(kind: ThreadKind) -> bool:
    return kind == "direct" or kind == "pair"


def may_pin_in(convo: Convo, user_id: str) -> bool:
    return user_id == convo["providerUserId"] or (convo["kind"] == "adult_group" and user_id == convo["ownerUserId"])


async def kids_visible(db: Db, viewer_user_id: str, peer_user_id: str | None) -> bool:
    if not peer_user_id or peer_user_id == viewer_user_id:
        return False
    return not await either_blocked(db, viewer_user_id, peer_user_id)


async def sync_member_rows(db: Db, conversation_id: str, kind: ThreadKind) -> None:
    sql = qualifying_sql(kind, False, "$2")
    if not sql:
        return
    q = repo.member_union_sql(sql)
    await db.query(repo.sync_leave_sql(q), [conversation_id, clock.business_now()])
    child_sql = qualifying_sql(kind, True, "$2")
    decided = repo.decided_sql(child_sql)
    await db.query(repo.sync_insert_sql(q, decided), [conversation_id, clock.business_now()])
    await db.query(repo.sync_rejoin_sql(q), [conversation_id, clock.business_now()])


async def sync_members(db: Db, conversation_id: str, kind: ThreadKind) -> None:
    if not qualifying_sql(kind):
        return
    if in_transaction(db):
        raise RuntimeError("syncMembers assigns aliases on its own connection and takes only the pool; inside a transaction use syncMemberRows")
    await sync_member_rows(db, conversation_id, kind)
    await assign_aliases(conversation_id, db)


async def load_convo(db: Db, conversation_id: str) -> Convo | None:
    row: Any = await maybe_one(db, repo.LOAD_CONVO_SQL, [conversation_id])
    if not row:
        return None
    return _convo_of(row)


async def load_convos(db: Db, conversation_ids: list[str]) -> list[Convo]:
    if not conversation_ids:
        return []
    return [_convo_of(row) for row in await db.query(repo.LOAD_CONVOS_SQL, [conversation_ids])]


def _convo_of(row: Any) -> Convo:
    pair_a = row.pop("pairA")
    pair_b = row.pop("pairB")
    return Convo(
        id=row["id"],
        kind=row["kind"],
        providerId=row["providerId"],
        providerUserId=row["providerUserId"],
        coachName=row["coachName"],
        title=row["title"],
        directUserId=row["directUserId"],
        pairUsers=(pair_a, pair_b) if pair_a and pair_b else None,
        offeringId=row["offeringId"],
        eventId=row["eventId"],
        groupId=row["groupId"],
        sessionId=row["sessionId"],
        ownerUserId=row["ownerUserId"],
        archivedAt=row["archivedAt"],
        mode=row["mode"],
    )


def other_of(convo: Convo, user_id: str) -> str:
    pair = convo["pairUsers"]
    assert pair is not None
    return next(u for u in pair if u != user_id)


async def name_of(db: Db, user_id: str) -> str:
    row: Any = await maybe_one(db, repo.USER_NAME, [user_id])
    return row["name"] if row else ""


async def member_after_sync(
    sync: Callable[[Db, str, ThreadKind], Awaitable[None]], db: Db, actor: Actor, conversation_id: str, state: str = repo.MEMBER_STATE_SQL
) -> MemberView:
    convo = await load_convo(db, conversation_id)
    if not convo or (convo["archivedAt"] and not (convo["kind"] == "offering" and convo["sessionId"])):
        raise fail.not_found("Conversation")
    await sync(db, convo["id"], convo["kind"])
    member: Any = await maybe_one(db, state, [conversation_id, actor["userId"]])
    if not member:
        raise fail.not_found("Conversation")
    return {
        **convo,
        "archivedAt": member.get("endedAt") or convo["archivedAt"],
        "muted": member["muted"],
        "notifyTier": member["notifyTier"],
        "muteUntil": member["muteUntil"],
        "muteChoice": member["muteChoice"],
    }


async def require_member(db: Db, actor: Actor, conversation_id: str) -> MemberView:
    return await member_after_sync(sync_members, db, actor, conversation_id)


async def require_member_rows(db: Db, actor: Actor, conversation_id: str) -> MemberView:
    return await member_after_sync(sync_member_rows, db, actor, conversation_id)


async def group_report_access(db: Db, actor: Actor, convo: Convo | None) -> GroupReportAccess:
    if not convo or convo["archivedAt"]:
        return "not_found"
    mcsql = member_current_sql(convo["kind"], "$3")
    row: Any = await maybe_one(
        db, repo.report_ok_sql(mcsql), [convo["id"], actor["userId"], clock.business_now()] if "$3" in mcsql else [convo["id"], actor["userId"]]
    )
    if not row or not row["ok"]:
        return "not_found"
    if one_to_one(convo["kind"]):
        return "not_group"
    if await is_host(db, convo, actor["userId"]) or (convo["kind"] == "adult_group" and convo["ownerUserId"] == actor["userId"]):
        return "group_admin"
    return "ok"


async def is_host(db: Db, convo: Convo, user_id: str) -> bool:
    if user_id == convo["providerUserId"]:
        return True
    if convo["kind"] != "event":
        return False
    return bool(await maybe_one(db, repo.EVENT_HOST, [convo["eventId"], user_id]))


def sees_all_names(convo: Convo, viewer_host: bool, user_id: str) -> bool:
    return viewer_host or (convo["kind"] == "adult_group" and convo["ownerUserId"] == user_id)


async def standing(db: Db, provider_id: str, user_id: str) -> Standing:
    row: Any = await maybe_one(db, repo.STANDING_SQL, [provider_id, user_id, clock.business_now()])
    return row


async def ensure_group_threads(db: Db, user_id: str) -> None:
    missing = await db.query(
        repo.MISSING_THREADS_SQL,
        [user_id],
    )
    for m in missing:
        if m["offeringId"]:
            o: Any = await maybe_one(db, repo.OFFERING_PROVIDER, [m["offeringId"]])
            await offering_thread(db, o["providerId"], m["offeringId"])
        else:
            await event_thread(db, m["eventId"])


async def direct_thread(db: Db, provider_id: str, family_user_id: str) -> str | None:
    async def find() -> str | None:
        row: Any = await maybe_one(db, repo.DIRECT_FIND, [provider_id, family_user_id])
        return row["id"] if row else None

    async def members_of(thread_id: str, provider_user_id: str) -> str:
        await db.query(repo.UPSERT_MEMBERS, [thread_id, provider_user_id, family_user_id])
        return thread_id

    names: Any = await maybe_one(db, repo.DIRECT_NAMES, [provider_id, family_user_id])
    if names["providerUserId"] == family_user_id:
        return None
    found = await find()
    if found and await maybe_one(db, repo.DIRECT_HAS_MESSAGES, [found]):
        return await members_of(found, names["providerUserId"])
    peers = await db.query(repo.PROVIDERS_OF, [names["providerUserId"], family_user_id])
    if len(peers) == 2:
        return await pair_thread(db, names["providerUserId"], family_user_id)
    if not found:
        await db.query(
            repo.INSERT_DIRECT,
            [new_id("cnv"), provider_id, family_user_id, names["title"]],
        )
    thread_id = await find()
    assert thread_id is not None
    return await members_of(thread_id, names["providerUserId"])


async def chat_with_family(db: Db, provider_id: str, family_user_id: str) -> str:
    thread_id = await direct_thread(db, provider_id, family_user_id)
    if thread_id is None:
        raise fail.bad_request(MESSAGE_COPY["ownPage"])
    return thread_id


async def family_user_of(db: Db, player_id: str) -> str:
    row: Any = await maybe_one(db, repo.FAMILY_USER, [player_id])
    return row["userId"]


async def pair_thread(db: Db, a: str, b: str) -> str:
    low, high = (a, b) if a < b else (b, a)
    await db.query(
        repo.INSERT_PAIR,
        [new_id("cnv"), low, high],
    )
    thread_id: Any = await maybe_one(db, repo.PAIR_FIND, [low, high])
    await db.query(
        repo.UPSERT_MEMBERS,
        [thread_id["id"], low, high],
    )
    return thread_id["id"]


async def one_to_one_thread(db: Db, a: str, b: str) -> str:
    rows = await db.query(repo.PROVIDERS_OF, [a, b])
    if len(rows) == 1:
        return await chat_with_family(db, rows[0]["providerId"], b if rows[0]["userId"] == a else a)
    return await pair_thread(db, a, b)


async def start_for_registration(db: Db, actor: Actor, registration_id: str) -> str:
    reg: Any = await maybe_one(
        db,
        repo.START_REG,
        [registration_id],
    )
    if not reg or reg["providerId"] != actor["providerId"]:
        raise fail.not_found("Sign-up")
    return await chat_with_family(db, reg["providerId"], reg["bookerId"])


async def group_convo(db: Db, insert: GroupInsert) -> str:
    await db.query(
        repo.group_insert_sql(insert["column"]),
        [new_id("cnv"), insert["providerId"], insert["kind"], insert["value"], insert["title"], insert["mode"]],
    )
    row: Any = await maybe_one(db, repo.group_find_sql(insert["column"]), [insert["value"], insert["kind"]])
    if in_transaction(db):
        await sync_member_rows(db, row["id"], insert["kind"])
        await settle_aliases(row["id"], db)
        return row["id"]
    await sync_members(db, row["id"], insert["kind"])
    return row["id"]


async def create_thread_rows_in_tx(t: Db, spec: ThreadSpec) -> str:
    await t.query(
        repo.group_insert_sql(spec["column"]),
        [new_id("cnv"), spec["providerId"], spec["kind"], spec["value"], spec["title"], "announcement" if spec["audience"] == "juniors" else "chat"],
    )
    row: Any = await maybe_one(t, repo.group_find_sql(spec["column"]), [spec["value"], spec["kind"]])
    await sync_member_rows(t, row["id"], spec["kind"])
    return row["id"]


async def settle_aliases(conversation_id: str, handle: Db | None = None) -> None:
    try:
        await assign_aliases(conversation_id, handle)
    except Exception as error:
        logger.warn("chat.alias_settle_failed", {"conversationId": conversation_id, "error": error})


async def offering_thread(db: Db, provider_id: str, offering_id: str) -> str:
    offering: Any = await maybe_one(
        db,
        repo.OFFERING_ROW_SQL,
        [offering_id, provider_id],
    )
    if not offering:
        raise fail.not_found("Group")
    return await group_convo(
        db,
        {
            "kind": "offering",
            "providerId": provider_id,
            "title": offering["title"],
            "mode": "announcement" if offering["audience"] == "juniors" else "chat",
            "column": "offering_id",
            "value": offering_id,
        },
    )


def per_date_title(title: str, starts_at: datetime, time_zone: str) -> str:
    at = starts_at if starts_at.tzinfo else starts_at.replace(tzinfo=UTC)
    zoned = at.astimezone(zone_info(time_zone))
    weekday = SHORT_WEEKDAYS[(zoned.weekday() + 1) % 7]
    month_day = f"{SHORT_MONTHS[zoned.month - 1]} {zoned.day}"
    return f"{title} · {weekday} {month_day}"


async def session_thread(t: Db, session: SessionThread) -> str:
    await t.query(
        repo.INSERT_SESSION_THREAD,
        [
            new_id("cnv"),
            session["providerId"],
            session["offeringId"],
            session["id"],
            per_date_title(session["title"], session["startsAt"], session["timezone"]),
            "announcement" if session["audience"] == "juniors" else "chat",
        ],
    )
    row: Any = await maybe_one(t, repo.SESSION_FIND, [session["id"]])
    await sync_member_rows(t, row["id"], "offering")
    return row["id"]


async def is_repeating_offering(db: Db, offering_id: str) -> bool:
    return bool(await maybe_one(db, repo.REPEATING_CHECK, [offering_id]))


async def archive_past_session_chats(db: Db) -> int:
    return len(await db.query(repo.ARCHIVE_SESSION_CHATS))


async def event_thread(db: Db, event_id: str) -> str:
    event: Any = await maybe_one(db, repo.EVENT_ROW, [event_id])
    if not event:
        raise fail.not_found("Event")
    return await group_convo(
        db,
        {
            "kind": "event",
            "providerId": event["providerId"],
            "title": event["title"],
            "mode": "announcement" if event["audience"] == "juniors" else "chat",
            "column": "event_id",
            "value": event_id,
        },
    )


async def group_thread(db: Db, provider_id: str, group_id: str) -> str:
    group: Any = await maybe_one(
        db,
        repo.GROUP_ROW,
        [group_id, provider_id],
    )
    if not group:
        raise fail.not_found("Group")
    return await group_convo(
        db,
        {
            "kind": "group",
            "providerId": provider_id,
            "title": group["name"],
            "mode": "announcement" if group["juniors"] else "chat",
            "column": "group_id",
            "value": group_id,
        },
    )


async def pins_for_thread(db: Db, actor: Actor, conversation_id: str) -> list[ThreadPin]:
    return await db.query(
        repo.PINS_SQL,
        [conversation_id, actor["userId"]],
    )


def as_coach(convo: Convo, actor: Actor) -> CoachView:
    if not convo["providerId"] or not convo["providerUserId"] or actor["userId"] != convo["providerUserId"]:
        raise fail.forbidden()
    return {**convo, "providerId": convo["providerId"], "providerUserId": convo["providerUserId"], "coachName": convo["coachName"] or ""}


async def require_coach_thread(db: Db, actor: Actor, conversation_id: str) -> CoachView:
    return as_coach(await require_member(db, actor, conversation_id), actor)


async def user_block_target(db: Db, actor: Actor, conversation_id: str) -> str | None:
    convo = await require_member(db, actor, conversation_id)
    if convo["kind"] == "pair":
        return other_of(convo, actor["userId"])
    if convo["kind"] == "direct" and actor["userId"] != convo["providerUserId"]:
        return convo["providerUserId"]
    if convo["kind"] == "direct":
        return None
    raise fail.bad_request(MESSAGE_COPY["oneToOneOnly"])
