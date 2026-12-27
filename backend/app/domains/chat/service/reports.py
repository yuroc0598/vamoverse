from __future__ import annotations

from typing import TYPE_CHECKING, Literal, NoReturn

from app.core import clock, text
from app.core.db import Db, maybe_one, tx
from app.core.errors import fail
from app.core.ids import new_id
from app.domains.app_info.flags import report_v3_enabled
from app.domains.bookings.service.blocks import end_everything_between
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.chat.repo import reports as repo
from app.domains.chat.service.threads import group_report_access, load_convo, require_coach_thread, user_block_target
from app.domains.settlement.service.settlement import run_effects
from app.domains.students.service.blocks import block_user, lock_block_pair
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.bookings.types import PairClosed
    from app.domains.chat.types import Convo, GroupReport, GroupReportAccess, ReportPersonResult, ThreadReportResult

REPORT_REASONS = ("spam", "harassment", "other")


async def report_person(db: Db, actor: Actor, thread_id: str, reason: str | None, evidence_message_ids: list[str] | None) -> ReportPersonResult:
    result = await report_thread(db, actor, thread_id, reason, evidence_message_ids)
    if not result["blocked"]:
        return {"reported": True, "blocked": False}
    return {"reported": True, "alreadyReported": result["alreadyReported"], "blocked": result["blocked"]}


async def report_thread(db: Db, actor: Actor, thread_id: str, reason: str | None, evidence_message_ids: list[str] | None = None) -> ThreadReportResult:
    other = await user_block_target(db, actor, thread_id)
    if other:
        if not report_v3_enabled():
            await db.query(repo.LEGACY_REPORT, [new_id("rpt"), thread_id, actor["userId"], other, reason or None])
            return {"reported": True, "alreadyReported": False, "blocked": False}
        return await _report_v3(db, actor, thread_id, None, other, reason, evidence_message_ids)
    convo = await require_coach_thread(db, actor, thread_id)
    if not convo["directUserId"]:
        raise fail.bad_request(MESSAGE_COPY["oneToOneOnly"])
    reported = convo["directUserId"]
    if not report_v3_enabled():
        await db.query(repo.LEGACY_COACH_REPORT, [new_id("rpt"), convo["providerId"], convo["id"], actor["userId"], reported, reason or None])
        return {"reported": True, "alreadyReported": False, "blocked": False}
    return await _report_v3(db, actor, thread_id, convo["providerId"], reported, reason, evidence_message_ids)


async def _report_v3(
    db: Db, actor: Actor, thread_id: str, provider_id: str | None, reported: str, reason: str | None, evidence_message_ids: list[str] | None = None
) -> ThreadReportResult:
    ids = list(dict.fromkeys(part for part in [(text.trim(entry) if isinstance(entry, str) else "") for entry in evidence_message_ids or []] if part))
    if not ids:
        async with tx() as t:
            await lock_block_pair(t, actor["userId"], reported)
            existing = await maybe_one(t, repo.EXISTING_REPORT, [thread_id, actor["userId"], reported])
            report_id = existing["id"] if existing else new_id("rpt")
            if existing is None:
                await t.query(repo.LEGACY_V3_REPORT, [report_id, provider_id, thread_id, actor["userId"], reported, reason or None])
            await block_user(t, actor["userId"], reported)
            ended = await end_everything_between(t, actor["userId"], reported)
            already = existing is not None
        await _run_block_effects(db, ended)
        return {"reported": True, "alreadyReported": already, "blocked": True}
    if not reason or reason not in REPORT_REASONS:
        raise fail.bad_request("Pick a reason for the report.", {"reason": "reason_required"})
    if len(ids) > 20:
        raise fail.bad_request("Pick at most 20 messages as evidence.", {"reason": "evidence_too_many"})
    rows = await db.query(repo.EVIDENCE_ROWS, [thread_id, ids])
    if len(rows) != len(ids):
        raise fail.bad_request("Evidence must come from this conversation.", {"reason": "evidence_foreign"})
    if not any(row["sender"] == reported for row in rows):
        raise fail.bad_request("Evidence must include a message from the reported person.", {"reason": "evidence_reported_missing"})
    bodies = {row["id"]: row["body"] for row in rows}
    async with tx() as t:
        await lock_block_pair(t, actor["userId"], reported)
        existing = await maybe_one(t, repo.EXISTING_REPORT, [thread_id, actor["userId"], reported])
        report_id = existing["id"] if existing else new_id("rpt")
        if existing is None:
            await t.query(repo.V3_REPORT, [report_id, provider_id, thread_id, actor["userId"], reported, reason])
        for message_id in ids:
            await t.query(repo.ADD_EVIDENCE, [report_id, message_id, bodies[message_id]])
        await block_user(t, actor["userId"], reported)
        ended = await end_everything_between(t, actor["userId"], reported)
        already = existing is not None
    await _run_block_effects(db, ended)
    return {"reported": True, "alreadyReported": already, "blocked": True}


async def _run_block_effects(db: Db, ended: PairClosed) -> None:
    effects = add_effects(no_effects(), ended["effects"])
    effects["checkouts"] = [*(effects.get("checkouts") or []), *ended["pages"]]
    await run_effects(db, effects)


async def group_report_standing(db: Db, actor: Actor, convo: Convo | None) -> Literal["duplicate", "eligible", "ineligible"]:
    if convo is None or convo["archivedAt"]:
        return "ineligible"
    standing_sql = repo.group_report_standing_sql(convo["kind"])
    rows = await db.query(standing_sql, [convo["id"], actor["userId"], clock.business_now()] if "$3" in standing_sql else [convo["id"], actor["userId"]])
    if not rows:
        return "ineligible"
    return "duplicate" if rows[0]["duplicate"] else "eligible"


def _refuse_group_report(access: GroupReportAccess) -> NoReturn:
    if access == "not_group":
        raise fail.bad_request(MESSAGE_COPY["reportGroupNotGroup"], {"reason": "not_group"})
    if access == "group_admin":
        raise fail.forbidden(MESSAGE_COPY["reportGroupAdmin"], {"reason": "group_admin"})
    raise fail.not_found("Conversation")


async def report_group_conversation(db: Db, actor: Actor, thread_id: str, reason: Literal["other", "spam", "harassment"]) -> GroupReport:
    for _ in range(3):
        convo = await load_convo(db, thread_id)
        if convo is None:
            _refuse_group_report("not_found")
        insert_sql = repo.group_report_insert(convo["kind"])
        inserted = await db.query(
            insert_sql,
            [thread_id, actor["userId"], new_id("rpt"), reason, clock.business_now()]
            if "$5" in insert_sql
            else [thread_id, actor["userId"], new_id("rpt"), reason],
        )
        if inserted:
            return {"reported": True, "alreadyReported": False}
        standing = await group_report_standing(db, actor, convo)
        if standing == "duplicate":
            return {"reported": True, "alreadyReported": True}
        if standing == "ineligible":
            access = await group_report_access(db, actor, convo)
            if access != "ok":
                _refuse_group_report(access)
    raise Exception("group report did not settle")
