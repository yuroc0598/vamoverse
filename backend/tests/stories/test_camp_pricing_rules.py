import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import card_coach


def _body(**over) -> dict:
    start = world.in_days(14)
    end = world.in_days(16)
    body = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Pricing Camp",
        "capacity": 10,
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": ["cash"],
        "options": [{"label": "Whole camp", "priceCents": 24000}],
    }
    body.update(over)
    return body


async def test_camp_price_rules_hold_on_create(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)

    full = await api.post(
        "/v1/host/events", headers=keyed(coach_headers), json={k: v for k, v in _body(pricing={"mode": "full", "priceCents": 30000}).items() if k != "options"}
    )
    assert full.status_code in (200, 201), full.text[:300]
    assert full.json()["event"]["pricing"] == {"mode": "full", "pricePerDayCents": None}
    [option] = (await api.get(f"/v1/host/events/{full.json()['event']['id']}", headers=coach_headers)).json()["options"]
    assert (option["label"], option["priceCents"]) == ("Whole camp", 30000)

    async def refused(body: dict, reason: str, status: int = 400) -> None:
        answer = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
        assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (status, reason), answer.text[:200]

    per_day = {k: v for k, v in _body(pricing={"mode": "per_day", "pricePerDayCents": 10000}).items() if k != "options"}
    made_day = await api.post("/v1/host/events", headers=keyed(coach_headers), json=per_day)
    assert made_day.status_code in (200, 201), made_day.text[:300]
    assert made_day.json()["event"]["pricing"] == {"mode": "per_day", "pricePerDayCents": 10000}
    [day_option] = (await api.get(f"/v1/host/events/{made_day.json()['event']['id']}", headers=coach_headers)).json()["options"]
    assert (day_option["label"], day_option["priceCents"]) == ("Whole camp", 30000)
    await refused(_body(pricing={"mode": "full", "priceCents": 30000}), "pricing_invalid")
    bare = _body()
    del bare["options"]
    free = await api.post("/v1/host/events", headers=keyed(coach_headers), json=bare)
    assert free.status_code in (200, 201), free.text[:300]
    assert free.json()["event"]["pricing"] == {"mode": "options", "pricePerDayCents": None}
    assert (await api.get(f"/v1/host/events/{free.json()['event']['id']}", headers=coach_headers)).json()["options"] == []
    match = _body(kind="match", audience="all", pricing={"mode": "full", "priceCents": 3000})
    del match["options"]
    await refused(match, "pricing_invalid")
    cheap = {k: v for k, v in _body(pricing={"mode": "full", "priceCents": 50}).items() if k != "options"}
    await refused(cheap, "price_invalid")
    paid_no_way = _body(pricing={"mode": "full", "priceCents": 5000}, methods=[])
    del paid_no_way["options"]
    await refused(paid_no_way, "no_payment_method")
    events = await database.query("SELECT count(*)::int AS n FROM events")
    assert events[0]["n"] == 3


async def test_bring_is_camp_only_and_editable(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    made = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json=_body(description="Three days of drills.", bring="Racket, water bottle, sunscreen."),
    )
    assert made.status_code in (200, 201), made.text[:300]
    assert (made.json()["event"]["description"], made.json()["event"]["bring"]) == ("Three days of drills.", "Racket, water bottle, sunscreen.")
    event_id = made.json()["event"]["id"]
    read = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["event"]
    assert (read["description"], read["bring"]) == ("Three days of drills.", "Racket, water bottle, sunscreen.")
    changed = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"bring": "Racket and a hat."})
    assert (changed.json()["event"]["description"], changed.json()["event"]["bring"]) == ("Three days of drills.", "Racket and a hat.")
    cleared = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"bring": ""})
    assert (cleared.json()["event"]["description"], cleared.json()["event"]["bring"]) == ("Three days of drills.", None)
    match = _body(
        kind="match",
        audience="all",
        bring="A racket",
        options=[{"label": "Open singles", "priceCents": 3000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
    )
    answer = await api.post("/v1/host/events", headers=keyed(coach_headers), json=match)
    assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (400, "bring_invalid")


async def test_the_database_keeps_the_pricing_rules(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await card_coach(api)
    made = await api.post("/v1/host/events", headers=keyed(coach_headers), json=_body())
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]

    async def violates(sql: str) -> str:
        try:
            await database.query(sql, [event_id])
        except Exception as error:
            return str(error)
        raise AssertionError(f"no check fired for {sql}")

    assert "events_per_day_price_check" in await violates("UPDATE events SET pricing_mode = 'per_day' WHERE id = $1")
    assert "events_per_day_price_check" in await violates("UPDATE events SET price_per_day_cents = 100 WHERE id = $1")
