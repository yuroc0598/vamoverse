from __future__ import annotations

from typing import TYPE_CHECKING, Literal

from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.text import fill
from app.domains.accounts.service.players import require_managed_player
from app.domains.app_info.flags import report_v3_enabled
from app.domains.chat.service.system import post_joined
from app.domains.connections.service.connections import connect_client
from app.domains.students.repo import students as repo
from app.domains.students.service.blocks import is_blocked, provider_user_id, require_not_blocked, require_pair_not_blocked
from app.shared.wording import MESSAGE_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.students.types import JoinedCrew


async def add_client(db: Db, provider_id: str, player_id: str, source: Literal["join", "booking"]) -> list[str]:
    await db.query(repo.ADD_CLIENT_SQL, [provider_id, player_id, source])
    joined = await db.query(repo.CLAIM_INVITES_SQL, [provider_id, player_id, source])
    by_phone = bool(await maybe_one(db, repo.PHONE_INVITES_WAITING_SQL, [[r["id"] for r in joined]])) if joined else False
    await connect_client(db, provider_id, player_id, "phone_invite" if by_phone else ("invite" if source == "join" else "booking"))
    return [r["id"] for r in joined]


async def join_crew(db: Db, actor: Actor, code: str, player_id: str | None = None) -> JoinedCrew:
    provider = await maybe_one(db, repo.FIND_PROVIDER_SQL, [code])
    if provider is None:
        raise fail.forbidden(MESSAGE_COPY["needsInvite"])
    player = await require_managed_player(db, actor, player_id if player_id is not None else actor["playerId"])
    if report_v3_enabled() and await is_blocked(db, provider["id"], actor["userId"]):
        raise fail.forbidden(MESSAGE_COPY["pairBlocked"], {"reason": "blocked_pair"})
    await require_not_blocked(db, provider["id"], actor["userId"])
    if report_v3_enabled():
        await require_pair_not_blocked(db, actor["userId"], await provider_user_id(db, provider["id"]))
    existing = await maybe_one(db, repo.CLIENT_STATUS_SQL, [provider["id"], player["id"]])
    if existing is not None and existing["status"] == "archived":
        raise fail.forbidden(fill(MESSAGE_COPY["rejoin"], coach=provider["displayName"]))
    joined_invite_ids = await add_client(db, provider["id"], player["id"], "join")
    await post_joined(db, provider["id"], actor["userId"], actor["displayName"])
    return {"providerName": provider["displayName"], "providerId": provider["id"], "joinedInviteIds": joined_invite_ids}
