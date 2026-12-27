from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.domains.accounts.service.players import player_ratings
from app.domains.accounts.service.visibility import readable_lines_many
from app.domains.find.repo import discovery as repo

if TYPE_CHECKING:
    from app.domains.find.types import FoundProvider
    from app.domains.schedule.types import SessionView


async def find_providers(db: Db, kind: str, area: str | None, query: str | None, viewer: str | None = None) -> list[FoundProvider]:
    rows = await db.query(repo.PROVIDERS_SQL, [kind, area or None, query or None, viewer])
    lines = await readable_lines_many(db, viewer or "", [r["ownerId"] for r in rows])
    out: list[FoundProvider] = []
    for r in rows:
        ratings = player_ratings(r)
        seen = lines.get(r["ownerId"], {})
        provider: FoundProvider = {
            "id": r["id"],
            "slug": r["slug"],
            "name": r["name"],
            "headline": r["headline"],
            "homeArea": r["homeArea"] if seen.get("city", True) else None,
            "offersCoaching": r["offersCoaching"],
            "offersHitting": r["offersHitting"],
            "ratePrivateCents": r["ratePrivateCents"],
            "rateHittingCents": r["rateHittingCents"],
            "safetyVerified": r["safetyVerified"],
            "ownNtrp": r["ownNtrp"],
            "ownUtr": r["ownUtr"],
            "ratings": ratings,
            "tier": r["tier"],
            "nextOpening": r["nextOpening"],
            "openSessions": r["openSessions"],
        }
        out.append(provider)
    return out


async def find_sessions(db: Db, kind: str, area: str | None, query: str | None, viewer: str | None = None) -> list[SessionView]:
    return await db.query(repo.SESSIONS_SQL, [kind, area or None, query or None, viewer])
