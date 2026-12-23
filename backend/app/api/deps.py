from collections.abc import Callable
from typing import Annotated, Any

from fastapi import Depends, Header, Request, Security
from fastapi.security import APIKeyCookie, HTTPAuthorizationCredentials, HTTPBearer

from app.api.caller import CallerDep
from app.core.db import Db, db
from app.core.errors import fail
from app.domains.accounts.service.chat_boundary import chat_boundary_matches
from app.domains.accounts.types import Actor
from app.domains.bookings.service.sweep import release_expired_holds
from app.shared import access as gates
from app.shared.wording import ERROR_REASONS

FROM_THE_APP = HTTPBearer(auto_error=False, scheme_name="app", description="The session token from sign-in, sent as Authorization: Bearer.")
FROM_THE_WEBSITE = APIKeyCookie(
    name="__Host-vamo_session",
    auto_error=False,
    scheme_name="website",
    description="The website sign-in cookie (vamo_session during development).",
)


async def sign_in(
    who: CallerDep,
    _app: Annotated[HTTPAuthorizationCredentials | None, Depends(FROM_THE_APP)],
    _site: Annotated[str | None, Depends(FROM_THE_WEBSITE)],
) -> Actor | None:
    if who.sign_in_expired:
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_expired"})
    return who.actor


async def database() -> Db:
    return db


async def visitor(actor: Annotated[Actor | None, Depends(sign_in)]) -> Actor | None:
    return None if actor is None or actor.get("resettingPassword") else actor


async def account_during_reset(actor: Annotated[Actor | None, Depends(sign_in)]) -> Actor:
    if actor is None:
        raise fail.unauthorized()
    return actor


async def account(actor: Annotated[Actor, Depends(account_during_reset)]) -> Actor:
    return gates.need_account(actor)


async def verified_account(actor: Annotated[Actor, Depends(account)]) -> Actor:
    return gates.need_verified(actor)


async def current_user(actor: Annotated[Actor, Depends(verified_account)]) -> Actor:
    return gates.need_user(actor)


async def coach_id(actor: Annotated[Actor, Depends(current_user)]) -> str:
    return gates.need_coach(actor)


async def admin(actor: Annotated[Actor, Depends(current_user)]) -> Actor:
    return gates.need_admin(actor)


async def booker(actor: Annotated[Actor | None, Depends(visitor)]) -> Actor:
    if actor is None:
        raise fail.unauthorized(ERROR_REASONS["sign_in_required"], {"reason": "sign_in_required"})
    return await current_user(await verified_account(actor))


PageSession = Annotated[str | None, Header(alias="X-Page-Session", description="The website sends the sign-in its page was drawn for.")]


async def same_page_if_sent(who: CallerDep, _: Annotated[Actor, Depends(account_during_reset)], sent: PageSession = None) -> None:
    if sent is not None and who.auth_kind == "web" and not chat_boundary_matches(who.auth_session_key or "", sent):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})


async def same_page(who: CallerDep, _: Annotated[Actor, Depends(account)], sent: PageSession = None) -> None:
    if who.auth_kind == "web" and not chat_boundary_matches(who.auth_session_key or "", sent):
        raise fail.unauthorized(ERROR_REASONS["session_expired"], {"reason": "session_changed"})


async def release_holds() -> None:
    await release_expired_holds(db)


def tracks(event: str | Callable[[dict[str, Any]], str], **how: Any) -> Any:
    async def remember(request: Request) -> None:
        request.state.event = {"event": event, **how}

    return Depends(remember)


async def queues_nothing(request: Request) -> None:
    request.state.queues_nothing = True


Database = Annotated[Db, Depends(database)]
Visitor = Annotated[Actor | None, Depends(visitor)]
AccountDuringReset = Annotated[Actor, Depends(account_during_reset)]
Account = Annotated[Actor, Depends(account)]
VerifiedAccount = Annotated[Actor, Depends(verified_account)]
CurrentUser = Annotated[Actor, Depends(current_user)]
CoachId = Annotated[str, Security(coach_id, scopes=["coach"])]
Admin = Annotated[Actor, Security(admin, scopes=["admin"])]
Booker = Annotated[Actor, Depends(booker)]
LinkToken = Annotated[str | None, Header(alias="X-Link-Token", max_length=64, description="The secret part of a link from a message.")]
SAME_PAGE = Depends(same_page)
SAME_PAGE_IF_SENT = Depends(same_page_if_sent)
FRESH_SPOTS = Depends(release_holds)
QUEUES_NOTHING = Depends(queues_nothing)
