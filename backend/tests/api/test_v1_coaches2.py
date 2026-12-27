import httpx
import pytest

from tests import world
from tests.api.people import on_the_phone

SETTINGS = "/v1/coach/settings"
PAGE = "/v1/coach/page"


async def _coach_headers(name: str = "Alex Rivera") -> dict[str, str]:
    return await on_the_phone(await world.coach(name))


async def test_a_coach_keeps_settings(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Robin Settings")
    settings = (await api.get(SETTINGS, headers=coach)).json()
    assert (settings["offersCoaching"], settings["payHow"]["takesCash"], settings["defaultStart"]["date"] != "") == (True, True, True)
    changed = (await api.patch(SETTINGS, headers=coach, json={"headline": " Top coach ", "slug": "Robin-Top"})).json()
    assert (changed["headline"], changed["slug"]) == ("Top coach", "robin-top")
    kept = (await api.patch(SETTINGS, headers=coach, json={"bio": "Ten years"})).json()
    assert (kept["headline"], kept["bio"], kept["slug"]) == ("Top coach", "Ten years", "robin-top")
    neither = await api.patch(SETTINGS, headers=coach, json={"offersCoaching": False, "offersHitting": False})
    assert (neither.status_code, neither.json()["error"]["message"]) == (400, "Offer coaching, paid hitting, or both.")


async def test_a_coach_sets_group_size(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Robin Groups")
    assert (await api.get(SETTINGS, headers=coach)).json()["groupCapacity"] is None
    sized = (await api.patch(SETTINGS, headers=coach, json={"rateGroupCents": 2500, "groupCapacity": 8})).json()
    assert (sized["rateGroupCents"], sized["groupCapacity"]) == (2500, 8)
    assert (await api.get(SETTINGS, headers=coach)).json()["groupCapacity"] == 8
    assert (await api.patch(SETTINGS, headers=coach, json={"groupCapacity": 1})).status_code == 422
    assert (await api.patch(SETTINGS, headers=coach, json={"groupCapacity": 41})).status_code == 422


async def test_a_player_sets_up_coaching(api: httpx.AsyncClient) -> None:
    player = await on_the_phone(await world.player("Sam New"))
    refused = await api.put("/v1/me/coaching", headers=player, json={"offersCoaching": False, "offersHitting": False})
    assert (refused.status_code, refused.json()["error"]["message"]) == (422, "Choose coaching, hitting, or both")
    created = await api.put("/v1/me/coaching", headers=player, json={"offersCoaching": True, "offersHitting": True})
    assert (created.status_code, created.json()["offersCoaching"], created.json()["offersHitting"]) == (200, True, True)


async def test_a_coach_keeps_their_page(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Casey Page")
    page = (await api.get(PAGE, headers=coach)).json()
    assert (page["showCredentials"], page["upcoming"]) == (True, [])
    changed = (await api.patch(PAGE, headers=coach, json={"showUpcoming": False})).json()
    assert (changed["showCredentials"], changed["showUpcoming"]) == (True, False)
    missing = await api.patch(PAGE, headers=coach, json={"hideSessionId": "ses_missing"})
    assert (missing.status_code, missing.json()["error"]["code"]) == (404, "not_found")


async def test_who_may_not(api: httpx.AsyncClient) -> None:
    assert (await api.get(SETTINGS)).status_code == 401
    assert (await api.get(SETTINGS, headers=await on_the_phone(await world.player()))).status_code == 403
    assert (await api.get(PAGE, headers=await on_the_phone(await world.player()))).status_code == 403


@pytest.mark.parametrize(
    ("sent", "wrong"),
    [
        ({"slug": "ab", "timezone": "Mars/Olympus"}, ["slug", "timezone"]),
        ({"ratePrivateCents": 20000000, "privateMinutes": 10}, ["ratePrivateCents", "privateMinutes"]),
        ({"slug": None, "listed": 1}, ["slug", "listed"]),
        ({"cancelWindowHours": 200, "lateCancelFeePct": 101}, ["cancelWindowHours", "lateCancelFeePct"]),
    ],
)
async def test_wrong_settings_fields_are_named(api: httpx.AsyncClient, sent: dict[str, object], wrong: list[str]) -> None:
    refused = await api.patch(SETTINGS, headers=await _coach_headers("Refused Coach"), json=sent)
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    named = sorted({field["path"].split(".")[0] for field in refused.json()["error"]["details"]["fields"]})
    assert named == sorted(wrong)
