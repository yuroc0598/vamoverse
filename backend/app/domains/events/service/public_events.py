from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.accounts.service import players as players_service
from app.domains.events.service import event_public as event_public_svc
from app.domains.events.service import host_access as access
from app.domains.events.service import lists as lists_svc
from app.domains.events.types import EventSearch
from app.shared.wording import BOOKING_COPY

if TYPE_CHECKING:
    from app.core.bodies import Page
    from app.core.paging import PageRequest
    from app.domains.accounts.types import Actor
    from app.domains.events.types import EventCard, EventKind, PublicEvent


async def list_events(db: Db, kind: EventKind | None, area: str | None, query: str | None, page: PageRequest) -> Page[EventCard]:
    return page.of(await lists_svc.find_events(db, EventSearch(kind=kind, area=area, query=query)), lambda row: row["id"])


async def get_event(db: Db, actor: Actor | None, event_id: str, partner: str | None) -> PublicEvent:
    public = await event_public_svc.event_public(db, event_id, actor, players_service.list_family)
    return {
        **public,
        "partnerInvite": await access.partner_invite(db, event_id, partner),
        "signedOutNote": None if actor else BOOKING_COPY["signedOutNote"],
    }
