from __future__ import annotations

from app.core import db
from app.domains.events.service import host as host_svc
from tests import world


async def test_tournament_roster_shows_dec31_ages_and_dash_without_birth(database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Rosa Diaz")
    kid = await world.junior(parent, "Noah", 2016)
    grown = await world.player("Sam Lee")
    await db.db.query("UPDATE players SET birth_date = NULL, birth_year = NULL WHERE user_id = $1", [grown["userId"]])
    tourney = await world.camp(
        teacher,
        kind="match",
        title="Winter Open",
        audience="all",
        options=[{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    )
    event_id = tourney["event"]["id"]
    await world.registered(parent, tourney, playerId=kid["id"])
    await world.registered(grown, tourney)
    [span] = await db.db.query("SELECT date::text AS d FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    year = int(span["d"][:4])
    rows = await host_svc.list_event_registrations(db.db, teacher, event_id, None)
    by_name = {r["playerName"]: r for r in rows}
    assert by_name["Noah Diaz"]["age"] == year - 2016
    assert by_name["Noah Diaz"]["ageText"] == f"{year - 2016} on Dec 31, {year}"
    assert by_name["Sam Lee"]["age"] is None
    assert by_name["Sam Lee"]["ageText"] == "–"
