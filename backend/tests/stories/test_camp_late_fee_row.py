from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.payments.service.ledger import money_ledger
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor), coach_actor["providerId"]


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), parent, noah["id"], leo["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(1), "endDate": _in(4), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash", "zelle"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _signup(api: httpx.AsyncClient, parent_headers: dict[str, str], event_id: str, option_id: str, kid_ids: list[str]) -> list[str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"entries": [{"playerId": kid_id, "optionId": option_id} for kid_id in kid_ids], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    return [r["id"] for r in made.json()["registrations"]]


async def _cancel_whole(api: httpx.AsyncClient, parent_headers: dict[str, str], event_id: str) -> None:
    done = await api.post("/v1/registrations/cancel", headers=keyed(parent_headers), json={"eventId": event_id, "reasonKey": "sick"})
    assert done.is_success, done.text[:300]


async def _actors() -> tuple[dict, dict]:
    [coach] = await db.db.query(
        'SELECT u.id AS "userId", p.id AS "providerId" FROM providers p JOIN users u ON u.id = p.user_id WHERE u.display_name = \'Alex Rivera\''
    )
    [parent] = await db.db.query("SELECT id AS \"userId\" FROM users WHERE display_name = 'Pat Parent'")
    return {"userId": coach["userId"], "providerId": coach["providerId"]}, {"userId": parent["userId"], "providerId": None}


async def test_whole_late_cancel_is_one_fee_row_on_both_sides(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api)
    parent_headers, _, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    [_noah_reg, _leo_reg] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    await _cancel_whole(api, parent_headers, event_id)
    coach_actor, parent_actor = await _actors()
    family = await money_ledger(db.db, parent_actor)
    assert len(family["pending"]) == 1
    [row] = family["pending"]
    assert (row["title"], row["label"], row["amountCents"]) == ("Winter Junior Camp · Noah and Leo", "Late fee", -15000)
    assert sorted(a["key"] for a in row["actions"]) == ["iPaid", "pay"]
    coach = await money_ledger(db.db, coach_actor)
    assert len(coach["pending"]) == 1
    [crow] = coach["pending"]
    assert (crow["title"], crow["label"], crow["amountCents"]) == ("Winter Junior Camp · Noah and Leo", "Late fee", 15000)
    assert sorted(a["key"] for a in crow["actions"]) == ["gotIt", "remind"]


async def test_single_late_cancel_is_one_fee_row(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api)
    parent_headers, _, noah_id, _ = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    await _signup(api, parent_headers, event_id, option_id, [noah_id])
    await _cancel_whole(api, parent_headers, event_id)
    _, parent_actor = await _actors()
    family = await money_ledger(db.db, parent_actor)
    assert len(family["pending"]) == 1
    [row] = family["pending"]
    assert (row["title"], row["label"], row["amountCents"]) == ("Winter Junior Camp · Noah", "Late fee", -7500)


async def test_one_late_one_open_is_one_row(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api)
    parent_headers, _, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    [noah_reg, _] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    done = await api.post(f"/v1/registrations/{noah_reg}/cancel", headers=keyed(parent_headers), json={})
    assert done.is_success, done.text[:300]
    _, parent_actor = await _actors()
    family = await money_ledger(db.db, parent_actor)
    assert len(family["pending"]) == 1
    [row] = family["pending"]
    assert (row["title"], row["label"], row["amountCents"]) == ("Winter Junior Camp · Noah and Leo", "To pay", -22500)
