from __future__ import annotations

from typing import TYPE_CHECKING, Annotated

from fastapi import APIRouter, Path, status

from app.api.deps import CurrentUser, Database, tracks
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.core.db import tx
from app.domains.bookings.service.blocks import end_everything_between
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.connections.schemas import ReportConnection, RequestConnection
from app.domains.connections.service import connections as conn
from app.domains.connections.types import AcceptResult, RequestResult, RequestsList
from app.domains.settlement.service.settlement import run_effects

if TYPE_CHECKING:
    from app.domains.bookings.types import PairClosed

router = APIRouter(prefix="/connection-requests", tags=["connection-requests"], route_class=ApiRoute)
RequestId = Annotated[str, Path(alias="requestId", description="A request someone sent you.")]


@router.get("", summary="Requests people sent you, and the ones you sent that are still waiting.")
async def list_connection_requests(db: Database, actor: CurrentUser) -> RequestsList:
    return await conn.list_requests(db, actor)


@router.post(
    "",
    dependencies=[ONCE, tracks("connection.requested", extra=lambda given: {"withNote": bool(given.get("note"))})],
    status_code=status.HTTP_201_CREATED,
    summary="Ask someone to connect, with an optional note.",
)
async def request_connection(db: Database, actor: CurrentUser, asked: RequestConnection) -> RequestResult:
    return await conn.request_connection(db, actor, asked.user_id, asked.note)


@router.post(
    "/{requestId}/accept",
    dependencies=[ONCE, tracks("connection.accepted")],
    status_code=status.HTTP_201_CREATED,
    summary="Accept a request: you are connected, and your 1:1 opens with one first line.",
)
async def accept_connection(db: Database, actor: CurrentUser, request_id: RequestId) -> AcceptResult:
    return await conn.accept_request(db, actor, request_id)


@router.post(
    "/{requestId}/decline",
    dependencies=[ONCE, tracks("connection.declined")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Decline a request. The other person is not told.",
)
async def decline_connection(db: Database, actor: CurrentUser, request_id: RequestId) -> None:
    await conn.decline_request(db, actor, request_id)


@router.post(
    "/{requestId}/block",
    dependencies=[ONCE, tracks("connection.blocked")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Block the person who sent you a request: the request is declined and neither of you can find or message the other.",
)
async def block_connection(db: Database, actor: CurrentUser, request_id: RequestId) -> None:
    async with tx() as t:
        other = await conn.block_request_in_tx(t, actor, request_id, None)
        ended = await end_everything_between(t, actor["userId"], other)
    await _run_block(db, ended)


@router.post(
    "/{requestId}/report",
    dependencies=[ONCE, tracks("connection.reported")],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Report the person who sent you a request. We save the report, decline the request and block them.",
)
async def report_connection(db: Database, actor: CurrentUser, request_id: RequestId, report: ReportConnection) -> None:
    async with tx() as t:
        other = await conn.block_request_in_tx(t, actor, request_id, {"reason": report.reason})
        ended = await end_everything_between(t, actor["userId"], other)
    await _run_block(db, ended)


async def _run_block(db: Database, ended: PairClosed) -> None:
    effects = add_effects(no_effects(), ended["effects"])
    if ended["pages"]:
        effects["checkouts"] = [*(effects.get("checkouts") or []), *ended["pages"]]
    await run_effects(db, effects)


@router.post(
    "/{requestId}/hide",
    dependencies=[ONCE],
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Hide one invitation on your list only; the other person is unaffected.",
)
async def hide_connection_request(db: Database, actor: CurrentUser, request_id: RequestId) -> None:
    await conn.hide_invitation(db, actor, request_id)
