import httpx

from tests import world
from tests.api.people import on_the_phone, refusal
from tests.calendar_sync import flows


async def test_put_connects_only_after_one_real_answer(api: httpx.AsyncClient, double: str) -> None:
    person = await world.player()
    headers = await on_the_phone(person)
    row = await flows.connect(api, headers, double, "google", "tennis-g1")
    assert row["state"] == "connected", row
    assert row["calendarName"] == "Tennis", row
    missing = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "nope-g9"})
    assert refusal(missing) == (409, "conflict", "calendar_gone"), missing.text[:300]
    flows.admin(double, "/admin/remove-calendar", {"provider": "google", "id": "primary"})
    gone = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "primary"})
    assert refusal(gone) == (409, "conflict", "calendar_gone"), gone.text[:300]
    assert (await flows.row_of(api, headers, "google"))["state"] == "connected"


async def test_put_to_unreachable_provider_answers_503(api: httpx.AsyncClient, double: str) -> None:
    person = await world.player()
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", "tennis-g1")
    flows.admin(double, "/admin/fail", {"provider": "google", "method": "*", "prefix": "/", "times": 50, "status": 503, "retry_after": 1})
    down = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "primary"})
    assert down.status_code == 503, down.text[:300]
    assert down.json()["error"]["details"]["reason"] == "provider_unreachable", down.text[:300]
