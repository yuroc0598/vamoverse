from typing import Any

from app.core.db import Db, maybe_one, update_row
from app.domains.coaches.types import MyPageVisibility
from app.domains.schedule.types import SessionView


async def visibility(db: Db, provider_id: str) -> MyPageVisibility | None:
    return await maybe_one(
        db,
        'SELECT show_credentials AS "showCredentials", show_upcoming AS "showUpcoming" FROM providers WHERE id = $1',
        [provider_id],
    )


async def exists(db: Db, provider_id: str) -> bool:
    return await maybe_one(db, "SELECT id FROM providers WHERE id = $1", [provider_id]) is not None


async def update_visibility(db: Db, provider_id: str, patch: dict[str, Any]) -> None:
    await update_row(db, "providers", provider_id, patch)


async def hidden_sessions(db: Db, provider_id: str) -> list[str]:
    rows = await db.query(
        'SELECT session_id AS "sessionId" FROM my_page_hidden_sessions WHERE provider_id = $1 ORDER BY hidden_at',
        [provider_id],
    )
    return [r["sessionId"] for r in rows]


async def hidden_events(db: Db, provider_id: str) -> list[str]:
    rows = await db.query(
        'SELECT event_id AS "eventId" FROM my_page_hidden_events WHERE provider_id = $1 ORDER BY hidden_at',
        [provider_id],
    )
    return [r["eventId"] for r in rows]


async def hidden_offerings(db: Db, provider_id: str) -> list[str]:
    rows = await db.query(
        'SELECT offering_id AS "offeringId" FROM my_page_hidden_offerings WHERE provider_id = $1 ORDER BY hidden_at',
        [provider_id],
    )
    return [r["offeringId"] for r in rows]


async def hidden_session_ids(db: Db, provider_id: str) -> set[str]:
    rows = await db.query('SELECT session_id AS "sessionId" FROM my_page_hidden_sessions WHERE provider_id = $1', [provider_id])
    return {r["sessionId"] for r in rows}


async def own_session(db: Db, provider_id: str, session_id: str) -> bool:
    return await maybe_one(db, "SELECT id FROM sessions WHERE id = $1 AND provider_id = $2", [session_id, provider_id]) is not None


async def own_event(db: Db, provider_id: str, event_id: str) -> bool:
    return (
        await maybe_one(
            db,
            """SELECT e.id FROM events e JOIN event_hosts h ON h.event_id = e.id
     WHERE e.id = $1 AND h.user_id = (SELECT user_id FROM providers WHERE id = $2) AND h.status = 'accepted'""",
            [event_id, provider_id],
        )
        is not None
    )


async def own_offering(db: Db, provider_id: str, offering_id: str) -> bool:
    return await maybe_one(db, "SELECT id FROM offerings WHERE id = $1 AND provider_id = $2", [offering_id, provider_id]) is not None


async def hide_session(db: Db, provider_id: str, session_id: str) -> None:
    await db.query(
        "INSERT INTO my_page_hidden_sessions (provider_id, session_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [provider_id, session_id],
    )


async def unhide_session(db: Db, provider_id: str, session_id: str) -> None:
    await db.query("DELETE FROM my_page_hidden_sessions WHERE provider_id = $1 AND session_id = $2", [provider_id, session_id])


async def hide_offering(db: Db, provider_id: str, offering_id: str) -> None:
    await db.query(
        "INSERT INTO my_page_hidden_offerings (provider_id, offering_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [provider_id, offering_id],
    )


async def unhide_offering(db: Db, provider_id: str, offering_id: str) -> None:
    await db.query("DELETE FROM my_page_hidden_offerings WHERE provider_id = $1 AND offering_id = $2", [provider_id, offering_id])


async def hide_event(db: Db, provider_id: str, event_id: str) -> None:
    await db.query(
        "INSERT INTO my_page_hidden_events (provider_id, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [provider_id, event_id],
    )


async def unhide_event(db: Db, provider_id: str, event_id: str) -> None:
    await db.query("DELETE FROM my_page_hidden_events WHERE provider_id = $1 AND event_id = $2", [provider_id, event_id])


async def upcoming(db: Db, session_select: str, provider_id: str, now: object) -> list[SessionView]:
    return await db.query(
        f"""{session_select}
     WHERE s.provider_id = $1 AND s.status = 'scheduled' AND o.status = 'active' AND o.visibility = 'public'
       AND s.starts_at > $2::timestamptz
       AND NOT EXISTS (SELECT 1 FROM my_page_hidden_offerings h WHERE h.provider_id = $1 AND h.offering_id = o.id)
     ORDER BY s.starts_at, s.id""",
        [provider_id, now],
    )
