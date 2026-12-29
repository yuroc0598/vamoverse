import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _match(api: httpx.AsyncClient, coach_headers: dict[str, str], divisions: list[dict], **over) -> tuple[str, list[str]]:
    start = world.in_days(14)
    end = world.in_days(15)
    body = {
        "kind": "match",
        "locationName": "Central Park Courts",
        "title": "Fall Open",
        "audience": "adults",
        "capacity": 300,
        "schedule": {"startDate": start, "endDate": end, "startTime": "08:00", "endTime": "18:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": divisions,
    }
    body.update(over)
    made = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    options = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]
    return event_id, [o["id"] for o in options]


async def _player(api: httpx.AsyncClient, database: db.Db, name: str) -> tuple[dict[str, str], str]:
    headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    players = (await api.get("/v1/players", headers=headers)).json()["items"]
    return headers, next(p["id"] for p in players if p["guardianUserId"] is None)


async def test_level_checks_use_the_right_utr(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, _ = await _match(
        api,
        coach_headers,
        [
            {"label": "Doubles 8+", "priceCents": 0, "capacity": 16, "division": {"format": "doubles", "gender": "open", "level": {"system": "utr", "min": 8}}},
            {"label": "Singles 8+", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open", "level": {"system": "utr", "min": 8}}},
        ],
    )
    labels = {o["id"]: o["label"] for o in (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["options"]}
    dee_headers, dee_id = await _player(api, database, "Dee Doubles")
    await database.query("UPDATE players SET utr_singles = 7, utr_doubles = 9, tier = NULL WHERE id = $1", [dee_id])
    page = (await api.get(f"/v1/events/{event_id}", headers=dee_headers)).json()
    by = {labels[o["optionId"]]: o for o in page["family"][0]["options"]}
    assert by["Doubles 8+"]["eligible"] is True
    assert by["Singles 8+"]["eligible"] is False and by["Singles 8+"]["reason"] == "level_below"
    await database.query("UPDATE players SET utr_doubles = NULL WHERE id = $1", [dee_id])
    again = (await api.get(f"/v1/events/{event_id}", headers=dee_headers)).json()
    first = {labels[o["optionId"]]: o for o in again["family"][0]["options"]}["Doubles 8+"]
    assert first["eligible"] is False and first["reason"] == "level_below"


async def test_rating_seeds_use_pair_average_and_wtn_order(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    event_id, (dbl_id, _sgl_id) = await _match(
        api,
        coach_headers,
        [
            {"label": "Doubles", "priceCents": 0, "capacity": 16, "division": {"format": "doubles", "gender": "open", "level": {"system": "wtn"}}},
            {
                "label": "Singles",
                "priceCents": 0,
                "capacity": 16,
                "division": {"format": "singles", "gender": "open", "level": {"system": "wtn", "tiers": ["advanced"]}},
            },
        ],
    )
    regs = []
    for i, wtn in enumerate([10, 30, 15, 16, 20, 21]):
        headers, player_id = await _player(api, database, f"P{i + 1} Player")
        await database.query("UPDATE players SET wtn = $2, tier = NULL WHERE id = $1", [player_id, wtn])
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": dbl_id, "playerId": player_id, "photoConsent": True},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        regs.append(placed.json()["registration"]["id"])
    for i in range(0, 6, 2):
        paired = await api.post(f"/v1/host/registrations/{regs[i]}/pair", headers=keyed(coach_headers), json={"partnerRegistrationId": regs[i + 1]})
        assert paired.status_code in (200, 204), paired.text[:200]
    draft = await api.post(f"/v1/host/event-options/{dbl_id}/draw", headers=keyed(coach_headers), json={"format": "round_robin", "seeding": "rating"})
    assert draft.is_success, draft.text[:200]
    entries = (await api.get(f"/v1/events/{event_id}/options/{dbl_id}/draw", headers=coach_headers)).json()["entries"]
    assert [(e["seed"], e["seedRating"]) for e in entries] == [(1, 15.5), (2, 20), (3, 20.5)]
