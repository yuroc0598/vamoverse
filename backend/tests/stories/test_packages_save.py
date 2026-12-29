import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _base(**over: object) -> dict:
    return {"name": "Ten privates", "credits": 10, "priceCents": 80000, "validDays": 180, "durationMinutes": 60, "kinds": ["private"], "active": True, **over}


async def _coach(api: httpx.AsyncClient) -> dict:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _save(api: httpx.AsyncClient, teacher: dict, payload: dict) -> httpx.Response:
    headers = keyed(await on_the_phone(teacher))
    given = dict(payload)
    given.pop("providerId", None)
    package_id = given.pop("id", None)
    if package_id is None:
        return await api.post("/v1/coach/packages", headers=headers, json=given, timeout=120.0)
    return await api.patch(f"/v1/coach/packages/{package_id}", headers=headers, json=given, timeout=120.0)


def _data(r: httpx.Response) -> dict:
    return r.json()


async def _rows(provider_id: str) -> list:
    return await _db.db.query("SELECT id, provider_id AS provider, name FROM packages WHERE provider_id = $1 ORDER BY created_at, id", [provider_id])


async def test_validation_for_name_credits_price_and_expiry(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    for bad, field in [({"name": "   "}, "name"), ({"credits": 0}, "credits"), ({"priceCents": 50}, "priceCents"), ({"validDays": 3}, "validDays")]:
        denied = await _save(api, teacher, _base(**bad))
        assert denied.status_code == 422, denied.text[:200]
        assert field in denied.text
    assert await _rows(teacher["providerId"]) == []
    timeless = await _save(api, teacher, _base(validDays=None))
    assert timeless.status_code == 201, timeless.text[:200]
    assert _data(timeless).get("validDays") is None


async def test_client_id_creates_once_then_edits(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    pid = f"pkg_{'a' * 32}"
    first = await _save(api, teacher, _base(id=pid))
    assert first.status_code == 200, first.text[:200]
    assert _data(first)["id"] == pid
    second = await _save(api, teacher, _base(id=pid, name="Renamed", credits=12))
    assert second.status_code == 200, second.text[:200]
    assert (_data(second)["name"], _data(second)["credits"]) == ("Renamed", 12)
    assert [r["id"] for r in await _rows(teacher["providerId"])] == [pid]


async def test_save_never_takes_another_coach_pack(api: httpx.AsyncClient) -> None:
    alex = await _coach(api)
    sam = await _coach(api)
    pid = f"pkg_{'c' * 32}"
    made = await _save(api, alex, _base(id=pid, name="Alex pack"))
    assert made.status_code == 200, made.text[:200]
    stolen = await _save(api, sam, _base(id=pid, name="Stolen"))
    assert stolen.status_code == 404, stolen.text[:200]
    assert [(r["provider"], r["name"]) for r in await _db.db.query("SELECT provider_id AS provider, name FROM packages WHERE id = $1", [pid])] == [
        (alex["providerId"], "Alex pack")
    ]
    foreign = await _save(api, alex, _base(id=f"pkg_{'d' * 32}", providerId=sam["providerId"]))
    assert foreign.status_code == 200, foreign.text[:200]
    assert (await _rows(alex["providerId"]))[-1]["provider"] == alex["providerId"]


async def test_non_client_ids_are_update_only(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    for pid in ["pkg_abc", f"pkg_{'A' * 32}", "whatever", f"pkg_{'a' * 33}"]:
        denied = await _save(api, teacher, _base(id=pid))
        assert denied.status_code == 404, (pid, denied.text[:200])
    assert await _rows(teacher["providerId"]) == []


async def test_server_id_edits_only_by_the_owner(api: httpx.AsyncClient) -> None:
    alex = await _coach(api)
    sam = await _coach(api)
    made = await _save(api, alex, _base())
    assert made.status_code == 201, made.text[:200]
    edited = await _save(api, alex, _base(id=_data(made)["id"], name="Edited"))
    assert edited.status_code == 200, edited.text[:200]
    assert _data(edited)["name"] == "Edited"
    denied = await _save(api, sam, _base(id=_data(made)["id"]))
    assert denied.status_code == 404, denied.text[:200]
    assert len(await _rows(alex["providerId"])) == 1


async def test_save_is_for_providers_only(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Buyer")
    denied = await api.patch("/v1/coach/packages/pkg_eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", headers=keyed(await on_the_phone(person)), json=_base(), timeout=120.0)
    assert denied.status_code == 403, denied.text[:200]


async def test_editing_or_hiding_keeps_sold_credits(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    pack = await _save(api, teacher, _base(id=f"pkg_{'f' * 32}"))
    assert pack.status_code == 200, pack.text[:200]
    buyer = await world.player("Sam Buyer")
    bought = await api.post(f"/v1/packages/{_data(pack)['id']}/purchases", headers=keyed(await on_the_phone(buyer)), json={"method": "venmo"})
    assert bought.status_code == 201, bought.text[:200]

    async def snapshot() -> tuple:
        [row] = await _db.db.query(
            "SELECT credits_total AS credits, kinds, duration_minutes AS minutes FROM package_purchases WHERE package_id = $1", [_data(pack)["id"]]
        )
        return (row["credits"], list(row["kinds"]), row["minutes"])

    before = await snapshot()
    changed = await _save(api, teacher, _base(id=_data(pack)["id"], name="Different", credits=3, kinds=["group"], durationMinutes=None, active=False))
    assert changed.status_code == 200, changed.text[:200]
    assert await snapshot() == before
