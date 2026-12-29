import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone


async def test_new_coach_takes_cash_but_is_not_ready(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', pay_setup_at = NULL WHERE id = $1", [teacher["providerId"]])
    seen = await api.get("/v1/coach/pay-methods", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert (body["takesCash"], body["ready"]) == (True, False)


async def test_saving_cash_off_keeps_the_stamp(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', pay_setup_at = NULL WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    saved = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert saved.status_code == 200, saved.text[:200]
    [stamped] = await _db.db.query("SELECT pay_setup_at AS at FROM providers WHERE id = $1", [teacher["providerId"]])
    off = await api.patch("/v1/coach/pay-methods", headers=coach, json={"takesCash": False})
    assert off.status_code == 200, off.text[:200]
    seen = await api.get("/v1/coach/pay-methods", headers=coach)
    assert (seen.json()["takesCash"], seen.json()["ready"]) == (False, True)
    [kept] = await _db.db.query("SELECT pay_setup_at AS at FROM providers WHERE id = $1", [teacher["providerId"]])
    assert kept["at"] == stamped["at"]


async def test_saving_a_handle_stamps_the_setup(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', pay_setup_at = NULL WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    saved = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert saved.status_code == 200, saved.text[:200]
    seen = await api.get("/v1/coach/pay-methods", headers=coach)
    assert (seen.json()["venmoHandle"], seen.json()["ready"]) == ("alex-tennis", True)
