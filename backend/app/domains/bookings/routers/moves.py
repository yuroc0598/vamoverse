from typing import Annotated

from fastapi import APIRouter, Path

from app.api.deps import CurrentUser, Database, LinkToken
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.bookings.schemas import MoveCantMakeIt, MoveOk, MoveRequestAnswers, MoveRetract
from app.domains.bookings.service import move_decide as move_decide_svc
from app.domains.bookings.service import move_ok as move_ok_svc
from app.domains.bookings.service import move_requests as move_requests_svc
from app.domains.bookings.types import MoveAnswersResult, MoveCard, MoveConflict
from app.domains.todo.service.todo_completion import finishing_todo

router = APIRouter(prefix="/move-requests", tags=["bookings"], route_class=ApiRoute)
ChangeId = Annotated[str, Path(alias="changeId")]


@router.post(
    "/{changeId}/answers",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Answer a move request for each of your players, all at once.",
)
async def answer_move_request(db: Database, actor: CurrentUser, change_id: ChangeId, body: MoveRequestAnswers, link: LinkToken = None) -> MoveAnswersResult:
    given = [a.given() for a in body.answers]
    return await finishing_todo(
        "moves.answer",
        actor,
        {"changeId": change_id, "version": body.version, "answers": given},
        lambda: move_decide_svc.answer_change_flow(db, actor, change_id, body.version, given, link),
    )


@router.get("/{changeId}", summary="One move request, with your own players and dates.")
async def get_move_request(db: Database, actor: CurrentUser, change_id: ChangeId, link: LinkToken = None) -> MoveCard:
    return await move_requests_svc.get_family_card(db, actor, change_id, link)


@router.post(
    "/{changeId}/ok",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Say OK to a move the coach made at once, for each of your players.",
)
async def ok_move_request(db: Database, actor: CurrentUser, change_id: ChangeId, body: MoveOk, link: LinkToken = None) -> MoveCard:
    return await finishing_todo(
        "moves.okPlayers",
        actor,
        {"changeId": change_id, "version": body.version, "playerIds": body.player_ids},
        lambda: move_ok_svc.ok_players_flow(db, actor, change_id, body.version, body.player_ids, link),
    )


@router.post(
    "/{changeId}/cant-make-it",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Say you can't make the moved time, coming off at no charge.",
)
async def cant_make_it_move_request(db: Database, actor: CurrentUser, change_id: ChangeId, body: MoveCantMakeIt, link: LinkToken = None) -> MoveCard:
    return await finishing_todo(
        "moves.cantMakeIt",
        actor,
        {"changeId": change_id, "version": body.version, "playerIds": body.player_ids},
        lambda: move_ok_svc.cant_make_it_flow(db, actor, change_id, body.version, body.player_ids, body.reason_key, body.note, link),
    )


@router.post(
    "/{changeId}/retract",
    dependencies=[ONCE],
    responses={409: {"model": MoveConflict}},
    summary="Take back your own move request.",
)
async def retract_move_request(db: Database, actor: CurrentUser, change_id: ChangeId, body: MoveRetract) -> MoveCard:
    return await move_decide_svc.retract_family_flow(db, actor, change_id, body.version)
