from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.core.text import fill_all
from app.domains.accounts.service.first_join import record_group_first_join
from app.domains.chat.service.threads import group_thread
from app.domains.progress.service.progress import on_client_list, progress_for, sessions_word
from app.domains.students.repo import groups as group_repo
from app.domains.students.repo import people as repo
from app.domains.students.service.blocks import pair_block_state
from app.domains.students.service.client_list import list_clients
from app.domains.students.service.groups import rating_text, require_students
from app.domains.students.service.importing import invite_url, list_invites
from app.shared.events_format import event_date_range
from app.shared.format import not_paid_amount
from app.shared.names import first_name
from app.shared.time import format_session_range
from app.shared.wording import BOOKING_STATUS_LABELS, REGISTRATION_STATUS_LABELS, STUDENT_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.students.types import (
        ComingCampRow,
        ComingLessonRow,
        FamilyKid,
        GroupCreated,
        InvitePage,
        PairBlockState,
        PastSessionRow,
        PersonComingUp,
        PersonFamilyRow,
        PersonHistoryRow,
        PersonPage,
        PersonRow,
    )


def _history_row(r: PastSessionRow) -> PersonHistoryRow:
    return {
        "sessionId": r["sessionId"],
        "title": r["title"],
        "whenText": format_session_range(r["startsAt"], r["endsAt"], r["timezone"]),
        "came": r["came"],
        "text": STUDENT_COPY["came"] if r["came"] else STUDENT_COPY["missed"],
    }


def _coming_up(lessons: list[ComingLessonRow], camps: list[ComingCampRow]) -> PersonComingUp:
    return {
        "title": STUDENT_COPY["comingUpTitle"],
        "rows": [
            *[
                {
                    "title": lesson["title"],
                    "whenText": format_session_range(lesson["startsAt"], lesson["endsAt"], lesson["timezone"]),
                    "statusText": BOOKING_STATUS_LABELS.get(lesson["status"]),
                    "sessionId": lesson["sessionId"],
                    "eventId": None,
                }
                for lesson in lessons
            ],
            *[
                {
                    "title": c["title"],
                    "whenText": event_date_range(c["startDate"], c["endDate"]),
                    "statusText": REGISTRATION_STATUS_LABELS.get(c["status"]),
                    "sessionId": None,
                    "eventId": c["eventId"],
                }
                for c in camps
            ],
        ],
    }


def _family(family: list[PersonFamilyRow], active: bool) -> list[FamilyKid]:
    return [{"playerId": f["playerId"], "name": f["name"], "age": f["age"], "photoUrl": f["photoUrl"] if active else None} for f in family]


def _fill_name(template: str, name: str) -> str:
    return fill_all(template, name=name)


def _blocked_person_page(player_id: str, person: PersonRow, past: list[PastSessionRow], blocked: PairBlockState) -> PersonPage:
    return {
        "playerId": player_id,
        "playerName": first_name(person["playerName"]),
        "junior": person["junior"],
        "age": None,
        "contactName": "",
        "contactUsername": person["contactUsername"],
        "removed": person["removed"],
        "notes": None,
        "family": [],
        "photoUrl": None,
        "paid": {"notPaidCents": 0, "text": STUDENT_COPY["allPaid"]},
        "rating": None,
        "comingUp": {"title": STUDENT_COPY["comingUpTitle"], "rows": []},
        "history": {"title": STUDENT_COPY["historyTitle"], "rows": [_history_row(r) for r in past]},
        "threadTarget": {"playerId": player_id},
        "blocked": blocked,
        "bookFor": None,
        "removeConfirm": _fill_name(STUDENT_COPY["removeConfirm"], person["playerName"]),
        "progress": None,
    }


async def person_page(db: Db, actor: Actor, player_id: str) -> PersonPage:
    provider_id = actor["providerId"]
    if provider_id is None:
        raise fail.not_found("Student")
    person = await maybe_one(db, repo.PERSON_SQL, [provider_id, player_id, clock.business_now()])
    if person is None:
        raise fail.not_found("Student")
    blocked_by = await maybe_one(db, repo.BLOCKED_BY_SQL, [person["contactUserId"], provider_id])
    if blocked_by is not None:
        past = await db.query(repo.PAST_SESSIONS_SQL, [player_id, provider_id])
        return _blocked_person_page(player_id, person, past, await pair_block_state(db, actor["userId"], person["contactUserId"]))
    lessons = await db.query(repo.COMING_LESSONS_SQL, [player_id, provider_id, clock.business_now()])
    camps = await db.query(repo.COMING_CAMPS_SQL, [player_id, provider_id, clock.business_now()])
    past = await db.query(repo.PAST_SESSIONS_SQL, [player_id, provider_id])
    family = await db.query(repo.FAMILY_SQL, [provider_id, player_id, clock.business_now()])
    active = await on_client_list(db, provider_id, player_id)
    owed_list = await list_clients(db, provider_id, player_id=player_id, include_archived=True)
    owed = owed_list[0] if owed_list else None
    not_paid_cents = owed["owedCents"] if owed else 0
    return {
        "playerId": player_id,
        "playerName": person["playerName"],
        "junior": person["junior"],
        "age": person["age"],
        "contactName": person["contactName"],
        "contactUsername": person["contactUsername"],
        "removed": person["removed"],
        "notes": person["notes"],
        "family": _family(family, active),
        "photoUrl": person["photoUrl"] if active else None,
        "paid": {"notPaidCents": not_paid_cents, "text": not_paid_amount(not_paid_cents) if not_paid_cents > 0 else STUDENT_COPY["allPaid"]},
        "rating": rating_text(person),
        "comingUp": _coming_up(lessons, camps),
        "history": {"title": STUDENT_COPY["historyTitle"], "rows": [_history_row(r) for r in past]},
        "threadTarget": {"playerId": player_id},
        "blocked": await pair_block_state(db, actor["userId"], person["contactUserId"]),
        "bookFor": None if person["removed"] else {"playerId": player_id},
        "removeConfirm": _fill_name(STUDENT_COPY["removeConfirm"], person["playerName"]),
        "progress": await progress_for(db, player_id, True, await sessions_word(db, provider_id)) if active else None,
    }


async def invite_page(db: Db, provider_id: str) -> InvitePage:
    provider = (await db.query(repo.INVITE_PROVIDER_SQL, [provider_id]))[0]
    return {"inviteUrl": invite_url(provider["slug"], provider["code"]), "pending": await list_invites(db, provider_id)}


async def create_group(db: Db, provider_id: str, name: str, player_ids: list[str]) -> GroupCreated:
    players = await require_students(db, provider_id, player_ids)
    group_id = new_id("grp")
    async with tx() as t:
        await t.query(group_repo.INSERT_GROUP_SQL, [group_id, provider_id, name])
        await t.query(group_repo.INSERT_GROUP_MEMBERS_SQL, [group_id, players])
        await record_group_first_join(t, group_id, players)
    return {"groupId": group_id, "threadId": await group_thread(db, provider_id, group_id)}
