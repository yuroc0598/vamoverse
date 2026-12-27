from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified', "
        "charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), noah["id"], leo["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start_in: int = 5) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(start_in), "endDate": _in(start_in + 3), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "zelle"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _signup(
    api: httpx.AsyncClient, parent_headers: dict[str, str], event_id: str, option_id: str, kid_ids: list[str], method: str = "zelle"
) -> tuple[str, list[str]]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"entries": [{"playerId": kid_id, "optionId": option_id} for kid_id in kid_ids], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["order"]["id"], [r["id"] for r in made.json()["registrations"]]


async def _detail(api: httpx.AsyncClient, parent_headers: dict[str, str], reg_id: str) -> dict:
    found = await api.get(f"/v1/registrations/{reg_id}", headers=keyed(parent_headers))
    assert found.is_success, found.text[:300]
    return found.json()


async def test_two_children_read_the_whole_bill(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    _, [noah_reg, leo_reg] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    for reg_id in (noah_reg, leo_reg):
        detail = await _detail(api, parent_headers, reg_id)
        assert detail["balanceDueCents"] == 30000
        assert detail["payByCard"]["totalCents"] == 30927
        assert detail["howToPay"]["amountCents"] == 30000
        assert detail["order"]["totalCents"] == 30000


async def test_one_reported_splits_the_read(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    order_id, [noah_reg, leo_reg] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    sent = await api.post(f"/v1/registrations/{noah_reg}/mark-sent", headers=keyed(parent_headers), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    assert (await _detail(api, parent_headers, noah_reg))["balanceDueCents"] == 0
    assert (await _detail(api, parent_headers, leo_reg))["balanceDueCents"] == 15000
    assert order_id is not None


async def test_one_paid_by_card_leaves_the_other(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    _, [noah_reg, leo_reg] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id], method="card")
    await db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [noah_reg])
    await db.db.query("UPDATE event_registrations SET status = 'confirmed' WHERE id = $1", [leo_reg])
    assert (await _detail(api, parent_headers, noah_reg))["balanceDueCents"] == 0
    assert (await _detail(api, parent_headers, leo_reg))["balanceDueCents"] == 15000


async def test_late_fee_for_both_reads_together(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, leo_id = await _family(api)
    event_id, option_id = await _camp(api, coach_headers, start_in=1)
    _, [noah_reg, leo_reg] = await _signup(api, parent_headers, event_id, option_id, [noah_id, leo_id])
    done = await api.post("/v1/registrations/cancel", headers=keyed(parent_headers), json={"eventId": event_id, "reasonKey": "sick"})
    assert done.is_success, done.text[:300]
    for reg_id in (noah_reg, leo_reg):
        assert (await _detail(api, parent_headers, reg_id))["balanceDueCents"] == 15000


async def test_single_child_reads_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    parent_headers, noah_id, _ = await _family(api)
    event_id, option_id = await _camp(api, coach_headers)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent_headers),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    assert (await _detail(api, parent_headers, made.json()["registration"]["id"]))["balanceDueCents"] == 15000
