from typing import Annotated, Literal

from fastapi import APIRouter, Path

from app.api.deps import QUEUES_NOTHING, CurrentUser, Database
from app.api.route import ApiRoute
from app.domains.calendar_sync.schemas import AuthorizationBody, ConnectBody, GrantBody
from app.domains.calendar_sync.service import connections as sync
from app.domains.calendar_sync.service import oauth
from app.domains.calendar_sync.types import AuthorizationAnswer, Calendars, ConnectionRow, Connections

router = APIRouter(route_class=ApiRoute, tags=["calendar"])
Provider = Annotated[Literal["google", "outlook"], Path(alias="provider", description="Which calendar: google or outlook.")]


@router.get("/calendar/connections", summary="Your Google and Outlook connections, and whether the server can reach them.")
async def get_calendar_connections(db: Database, me: CurrentUser) -> Connections:
    return await sync.list_connections(db, me["userId"])


@router.post("/calendar/connections/{provider}/authorization", dependencies=[QUEUES_NOTHING], summary="Start connecting a calendar.")
async def start_calendar_authorization(db: Database, me: CurrentUser, provider: Provider, form: AuthorizationBody) -> AuthorizationAnswer:
    return await oauth.start_authorization(db, me["userId"], provider, form.client)


@router.post("/calendar/connections/{provider}/grant", dependencies=[QUEUES_NOTHING], summary="Claim the ticket, then choose a calendar.")
async def claim_calendar_grant(db: Database, me: CurrentUser, provider: Provider, form: GrantBody) -> ConnectionRow:
    return await sync.claim_grant(db, me["userId"], provider, form.grant)


@router.get("/calendar/connections/{provider}/calendars", summary="The calendars you may write to.")
async def list_connection_calendars(db: Database, me: CurrentUser, provider: Provider) -> Calendars:
    return await sync.list_calendars(db, me["userId"], provider)


@router.put("/calendar/connections/{provider}", dependencies=[QUEUES_NOTHING], summary="Link a calendar; your lessons and bookings appear in it.")
async def choose_connection_calendar(db: Database, me: CurrentUser, provider: Provider, form: ConnectBody) -> ConnectionRow:
    return await sync.choose_calendar(db, me["userId"], provider, form.calendar)


@router.delete("/calendar/connections/{provider}", dependencies=[QUEUES_NOTHING], summary="Take our entries out and give the permission back.")
async def disconnect_calendar_connection(db: Database, me: CurrentUser, provider: Provider) -> ConnectionRow:
    return await sync.disconnect(db, me["userId"], provider)
