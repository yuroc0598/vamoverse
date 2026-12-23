from typing import Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CurrentUser, Database
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.events.schemas import DrawFormat, MatchResult, MatchSchedule, PairWith, SeedOrder
from app.domains.events.service import host_draws
from app.domains.events.types import DrawView

router = APIRouter(prefix="/host", tags=["events"], route_class=ApiRoute)
OptionId = Annotated[str, Path(alias="optionId")]
RegistrationId = Annotated[str, Path(alias="registrationId")]
MatchId = Annotated[str, Path(alias="matchId")]


@router.post(
    "/registrations/{registrationId}/pair",
    dependencies=[ONCE],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Pair two doubles entrants in the same division.",
)
async def pair_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId, pair: PairWith) -> None:
    await host_draws.pair_registration(db, actor, registration_id, pair.partner_registration_id)


@router.post(
    "/registrations/{registrationId}/unpair", dependencies=[ONCE], status_code=status.HTTP_204_NO_CONTENT, summary="Split a doubles pair before the draw."
)
async def unpair_registration(db: Database, actor: CurrentUser, registration_id: RegistrationId) -> None:
    await host_draws.unpair_registration(db, actor, registration_id)


@router.post("/event-options/{optionId}/draw", dependencies=[ONCE], status_code=status.HTTP_201_CREATED, summary="Build a division draw as a draft.")
async def make_draw(db: Database, actor: CurrentUser, option_id: OptionId, draw: DrawFormat) -> DrawView:
    return await host_draws.make_draw(db, actor, option_id, draw.format, draw.seeding)


@router.post("/event-options/{optionId}/draw/publish", dependencies=[ONCE], summary="Publish a division draw so entrants see it.")
async def publish_draw(db: Database, actor: CurrentUser, option_id: OptionId) -> DrawView:
    return await host_draws.publish_draw(db, actor, option_id)


@router.put("/event-options/{optionId}/draw/seeds", summary="Set the seed order by hand and rebuild the draft.")
async def set_seeds(db: Database, actor: CurrentUser, option_id: OptionId, seeds: SeedOrder) -> DrawView:
    return await host_draws.set_seeds(db, actor, option_id, seeds.order)


@router.put("/matches/{matchId}/schedule", status_code=status.HTTP_204_NO_CONTENT, summary="Set or clear a match time and court.")
async def schedule_match(db: Database, actor: CurrentUser, match_id: MatchId, schedule: MatchSchedule) -> None:
    await host_draws.schedule_match(db, actor, match_id, schedule.starts_at, schedule.court_label)


@router.put("/matches/{matchId}/result", summary="Enter or correct a match result. Winners move on.")
async def set_match_result(db: Database, actor: CurrentUser, match_id: MatchId, result: MatchResult) -> DrawView:
    return await host_draws.set_match_result(
        db,
        actor,
        match_id,
        result.outcome,
        result.winner,
        [{"a": entry.a, "b": entry.b, "tiebreak": entry.tiebreak} for entry in result.sets] if result.sets is not None else None,
        {"a": result.match_tiebreak.a, "b": result.match_tiebreak.b} if result.match_tiebreak is not None else None,
    )


@router.delete("/matches/{matchId}/result", summary="Clear a match result, unless the next match already has one.")
async def clear_match_result(db: Database, actor: CurrentUser, match_id: MatchId) -> DrawView:
    return await host_draws.clear_match_result(db, actor, match_id)
