from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.domains.chat.repo import message_details as repo
from app.domains.chat.types import MessageContact

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor


async def resolve_contacts(db: Db, actor: Actor, rows: Sequence[Mapping[str, Any]]) -> dict[str, MessageContact]:
    out: dict[str, MessageContact] = {}
    c_rows = [r for r in rows if r["kind"] == "contact" and (r["contactPlayerId"] or r["contactProviderId"])]
    if not c_rows:
        return out
    player_ids = list(dict.fromkeys(r["contactPlayerId"] for r in c_rows if r["contactPlayerId"]))
    provider_ids = list(dict.fromkeys(r["contactProviderId"] for r in c_rows if r["contactProviderId"]))
    players = (
        await db.query(
            repo.CONTACT_PLAYERS,
            [player_ids],
        )
        if player_ids
        else []
    )
    by_player = {p["id"]: p for p in players}
    coached = {r["id"] for r in await db.query(repo.COACHED_PLAYERS, [actor["providerId"], player_ids])} if player_ids and actor["providerId"] else set()
    providers = (
        await db.query(
            repo.CONTACT_PROVIDERS,
            [provider_ids],
        )
        if provider_ids
        else []
    )
    by_provider = {p["id"]: p for p in providers}
    contact_users = list(dict.fromkeys([p["userId"] for p in players if p["userId"]] + [p["userId"] for p in providers]))
    blocked = {r["id"] for r in await db.query(repo.BLOCKED_ANY, [actor["userId"], contact_users])} if contact_users else set()
    for r in c_rows:
        if r["contactProviderId"]:
            p = by_provider.get(r["contactProviderId"]) or {"id": None, "name": r["body"], "slug": None, "username": None, "userId": None}
            href = None if not p["slug"] or p["userId"] in blocked else f"/p/{p['slug']}"
            out[r["id"]] = MessageContact(playerId=None, providerId=p["id"], name=p["name"], slug=p["slug"], username=p["username"], viewHref=href)
        elif r["contactPlayerId"]:
            p = by_player.get(r["contactPlayerId"])
            if not p:
                out[r["id"]] = MessageContact(playerId=None, providerId=None, name=r["body"], slug=None, username=None, viewHref=None)
                continue
            adult_account = p["userId"] is not None and p["guardian"] is None
            visible = (
                r["contactPlayerId"] in coached
                or (p["userId"] is not None and p["userId"] == actor["userId"])
                or (p["guardian"] is not None and p["guardian"] == actor["userId"])
            )
            href = None if p["userId"] in blocked else (f"/players/{p['userId']}" if adult_account else (f"/people/{p['id']}" if visible else None))
            out[r["id"]] = MessageContact(
                playerId=p["id"],
                providerId=None,
                name=p["name"],
                slug=None,
                username=p["username"],
                viewHref=href,
            )
    return out
