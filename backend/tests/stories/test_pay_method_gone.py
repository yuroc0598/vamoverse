from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera', zelle_contact = 'alex@example.com', takes_cash = true WHERE id = $1",
        [actor["providerId"]],
    )
    return await on_the_phone(actor), actor["providerId"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _paid_camp(api: httpx.AsyncClient, coach: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00"},
            "methods": ["venmo", "zelle", "cash"],
            "pricing": {"mode": "full", "priceCents": 30000},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:300]
    return event_id, published.json()["options"][0]["id"]


async def _signup(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, method: str) -> tuple[dict[str, str], str]:
    actor = await world.player(name)
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    phone = await on_the_phone(actor)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return phone, made.json()["registration"]["id"]


async def _gone_lines(database: db.Db) -> list[dict[str, object]]:
    return await database.query("SELECT audience, body FROM messages WHERE kind = 'update' AND update_kind = 'pay_method_gone' ORDER BY audience, body")


async def test_239_pay_method_gone_posts_once_per_family(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _coach(api)
    event_id, option_id = await _paid_camp(api, coach)
    dave, dave_reg = await _signup(api, event_id, option_id, "Dave Lee", "venmo")
    await _signup(api, event_id, option_id, "Erin Bell", "zelle")
    _, dan_reg = await _signup(api, event_id, option_id, "Dan Cook", "venmo")
    await db.db.query("UPDATE event_registrations SET payment_status = 'paid' WHERE id = $1", [dan_reg])

    dropped = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"methods": ["zelle", "cash"]})
    assert dropped.is_success, dropped.text[:300]
    assert [(r["audience"], r["body"]) for r in await _gone_lines(db.db)] == [
        ("coach", "You no longer take Venmo for Winter Junior Camp. Dave can pay by Zelle or in cash."),
        ("others", "Alex no longer takes Venmo for Winter Junior Camp, so pay by Zelle or in cash."),
    ]
    bill = await api.get(f"/v1/registrations/{dave_reg}", headers=dave)
    assert bill.is_success, bill.text[:200]
    assert (bill.json()["howToPay"]["venmo"], bill.json()["howToPay"]["method"]) == (None, None)
    assert bill.json()["howToPay"]["zelle"] is not None

    same = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"methods": ["zelle", "cash"]})
    assert same.is_success, same.text[:300]
    assert len(await _gone_lines(db.db)) == 2

    nobody = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach), json={"methods": ["zelle"]})
    assert nobody.is_success, nobody.text[:300]
    assert len(await _gone_lines(db.db)) == 2
