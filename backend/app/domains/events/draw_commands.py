from typing import Any

from app.commands.registry import Context, command
from app.domains.events.inputs import (
    DrawOptionRef,
    DrawViewInput,
    GenerateDrawInput,
    MatchId,
    PairInput,
    RecordResultInput,
    RegistrationId,
    ScheduleMatchInput,
    SetSeedsInput,
)
from app.domains.events.service import host_draws as draws_svc


@command("events.pair", access="user", mutates=True, assistant=False, summary="Pair two doubles entrants in the same division (hosts).")
async def pair_entries(ctx: Context, data: PairInput) -> Any:
    await draws_svc.pair_registration(ctx.db, ctx.me, data.registration_id, data.partner_registration_id)
    return {"paired": True}


@command("events.unpair", access="user", mutates=True, assistant=False, summary="Split a doubles pair before the draw (hosts).")
async def unpair_entry(ctx: Context, data: RegistrationId) -> Any:
    await draws_svc.unpair_registration(ctx.db, ctx.me, data.registration_id)
    return {"unpaired": True}


@command(
    "draws.generate",
    access="user",
    mutates=True,
    assistant=False,
    summary="Make (or remake) a division’s draft draw: single elimination or round robin, seeded by rating or at random.",
)
async def generate_draw(ctx: Context, data: GenerateDrawInput) -> Any:
    return await draws_svc.make_draw(ctx.db, ctx.me, data.option_id, data.format, data.seeding)


@command(
    "draws.setSeeds", access="user", mutates=True, assistant=False, summary="Set the seed order by hand (entry keys, best first) and rebuild the draft draw."
)
async def set_seeds(ctx: Context, data: SetSeedsInput) -> Any:
    return await draws_svc.set_seeds(ctx.db, ctx.me, data.option_id, data.order)


@command("draws.publish", access="user", mutates=True, assistant=False, summary="Publish a division’s draw: entrants are told and it shows on the event page.")
async def publish_draw(ctx: Context, data: DrawOptionRef) -> Any:
    return await draws_svc.publish_draw(ctx.db, ctx.me, data.option_id)


@command("draws.view", access="public", mutates=False, summary="A division’s draw: rounds, matches, times, courts, scores and (round robin) standings.")
async def view_draw_cmd(ctx: Context, data: DrawViewInput) -> Any:
    return await draws_svc.get_draw(ctx.db, ctx.actor, data.event_id, data.option_id)


@command(
    "matches.schedule",
    access="user",
    mutates=True,
    assistant=False,
    summary="Set or clear a match’s time and court. Players are told when the draw is published.",
)
async def schedule_match(ctx: Context, data: ScheduleMatchInput) -> Any:
    return await draws_svc.schedule_match(ctx.db, ctx.me, data.match_id, data.starts_at, data.court_label)


@command(
    "matches.result",
    assistant=False,
    access="user",
    mutates=True,
    summary="Enter or correct a result: set scores (with tiebreaks), an optional match tiebreak, the outcome and the winner. Winners move on.",
)
async def record_result(ctx: Context, data: RecordResultInput) -> Any:
    return await draws_svc.set_match_result(
        ctx.db,
        ctx.me,
        data.match_id,
        data.outcome,
        data.winner,
        [{"a": s.a, "b": s.b, "tiebreak": s.tiebreak} for s in data.sets] if data.sets is not None else None,
        {"a": data.match_tiebreak.a, "b": data.match_tiebreak.b} if data.match_tiebreak is not None else None,
    )


@command("matches.clearResult", access="user", mutates=True, assistant=False, summary="Clear a result (only until the next match has one).")
async def clear_result(ctx: Context, data: MatchId) -> Any:
    return await draws_svc.clear_match_result(ctx.db, ctx.me, data.match_id)
