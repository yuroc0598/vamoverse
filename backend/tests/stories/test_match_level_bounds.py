import httpx

from tests.stories.conftest import keyed
from tests.stories.people import card_coach
from tests.stories.test_match_seeding import _match


async def test_editing_an_event_keeps_division_level_bounds(api: httpx.AsyncClient) -> None:
    coach_headers = await card_coach(api)
    event_id, _ = await _match(
        api,
        coach_headers,
        [
            {
                "label": "Singles 8+",
                "priceCents": 0,
                "capacity": 16,
                "division": {"format": "singles", "gender": "open", "level": {"system": "utr", "min": 8, "max": 12}},
            }
        ],
    )
    changed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"title": "Fall Open 2"})
    assert changed.is_success, changed.text[:300]
    [option] = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]
    level = option["division"]["level"]
    assert (level["system"], level["min"], level["max"]) == ("utr", 8.0, 12.0)
