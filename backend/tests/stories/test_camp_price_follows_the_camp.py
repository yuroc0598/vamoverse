from typing import Any

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

REFUSED = "This camp uses its existing price options. Change them there."


async def _coach() -> dict[str, str]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return await on_the_phone(teacher)


async def _saved(api: httpx.AsyncClient, coach: dict[str, str], **price: Any) -> dict[str, Any]:
    wish = {
        "kind": "camp",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": 12,
        "locationName": "Central Park Courts",
        "schedule": {"startDate": world.in_days(20), "endDate": world.in_days(22), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": ["venmo"],
        **price,
    }
    made = await api.post("/v1/host/events", headers=keyed(coach), json=wish)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def _edit(api: httpx.AsyncClient, coach: dict[str, str], camp: dict[str, Any], **changes: Any) -> httpx.Response:
    return await api.patch(f"/v1/host/events/{camp['event']['id']}", headers=keyed(coach), json=changes)


async def _price(camp: dict[str, Any]) -> tuple[str, int | None, list[int]]:
    [event] = await db.db.query("SELECT pricing_mode, price_per_day_cents FROM events WHERE id = $1", [camp["event"]["id"]])
    groups = await db.db.query("SELECT price_cents FROM event_options WHERE event_id = $1 ORDER BY position", [camp["event"]["id"]])
    return event["pricing_mode"], event["price_per_day_cents"], [group["price_cents"] for group in groups]


async def _published(api: httpx.AsyncClient, coach: dict[str, str], camp: dict[str, Any]) -> tuple[str, int, int]:
    done = await api.post(f"/v1/host/events/{camp['event']['id']}/publish", headers=keyed(coach))
    assert done.is_success, done.text[:300]
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    family = await on_the_phone(parent)
    [group] = (await api.get(f"/v1/events/{camp['event']['id']}", headers=family)).json()["options"]
    quote = await api.post(f"/v1/events/{camp['event']['id']}/options/{group['id']}/quote", headers=family, json={"playerIds": [noah["id"]]})
    assert quote.is_success, quote.text[:300]
    return group["priceText"], quote.json()["option"]["priceCents"], quote.json()["option"]["perDayCents"]


def _group(camp: dict[str, Any], cents: int, index: int = 0) -> dict[str, Any]:
    group = camp["options"][index]
    return {"id": group["id"], "label": group["label"], "priceCents": cents}


async def test_a_new_camp_per_day_costs_a_family_every_day(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    camp = await _saved(api, coach, pricing={"mode": "per_day", "pricePerDayCents": 7500})
    assert await _price(camp) == ("per_day", 7500, [22500])
    assert await _published(api, coach, camp) == ("$225", 22500, 7500)
    seen = await api.get(f"/v1/events/{camp['event']['id']}", headers=coach)
    assert seen.json()["options"][0]["label"] == "Whole camp", "the price of every day never stands beside the words Per day"


async def test_a_new_camp_per_day_with_an_early_price_sends_the_whole_of_both(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    group = {"label": "Whole camp", "priceCents": 22500, "earlyPriceCents": 18000, "earlyUntil": world.in_days(10)}
    camp = await _saved(api, coach, options=[group])
    assert await _price(camp) == ("options", None, [22500])
    assert (await _published(api, coach, camp))[1:] == (18000, 6000)


async def test_a_new_title_never_changes_a_price(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    full = await _saved(api, coach, pricing={"mode": "full", "priceCents": 22500})
    per_day = await _saved(api, coach, pricing={"mode": "per_day", "pricePerDayCents": 7500})
    groups = await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 22500}])
    for camp, sent in ((full, {}), (per_day, {}), (groups, {"options": [_group(groups, 22500)]})):
        before = await _price(camp)
        saved = await _edit(api, coach, camp, title="Winter Camp", methods=["venmo"], **sent)
        assert saved.is_success, saved.text[:300]
        assert await _price(camp) == before


async def test_a_draft_without_a_price_takes_its_first_price_from_both_apps(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    nameless = [{"label": "Whole camp", "priceCents": 0}]
    website = await _saved(api, coach, options=nameless)
    assert (await _edit(api, coach, website, pricing={"mode": "per_day", "pricePerDayCents": 7500})).is_success
    assert await _price(website) == ("per_day", 7500, [22500])
    full = await _saved(api, coach, options=nameless)
    assert (await _edit(api, coach, full, pricing={"mode": "full", "priceCents": 20000})).is_success
    assert await _price(full) == ("full", None, [20000])
    iphone = await _saved(api, coach, options=nameless)
    assert (await _edit(api, coach, iphone, options=[_group(iphone, 22500)])).is_success
    assert await _price(iphone) == ("options", None, [22500])
    assert await _published(api, coach, website) == ("$225", 22500, 7500)


async def test_a_camp_with_its_own_groups_stays_protected(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    weeks = [{"label": "Week 1", "priceCents": 0}, {"label": "Week 2", "priceCents": 0}]
    camps = [
        await _saved(api, coach, options=weeks),
        await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 22500}]),
        await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 0, "capacity": 8}]),
        await _saved(api, coach, options=[{"label": "First day", "priceCents": 0, "dates": [world.in_days(20)]}]),
    ]
    published = await _saved(api, coach, methods=[], options=[{"label": "Whole camp", "priceCents": 0}])
    assert (await api.post(f"/v1/host/events/{published['event']['id']}/publish", headers=keyed(coach))).is_success
    for camp in [*camps, published]:
        before = await _price(camp)
        refused = await _edit(api, coach, camp, methods=["venmo"], pricing={"mode": "full", "priceCents": 10000})
        assert (refused.status_code, refused.json()["error"]["message"]) == (409, REFUSED)
        assert await _price(camp) == before


async def test_a_camp_priced_as_a_whole_takes_only_its_whole_price(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    camp = await _saved(api, coach, pricing={"mode": "full", "priceCents": 22500})
    refused = await _edit(api, coach, camp, options=[_group(camp, 22500)])
    assert refused.json()["error"]["details"]["reason"] == "pricing_managed"
    assert (await _edit(api, coach, camp, pricing={"mode": "per_day", "pricePerDayCents": 8000})).is_success
    assert await _price(camp) == ("per_day", 8000, [24000])
    assert (await _edit(api, coach, camp, methods=[], pricing={"mode": "per_day", "pricePerDayCents": 0})).is_success
    assert await _price(camp) == ("per_day", 0, [0])


async def test_a_draft_gets_other_days_and_its_price_follows_only_per_day(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    longer = {"startDate": world.in_days(30), "endDate": world.in_days(34), "startTime": "10:00", "endTime": "13:00"}
    per_day = await _saved(api, coach, pricing={"mode": "per_day", "pricePerDayCents": 7500})
    full = await _saved(api, coach, pricing={"mode": "full", "priceCents": 22500})
    groups = await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 0}])
    changes: list[tuple[dict[str, Any], dict[str, Any], tuple[str, int | None, list[int]]]] = [
        (per_day, {}, ("per_day", 7500, [37500])),
        (full, {}, ("full", None, [22500])),
        (groups, {"options": [_group(groups, 37500)]}, ("options", None, [37500])),
    ]
    for camp, sent, price in changes:
        wish = {"schedule": longer, "methods": ["venmo"], **sent}
        look = await api.post(f"/v1/host/events/{camp['event']['id']}/update-preview", headers=coach, json=wish)
        assert look.is_success, look.text[:300]
        saved = await _edit(api, coach, camp, **wish)
        assert saved.is_success, saved.text[:300]
        days = (await api.get(f"/v1/host/events/{camp['event']['id']}", headers=coach)).json()["days"]
        assert [day["date"] for day in days] == [world.in_days(n) for n in range(30, 35)]
        assert await _price(camp) == price


async def test_days_and_price_saved_together_count_the_new_days(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    longer = {"startDate": world.in_days(30), "endDate": world.in_days(34), "startTime": "10:00", "endTime": "13:00"}
    whole = {"schedule": longer, "methods": ["venmo"], "capacity": 12, "locationName": "Central Park Courts"}
    per_day = {"mode": "per_day", "pricePerDayCents": 7500}
    named = await api.post("/v1/host/events", headers=keyed(coach), json={"kind": "camp", "title": "Winter Junior Camp"})
    assert named.status_code == 201, named.text[:300]
    website = named.json()
    iphone = await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 0}])
    was_full = await _saved(api, coach, pricing={"mode": "full", "priceCents": 30000})
    for camp in (website, iphone, was_full):
        saved = await _edit(api, coach, camp, **whole, pricing=per_day)
        assert saved.is_success, saved.text[:300]
        assert await _price(camp) == ("per_day", 7500, [37500])
    was_per_day = await _saved(api, coach, pricing=per_day)
    assert (await _edit(api, coach, was_per_day, **whole, pricing={"mode": "full", "priceCents": 30000})).is_success
    assert await _price(was_per_day) == ("full", None, [30000])
    assert await _published(api, coach, website) == ("$375", 37500, 7500)


async def test_weeks_per_day_each_cost_their_own_days(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    first, second = [world.in_days(20), world.in_days(21)], [world.in_days(22)]
    camp = await _saved(
        api,
        coach,
        options=[{"label": "Week 1", "priceCents": 15000, "dates": first}, {"label": "Week 2", "priceCents": 7500, "dates": second, "capacity": 6}],
    )
    assert await _price(camp) == ("options", None, [15000, 7500])
    done = await api.post(f"/v1/host/events/{camp['event']['id']}/publish", headers=keyed(coach))
    assert done.is_success, done.text[:300]
    parent = await world.player("Dave Kim")
    shown = (await api.get(f"/v1/events/{camp['event']['id']}", headers=await on_the_phone(parent))).json()["options"]
    assert [(group["priceText"], group["dayCount"], group["perDayCents"]) for group in shown] == [("$150", 2, 7500), ("$75", 1, 7500)]


async def test_a_draft_stuck_in_the_older_app_can_be_published(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    stuck = await _saved(api, coach, options=[{"label": "Whole camp", "priceCents": 0}])
    look = {"title": "Winter Camp", "methods": ["venmo"], "options": [_group(stuck, 22500)]}
    preview = await api.post(f"/v1/host/events/{stuck['event']['id']}/update-preview", headers=coach, json=look)
    assert preview.is_success, preview.text[:300]
    assert (await _edit(api, coach, stuck, **look)).is_success
    assert await _published(api, coach, stuck) == ("$225", 22500, 7500)
