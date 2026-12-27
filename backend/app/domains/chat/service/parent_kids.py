from __future__ import annotations

from app.core.db import Db
from app.domains.chat.repo import members as repo
from app.domains.chat.repo.threads import IN_GROUP, OPEN_REG
from app.domains.chat.types import Convo, Person


async def parent_kids(db: Db, convo: Convo, user_ids: list[str]) -> dict[str, list[Person]]:
    ids = list(dict.fromkeys(user_ids))
    if not ids:
        return {}
    if convo["kind"] == "direct" and convo["providerId"]:
        rows = await db.query(repo.KIDS_OF_FAMILY_ANY, [convo["providerId"], ids])
    elif convo["kind"] == "offering" and convo["offeringId"]:
        where = "p.id IN (SELECT b.player_id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.offering_id = $2 AND " + IN_GROUP + ")"
        rows = await db.query(repo.kids_in_class_sql(where), [ids, convo["offeringId"]])
    elif convo["kind"] == "event" and convo["eventId"]:
        where = "p.id IN (SELECT r.player_id FROM event_registrations r JOIN events e ON e.id = r.event_id WHERE r.event_id = $2 AND " + OPEN_REG + ")"
        rows = await db.query(repo.kids_in_class_sql(where), [ids, convo["eventId"]])
    elif convo["kind"] == "group" and convo["groupId"]:
        where = "p.id IN (SELECT player_id FROM student_group_members WHERE group_id = $2)"
        rows = await db.query(repo.kids_in_class_sql(where), [ids, convo["groupId"]])
    else:
        return {}
    out: dict[str, list[Person]] = {}
    for r in rows:
        out.setdefault(r["guardian"], []).append({"playerId": r["playerId"], "name": r["name"]})
    return out
