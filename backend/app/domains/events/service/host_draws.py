from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db, tx
from app.domains.events.service import draws as draws_svc
from app.domains.events.service import events as events_svc
from app.domains.events.service import host_access as access
from app.domains.events.service import lists as lists_svc
from app.domains.events.service import pairing as pairing_svc
from app.domains.events.service import registration_records as records_svc

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.types import DrawMatch, DrawView, Format, MatchTiebreak, SetScore


async def pair_registration(db: Db, actor: Actor, registration_id: str, partner_registration_id: str) -> None:
    reg = await records_svc.require_registration(db, registration_id)
    await access.require_draw_perm(db, actor, reg["eventId"], "canRunDraw")
    async with tx() as t:
        await events_svc.require_event_row(t, reg["eventId"], for_update=True)
        await pairing_svc.pair_registrations(t, registration_id, partner_registration_id, "host")


async def unpair_registration(db: Db, actor: Actor, registration_id: str) -> None:
    reg = await records_svc.require_registration(db, registration_id)
    await access.require_draw_perm(db, actor, reg["eventId"], "canRunDraw")
    async with tx() as t:
        await events_svc.require_event_row(t, reg["eventId"], for_update=True)
        await pairing_svc.unpair_registration(t, registration_id, notify=True)


async def make_draw(db: Db, actor: Actor, option_id: str, draw_format: Format, seeding: Literal["rating", "random"]) -> DrawView:
    d = await access.division_for(db, actor, option_id, "canRunDraw")
    async with tx() as t:
        await events_svc.require_event_row(t, d["eventId"], for_update=True)
        await draws_svc.generate_draw(t, d, draw_format, seeding)
    return await access.view_draw(db, actor, d["eventId"], d["id"])


async def publish_draw(db: Db, actor: Actor, option_id: str) -> DrawView:
    d = await access.division_for(db, actor, option_id, "canRunDraw")
    async with tx() as t:
        await draws_svc.publish_draw(t, d)
    return await access.view_draw(db, actor, d["eventId"], d["id"])


async def set_seeds(db: Db, actor: Actor, option_id: str, order: list[str]) -> DrawView:
    d = await access.division_for(db, actor, option_id, "canRunDraw")
    async with tx() as t:
        await events_svc.require_event_row(t, d["eventId"], for_update=True)
        await draws_svc.set_seeds(t, d, order)
    return await access.view_draw(db, actor, d["eventId"], d["id"])


async def get_draw(db: Db, actor: Actor | None, event_id: str, option_id: str) -> DrawView:
    return await access.view_draw(db, actor, event_id, option_id)


async def schedule_match(db: Db, actor: Actor, match_id: str, starts_at: str | None, court_label: str | None) -> DrawMatch | None:
    m = await draws_svc.require_match(db, match_id)
    d = await access.division_for(db, actor, m["optionId"], "canScore")
    at = lists_svc.parse_instant(starts_at) if starts_at is not None else None
    async with tx() as t:
        await events_svc.require_event_row(t, d["eventId"], for_update=True)
        await draws_svc.schedule_match(t, m, d, at, court_label)
    return _match_in(await access.view_draw(db, actor, d["eventId"], d["id"]), match_id)


async def set_match_result(
    db: Db,
    actor: Actor,
    match_id: str,
    outcome: Literal["default", "completed", "retired", "walkover"],
    winner: Literal["a", "b"],
    sets: list[SetScore] | None,
    match_tiebreak: MatchTiebreak | None,
) -> DrawView:
    m = await draws_svc.require_match(db, match_id)
    d = await access.division_for(db, actor, m["optionId"], "canScore")
    async with tx() as t:
        await events_svc.require_event_row(t, d["eventId"], for_update=True)
        fresh = await draws_svc.require_match(t, m["id"])
        await draws_svc.record_result(t, fresh, actor["userId"], outcome=outcome, winner=winner, sets=sets, match_tiebreak=match_tiebreak)
    return await access.view_draw(db, actor, d["eventId"], d["id"])


async def clear_match_result(db: Db, actor: Actor, match_id: str) -> DrawView:
    m = await draws_svc.require_match(db, match_id)
    d = await access.division_for(db, actor, m["optionId"], "canScore")
    async with tx() as t:
        await events_svc.require_event_row(t, d["eventId"], for_update=True)
        await draws_svc.clear_result(t, await draws_svc.require_match(t, m["id"]))
    return await access.view_draw(db, actor, d["eventId"], d["id"])


def _match_in(view: DrawView, match_id: str) -> DrawMatch | None:
    return next((x for r in view["rounds"] for x in r["matches"] if x["id"] == match_id), None)
