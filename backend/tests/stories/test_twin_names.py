from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.payments.service.to_pay import family_to_pay
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str, username: str) -> tuple[dict[str, str], dict]:
    coach_actor = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    await db.db.query("UPDATE users SET username = $1 WHERE id = $2", [username, coach_actor["userId"]])
    return await on_the_phone(coach_actor), coach_actor


async def _parent(api: httpx.AsyncClient, name: str, username: str) -> tuple[dict[str, str], dict]:
    parent = await world.player(name)
    await db.db.query("UPDATE users SET username = $1 WHERE id = $2", [username, parent["userId"]])
    return await on_the_phone(parent), parent


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(5), "endDate": _in(8), "startTime": "09:00", "endTime": "12:00"},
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


async def test_same_name_flags_rows_confirms_and_todo(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, "Alex Rivera", "alexrivera")
    await _coach(api, "Alex Rivera", "alex2")
    parent_headers, dave = await _parent(api, "Dave Kim", "davekim")
    _, maya = await _parent(api, "Dave Kim", "mayachen")
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    event_id, option_id = await _camp(api, coach_headers)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "zelle",
        },
    )
    assert made.status_code == 201, made.text[:300]
    order_id = made.json()["order"]["id"]
    coach_ledger = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    assert len(coach_ledger["pending"]) == 1
    [crow] = coach_ledger["pending"]
    assert (crow["person"], crow["personFull"], crow["username"], crow["showUsername"]) == ("Dave", "Dave Kim", "davekim", True)
    [remind] = [a for a in crow["actions"] if a["key"] == "remind"]
    assert "Dave Kim (@davekim)" in remind["confirm"]
    family_ledger = (await api.get("/v1/money/ledger", headers=parent_headers)).json()
    assert len(family_ledger["pending"]) == 1
    [frow] = family_ledger["pending"]
    assert (frow["username"], frow["showUsername"]) == ("alexrivera", True)
    to_pay = await family_to_pay(db.db, dave["userId"])
    assert to_pay is not None
    [item] = [i for i in to_pay["items"] if i["registrationId"] == made.json()["registrations"][0]["id"]]
    assert (item["coachName"], item["coachUsername"], item["showUsername"]) == ("Alex", "alexrivera", True)
    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent_headers), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    coach_ledger = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    [got_it] = [a for a in coach_ledger["pending"][0]["actions"] if a["key"] == "gotIt"]
    assert "Dave Kim (@davekim)" in got_it["confirm"]
    family_ledger = (await api.get("/v1/money/ledger", headers=parent_headers)).json()
    [srow] = family_ledger["pending"]
    assert "Alex Rivera (@alexrivera)" in srow["label"]
    paid = await api.post(f"/v1/host/registrations/{made.json()['registrations'][0]['id']}/mark-paid", headers=keyed(coach_headers), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    coach_done = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    [cmonth] = coach_done["completed"]
    assert (cmonth["rows"][0]["username"], cmonth["rows"][0]["showUsername"]) == ("davekim", True)
    await db.db.query("UPDATE users SET display_name = 'Maya Chen' WHERE id = $1", [maya["userId"]])
    coach_done = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    [cmonth] = coach_done["completed"]
    assert (cmonth["rows"][0]["username"], cmonth["rows"][0]["showUsername"]) == ("davekim", False)


async def test_unique_name_shows_no_username(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _coach(api, "Alex Rivera", "alexrivera")
    parent_headers, ken = await _parent(api, "Ken Kid", "kenkid")
    [ken_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [ken["userId"]])
    event_id, option_id = await _camp(api, coach_headers)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": option_id, "playerId": ken_player["id"], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    coach_ledger = (await api.get("/v1/money/ledger", headers=coach_headers)).json()
    assert len(coach_ledger["pending"]) == 1
    [crow] = coach_ledger["pending"]
    assert (crow["person"], crow["username"], crow["showUsername"]) == ("Ken", "kenkid", False)
    [got_it] = [a for a in crow["actions"] if a["key"] == "gotIt"]
    assert "(@" not in got_it["confirm"]
