import httpx

from app.core import db as _db
from tests.stories import money
from tests.stories.conftest import keyed


async def test_camp_dropping_venmo_tells_unpaid_venmo_bookers(api: httpx.AsyncClient) -> None:
    _, headers, maya, event_id, _, _ = await money.camp_world(api, methods=["card", "venmo"])
    changed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(headers), json={"methods": ["card"]})
    assert changed.is_success, changed.text[:300]
    notes = await _db.db.query(
        "SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.location_changed' ORDER BY created_at, id", [maya["userId"]]
    )
    assert len(notes) == 1
    assert "Venmo" in notes[0]["body"] and "card" in notes[0]["body"].lower()
