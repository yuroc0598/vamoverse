from uuid import uuid4

import httpx
import pytest

from tests import world
from tests.api.people import on_the_phone

COURTS = "/v1/coach/courts"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def test_a_coach_keeps_courts(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    added = await api.post(COURTS, headers=_new(coach), json={"name": " Center ", "address": "1 Main St"})
    assert (added.status_code, added.json()["name"], added.json()["active"]) == (201, "Center", True)
    address = f"{COURTS}/{added.json()['id']}"
    changed = (await api.patch(address, headers=coach, json={"notes": "Gate code at the desk"})).json()
    assert (changed["name"], changed["address"], changed["notes"]) == ("Center", "1 Main St", "Gate code at the desk")
    second = (await api.post(COURTS, headers=_new(coach), json={"name": "Hill"})).json()["id"]
    turned = await api.put("/v1/coach/court-order", headers=coach, json={"courtIds": [second, added.json()["id"]]})
    assert [court["name"] for court in turned.json()["items"]] == ["Hill", "Center"]
    assert (await api.delete(address, headers=coach)).status_code == 204
    assert [court["name"] for court in (await api.get(COURTS, headers=coach)).json()["items"]] == ["Hill"]


async def test_who_may_not(api: httpx.AsyncClient) -> None:
    nobody = await api.get(COURTS)
    assert (nobody.status_code, nobody.json()["error"]["code"], nobody.headers["www-authenticate"]) == (401, "unauthorized", "Bearer")
    assert (await api.get(COURTS, headers=await on_the_phone(await world.player()))).status_code == 403
    court = (await api.post(COURTS, headers=_new(await on_the_phone(await world.coach())), json={"name": "Center"})).json()
    other = await on_the_phone(await world.coach("Sam Lee"))
    refused = await api.patch(f"{COURTS}/{court['id']}", headers=other, json={"name": "Mine now"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (404, "not_found")


@pytest.mark.parametrize(
    ("sent", "wrong"),
    [
        ({"name": "", "latitude": 200, "bookingUrl": "http://club.example"}, ["name", "bookingUrl", "latitude"]),
        ({"name": "Center", "active": None}, ["active"]),
        ({"name": "Center", "colour": "red"}, ["colour"]),
        ({}, ["name"]),
    ],
)
async def test_wrong_fields_are_named(api: httpx.AsyncClient, sent: dict[str, object], wrong: list[str]) -> None:
    refused = await api.post(COURTS, headers=_new(await on_the_phone(await world.coach())), json=sent)
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    assert sorted(field["path"] for field in refused.json()["error"]["details"]["fields"]) == sorted(wrong)
