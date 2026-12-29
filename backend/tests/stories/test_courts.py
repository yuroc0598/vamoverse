import httpx
import pytest

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach


async def save(api: httpx.AsyncClient, headers: dict, **court) -> dict:
    made = await api.post("/v1/coach/courts", headers=keyed(headers), json=court)
    assert made.status_code == 201, made.text[:300]
    return made.json()


async def change(api: httpx.AsyncClient, headers: dict, court_id: str, **changes) -> httpx.Response:
    return await api.patch(f"/v1/coach/courts/{court_id}", headers=headers, json=changes)


async def listed(api: httpx.AsyncClient, headers: dict, **params) -> list:
    got = await api.get("/v1/coach/courts", headers=headers, params=params)
    assert got.status_code == 200, got.text[:200]
    return got.json()["items"]


async def test_court_active_toggle_and_filter(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Court Coach")
    a = await save(api, headers, name="Alpha")
    assert a["active"] is True
    b = await save(api, headers, name="Beta")
    off = await change(api, headers, b["id"], name="Beta", active=False)
    assert off.json()["active"] is False
    assert sorted((c["id"], c["active"]) for c in await listed(api, headers)) == sorted([(a["id"], True), (b["id"], False)])
    assert [c["id"] for c in await listed(api, headers, activeOnly=True)] == [a["id"]]
    on = await change(api, headers, b["id"], name="Beta", active=True)
    assert on.json()["active"] is True
    missing = await change(api, headers, "crt_missing", name="Ghost", active=False)
    assert missing.status_code == 404, missing.text[:200]


async def test_event_form_excludes_inactive_courts(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Picker Coach")
    await save(api, headers, name="Kept")
    off = await save(api, headers, name="Dropped")
    await change(api, headers, off["id"], name="Dropped", active=False)
    form = await api.get("/v1/host/event-defaults", headers=headers)
    assert form.status_code == 200, form.text[:300]
    assert [c["name"] for c in form.json()["courts"]] == ["Kept"]


async def test_court_geo_stored_and_listed(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Geo Coach")
    saved = await save(
        api,
        headers,
        name="Fremont Tennis Center",
        address="Central Park, Fremont",
        latitude=37.5519,
        longitude=-121.9817,
        placeId="mapkit:ftc-1",
    )
    assert saved["latitude"] == pytest.approx(37.5519)
    assert saved["longitude"] == pytest.approx(-121.9817)
    assert saved["placeId"] == "mapkit:ftc-1"
    [row] = await listed(api, headers)
    assert row["id"] == saved["id"]
    assert row["latitude"] == 37.5519 and row["longitude"] == -121.9817 and row["placeId"] == "mapkit:ftc-1"


async def test_court_geo_null_safe(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Null-safe Coach")
    plain = await save(api, headers, name="Bare Court")
    assert plain["latitude"] is None and plain["longitude"] is None and plain["placeId"] is None
    geo = await change(api, headers, plain["id"], name="Bare Court", latitude=37.5, longitude=-122.0)
    assert geo.json()["latitude"] == pytest.approx(37.5)
    assert geo.json()["longitude"] == pytest.approx(-122.0)
    assert geo.json()["placeId"] is None


async def test_court_rejects_out_of_range_coordinates(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Range Coach")
    north = await api.post("/v1/coach/courts", headers=keyed(headers), json={"name": "North Pole", "latitude": 91, "longitude": 0})
    assert north.status_code == 422, north.text[:200]
    east = await api.post("/v1/coach/courts", headers=keyed(headers), json={"name": "Far East", "latitude": 0, "longitude": 181})
    assert east.status_code == 422, east.text[:200]


async def courts_with_three(api: httpx.AsyncClient) -> tuple[dict, list[str]]:
    _, headers = await coach("Coach")
    ids = [(await save(api, headers, name=name))["id"] for name in ("Zebra Park", "Acorn Park", "Mango Courts")]
    return headers, ids


async def test_courts_list_in_sort_order_new_at_end(api: httpx.AsyncClient, database: db.Db) -> None:
    headers, ids = await courts_with_three(api)
    assert [c["id"] for c in await listed(api, headers)] == ids
    added = await save(api, headers, name="First Alphabetically")
    assert [c["id"] for c in await listed(api, headers)] == [*ids, added["id"]]


async def test_courts_reorder_all(api: httpx.AsyncClient, database: db.Db) -> None:
    headers, ids = await courts_with_three(api)
    a, b, d = ids
    reordered = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [d, a, b]})
    assert reordered.status_code == 200, reordered.text[:300]
    assert [c["id"] for c in reordered.json()["items"]] == [d, a, b]
    assert [c["id"] for c in await listed(api, headers)] == [d, a, b]


async def test_courts_reorder_refusals(api: httpx.AsyncClient, database: db.Db) -> None:
    headers, ids = await courts_with_three(api)
    a, b, _ = ids
    partial = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [a, b]})
    assert partial.json()["error"]["details"]["reason"] == "courts_reorder_mismatch"
    unknown = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [*ids, "crt_missing"]})
    assert unknown.json()["error"]["details"]["reason"] == "courts_reorder_mismatch"
    dup = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [a, a, b]})
    assert dup.json()["error"]["details"]["reason"] == "courts_reorder_mismatch"
    _, other_headers = await coach("Other")
    theirs = await save(api, other_headers, name="Theirs")
    foreign = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [*ids[:2], theirs["id"]]})
    assert foreign.json()["error"]["details"]["reason"] == "courts_reorder_mismatch"
    assert [c["id"] for c in await listed(api, headers)] == ids


async def test_courts_order_survives_delete_and_rename(api: httpx.AsyncClient, database: db.Db) -> None:
    headers, ids = await courts_with_three(api)
    a, b, d = ids
    reordered = await api.put("/v1/coach/court-order", headers=headers, json={"courtIds": [d, a, b]})
    assert reordered.status_code == 200, reordered.text[:300]
    deleted = await api.delete(f"/v1/coach/courts/{a}", headers=headers)
    assert deleted.status_code == 204, deleted.text[:200]
    assert [c["id"] for c in await listed(api, headers)] == [d, b]
    renamed = await change(api, headers, b, name="Renamed Park")
    assert renamed.status_code == 200, renamed.text[:200]
    assert [(c["id"], c["name"]) for c in await listed(api, headers)] == [(d, "Mango Courts"), (b, "Renamed Park")]


async def test_courts_expose_sort_order(api: httpx.AsyncClient, database: db.Db) -> None:
    headers, _ = await courts_with_three(api)
    for court in await listed(api, headers):
        assert isinstance(court["sortOrder"], (int, float))
