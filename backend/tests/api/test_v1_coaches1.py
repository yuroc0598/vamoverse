from uuid import uuid4

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone

CERTS = "/v1/coach/certifications"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _coach_headers(name: str = "Alex Rivera") -> dict[str, str]:
    return await on_the_phone(await world.coach(name))


async def _admin_headers() -> dict[str, str]:
    actor = await world.coach("Dana Admin")
    await db.db.query("UPDATE users SET is_admin = true WHERE id = $1", [actor["userId"]])
    return await on_the_phone(actor)


async def test_a_coach_keeps_certifications(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers()
    added = await api.post(CERTS, headers=_new(coach), json={"name": " USPTA ", "yearEarned": 2020})
    assert (added.status_code, added.json()["name"], added.json()["expired"]) == (201, "USPTA", False)
    address = f"{CERTS}/{added.json()['id']}"
    changed = (await api.patch(address, headers=coach, json={"level": "Elite"})).json()
    assert (changed["name"], changed["yearEarned"], changed["level"]) == ("USPTA", 2020, "Elite")
    listed = (await api.get(CERTS, headers=coach)).json()
    assert [cert["name"] for cert in listed["items"]] == ["USPTA"]
    incoherent = await api.patch(address, headers=coach, json={"expiresOn": "2019-05-01"})
    assert (incoherent.status_code, incoherent.json()["error"]["message"]) == (422, "The expiry date is before the year earned")
    assert (await api.delete(address, headers=coach)).status_code == 204
    assert (await api.delete(address, headers=coach)).status_code == 404


async def test_wrong_certification_fields_are_named(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Sam Lee")
    refused = await api.post(CERTS, headers=_new(coach), json={"name": "", "yearEarned": 1949, "proofUrl": "http://club.example"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    assert sorted(field["path"] for field in refused.json()["error"]["details"]["fields"]) == ["name", "proofUrl", "yearEarned"]
    future = await api.post(CERTS, headers=_new(coach), json={"name": "PTR", "yearEarned": 2999})
    assert (future.status_code, future.json()["error"]["message"]) == (422, "That year is in the future")


async def test_certification_year_is_optional(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Robin Certs")
    first = await api.post(CERTS, headers=_new(coach), json={"name": "USPTA", "yearEarned": 2020})
    assert (first.status_code, first.json()["yearEarned"]) == (201, 2020)
    second = await api.post(CERTS, headers=_new(coach), json={"name": "PTR"})
    assert (second.status_code, second.json()["yearEarned"]) == (201, None)
    third = await api.post(CERTS, headers=_new(coach), json={"name": "ITF", "yearEarned": 2024})
    assert third.status_code == 201
    listed = (await api.get(CERTS, headers=coach)).json()
    assert [(c["name"], c["yearEarned"]) for c in listed["items"]] == [("ITF", 2024), ("USPTA", 2020), ("PTR", None)]
    cleared = (await api.patch(f"{CERTS}/{first.json()['id']}", headers=coach, json={"yearEarned": None})).json()
    assert cleared["yearEarned"] is None
    bad = await api.post(CERTS, headers=_new(coach), json={"name": "Fake", "yearEarned": 1949})
    assert bad.status_code == 422


async def test_a_coach_keeps_hours_and_time_off(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Robin Hours")
    week = {"hours": [{"weekday": 1, "startTime": "09:00", "endTime": "12:00"}], "gapMinutes": 15}
    kept = await api.put("/v1/coach/hours", headers=coach, json=week)
    assert (kept.status_code, kept.json()["gapMinutes"], kept.json()["hours"]) == (
        200,
        15,
        [{"weekday": 1, "startTime": "09:00", "endTime": "12:00", "courtId": None}],
    )
    assert (await api.get("/v1/coach/hours", headers=coach)).json() == kept.json()
    blocked = await api.post("/v1/coach/time-off", headers=_new(coach), json={"date": "2030-01-06", "startTime": "09:00", "endTime": "10:00"})
    assert blocked.status_code == 201
    assert [block["id"] for block in (await api.get("/v1/coach/time-off", headers=coach)).json()["items"]] == [blocked.json()["id"]]
    assert (await api.delete(f"/v1/coach/time-off/{blocked.json()['id']}", headers=coach)).status_code == 204


async def test_setup_checklist_and_todo(api: httpx.AsyncClient) -> None:
    coach = await _coach_headers("Casey Setup")
    steps = await api.get("/v1/coach/setup/steps", headers=coach)
    assert (steps.status_code, bool(steps.json()["steps"])) == (200, True)
    assert [(s["key"], s["path"]) for s in steps.json()["steps"]] == [
        (key, f"/settings/business?welcome=1&for=coach&step={key}") for key in ("offer", "hours", "pay", "cancel", "page")
    ]
    hitter = await world.coach("Hana Hitter")
    await db.db.query("UPDATE providers SET offers_coaching = false, offers_hitting = true WHERE id = $1", [hitter["providerId"]])
    hitter_steps = (await api.get("/v1/coach/setup/steps", headers=await on_the_phone(hitter))).json()["steps"]
    assert [(s["key"], s["path"]) for s in hitter_steps] == [
        (key, f"/settings/business?welcome=1&for=hitter&step={key}") for key in ("offer", "hours", "pay", "cancel", "page")
    ]
    assert (await api.post("/v1/coach/setup/dismiss", headers=_new(coach))).status_code == 204
    assert (await api.get("/v1/coach/setup", headers=coach)).json() is None
    assert (await api.get("/v1/coach/todo", headers=coach)).status_code == 200


async def test_safety_check_flow(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Jordan Safe")
    coach = await on_the_phone(teacher)
    assert (await api.post("/v1/coach/safety-check", headers=_new(coach), json={"method": "background_check", "reference": "ABC-123"})).status_code == 204
    admin = await _admin_headers()
    queued = (await api.get("/v1/admin/safety-checks", headers=admin)).json()
    target = next(check for check in queued["items"] if check["providerId"] == teacher["providerId"])
    decision = await api.post(f"/v1/admin/safety-checks/{target['providerId']}/review", headers=_new(admin), json={"approve": True})
    assert decision.status_code == 204


async def test_who_may_not(api: httpx.AsyncClient) -> None:
    nobody = await api.get(CERTS)
    assert (nobody.status_code, nobody.json()["error"]["code"], nobody.headers["www-authenticate"]) == (401, "unauthorized", "Bearer")
    assert (await api.get(CERTS, headers=await on_the_phone(await world.player()))).status_code == 403
    assert (await api.get("/v1/admin/safety-checks", headers=await _coach_headers("Pat Coach"))).status_code == 403
    cert = (await api.post(CERTS, headers=_new(await _coach_headers("Owner One")), json={"name": "USPTA", "yearEarned": 2020})).json()
    other = await _coach_headers("Owner Two")
    refused = await api.patch(f"{CERTS}/{cert['id']}", headers=other, json={"level": "Mine now"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (404, "not_found")


@pytest.mark.parametrize(
    ("sent", "wrong"),
    [
        ({"name": "", "yearEarned": 2020}, ["name"]),
        ({"name": "USPTA", "yearEarned": 1949}, ["yearEarned"]),
        ({"name": "USPTA", "yearEarned": 2020, "expiresOn": "not a date"}, ["expiresOn"]),
        ({"name": "USPTA", "yearEarned": 2020, "level": 5}, ["level"]),
    ],
)
async def test_wrong_fields_are_named(api: httpx.AsyncClient, sent: dict[str, object], wrong: list[str]) -> None:
    refused = await api.post(CERTS, headers=_new(await _coach_headers("Refused Coach")), json=sent)
    assert (refused.status_code, refused.json()["error"]["code"]) == (422, "invalid_input")
    assert sorted(field["path"] for field in refused.json()["error"]["details"]["fields"]) == sorted(wrong)
