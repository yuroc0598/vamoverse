import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

DEFAULTS = {
    "messages": True,
    "groupUpdates": True,
    "bookings": True,
    "payments": True,
    "invites": True,
    "reminder24h": True,
    "reminder2h": True,
    "quietHours": False,
    "quietFrom": "22:00",
    "quietTo": "07:00",
}


async def test_defaults_without_a_row(database: db.Db, api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.get("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), timeout=120.0)
    assert answer.status_code == 200, answer.text[:200]
    assert answer.json() == DEFAULTS
    [row] = await database.query("SELECT count(*)::int AS n FROM notification_preferences")
    assert row["n"] == 0


async def test_partial_save_keeps_the_rest(api: httpx.AsyncClient) -> None:
    person = await world.player()
    first = await api.patch(
        "/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), json={"messages": False, "reminder2h": False}, timeout=120.0
    )
    assert first.status_code == 200, first.text[:200]
    assert first.json() == {**DEFAULTS, "messages": False, "reminder2h": False}
    second = await api.patch(
        "/v1/me/notification-preferences",
        headers=keyed(await on_the_phone(person)),
        json={"quietHours": True, "quietFrom": "21:30", "quietTo": "06:15"},
        timeout=120.0,
    )
    assert second.status_code == 200, second.text[:200]
    assert second.json() == {**DEFAULTS, "messages": False, "reminder2h": False, "quietHours": True, "quietFrom": "21:30", "quietTo": "06:15"}
    third = await api.get("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), timeout=120.0)
    assert third.json()["quietFrom"] == "21:30"


async def test_private_rejects_unknown_and_bad_time(database: db.Db, api: httpx.AsyncClient) -> None:
    maya = await world.player()
    dave = await world.player()
    assert (
        await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(maya)), json={"payments": False}, timeout=120.0)
    ).status_code == 200
    other = await api.get("/v1/me/notification-preferences", headers=keyed(await on_the_phone(dave)), timeout=120.0)
    assert other.json() == DEFAULTS
    stranger = await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(maya)), json={"userId": dave["userId"]}, timeout=120.0)
    assert stranger.status_code != 200
    for bad in ["24:00", "7:00", "07:60", "seven", "07:00:00", ""]:
        denied = await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(maya)), json={"quietFrom": bad}, timeout=120.0)
        assert denied.status_code != 200, bad
    kept = await api.get("/v1/me/notification-preferences", headers=keyed(await on_the_phone(maya)), timeout=120.0)
    assert kept.json()["payments"] is False
    assert kept.json()["quietFrom"] == "22:00"
    [row] = await database.query("SELECT count(*)::int AS n FROM notification_preferences WHERE user_id = $1", [dave["userId"]])
    assert row["n"] == 0


async def test_empty_change_writes_no_row(database: db.Db, api: httpx.AsyncClient) -> None:
    person = await world.player()
    answer = await api.patch("/v1/me/notification-preferences", headers=keyed(await on_the_phone(person)), json={}, timeout=120.0)
    assert answer.status_code == 200, answer.text[:200]
    assert answer.json() == DEFAULTS
    [row] = await database.query("SELECT count(*)::int AS n FROM notification_preferences")
    assert row["n"] == 0


async def test_signed_in_required(api: httpx.AsyncClient) -> None:
    assert (await api.get("/v1/me/notification-preferences")).status_code == 401
    assert (await api.patch("/v1/me/notification-preferences", json={"messages": False})).status_code == 401
