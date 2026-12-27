from uuid import uuid4

import httpx

from app.core import db
from app.domains.packages.service.sell import buy_package
from tests import world
from tests.api.people import on_the_phone


async def _coach(api: httpx.AsyncClient, name: str) -> tuple[dict, dict[str, str], str]:
    teacher = await world.coach(name)
    assert teacher["providerId"] is not None
    phone = await on_the_phone(teacher)
    await api.post("/v1/coach/courts", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "Center"})
    await api.patch("/v1/coach/settings", headers=phone, json={"privateMinutes": 60, "ratePrivateCents": 8000})
    await db.db.query("UPDATE providers SET home_area = 'Palo Alto' WHERE id = $1", [teacher["providerId"]])
    await api.post("/v1/coach/certifications", headers={**phone, "Idempotency-Key": uuid4().hex}, json={"name": "USPTA"})
    await api.post(
        "/v1/coach/packages",
        headers={**phone, "Idempotency-Key": uuid4().hex},
        json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"]},
    )
    await world.lesson(teacher, kind="group", title="Clinic", capacity=8, priceCents=0, methods=[], startDate=world.in_days(2))
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    return teacher, phone, row["slug"]


async def _student(api: httpx.AsyncClient, teacher: dict) -> dict[str, str]:
    student = await world.player("Sam Student")
    [session] = await db.db.query("SELECT id FROM sessions WHERE provider_id = $1 ORDER BY starts_at, id LIMIT 1", [teacher["providerId"]])
    await world.booked(student, session["id"], method="cash")
    return await on_the_phone(student)


async def test_prices_off_hides_rates_and_packs(api: httpx.AsyncClient) -> None:
    teacher, phone, slug = await _coach(api, "Alex Switch")
    stranger = await on_the_phone(await world.player("Maya Chen"))
    student = await _student(api, teacher)
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"prices": False})
    for headers in (stranger, student, {}):
        page = (await api.get(f"/v1/coaches/{slug}/schedule", headers=headers)).json()
        assert page["provider"]["ratePrivateCents"] is None
        assert page["courts"] != []
        packs = (await api.get(f"/v1/coaches/{slug}/packages", headers=headers)).json()["items"]
        assert packs == []
        found = (await api.get("/v1/coaches", headers=headers, params={"query": "Alex Switch"})).json()["items"]
        [row] = [c for c in found if c["name"] == "Alex Switch"]
        assert (row["ratePrivateCents"], row["homeArea"] is not None) == (8000, True)
        people = (await api.get("/v1/search", headers=headers, params={"q": "Alex Switch"})).json()["people"]
        [card] = [c for c in people if c["name"] == "Alex Switch"]
        assert card["fromText"] is not None
    buyer = await world.player("Pat Prepaid")
    [pack] = await db.db.query("SELECT id FROM packages WHERE provider_id = $1", [teacher["providerId"]])
    purchase = await buy_package(db.db, buyer["userId"], buyer["displayName"], pack["id"], "cash", None)
    await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase["purchase"]["id"]])
    mine = (await api.get(f"/v1/coaches/{slug}/packages", headers=await on_the_phone(buyer))).json()["items"]
    assert [p["name"] for p in mine] == ["Ten privates"]
    own = (await api.get(f"/v1/coaches/{slug}/schedule", headers=phone)).json()
    assert (own["provider"]["ratePrivateCents"], own["courts"] != []) == (8000, True)
    assert (await api.get(f"/v1/coaches/{slug}/packages", headers=phone)).json()["items"] != []
    beth = await world.player("Blocked Beth")
    mine = await on_the_phone(beth)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [teacher["userId"], beth["userId"]])
    hidden = (await api.get(f"/v1/coaches/{slug}/schedule", headers=mine)).json()
    assert (hidden["provider"]["ratePrivateCents"], hidden["courts"] != []) == (None, True)
    await db.db.query("DELETE FROM user_blocks WHERE blocker_user_id = $1 AND blocked_user_id = $2", [teacher["userId"], beth["userId"]])
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [beth["userId"], teacher["userId"]])
    hidden = (await api.get(f"/v1/coaches/{slug}/schedule", headers=mine)).json()
    assert (hidden["provider"]["ratePrivateCents"], hidden["courts"] != []) == (None, True)


async def test_courts_off_hides_courts_but_keeps_class_place(api: httpx.AsyncClient) -> None:
    _teacher, phone, slug = await _coach(api, "Alex Courts")
    stranger = await on_the_phone(await world.player("Maya Chen"))
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"homeCourts": False})
    page = (await api.get(f"/v1/coaches/{slug}/schedule", headers=stranger)).json()
    assert page["courts"] == []
    assert page["provider"]["ratePrivateCents"] == 8000
    assert page["sessions"] != []
    [offering] = await db.db.query("SELECT id FROM offerings WHERE provider_id = (SELECT id FROM providers WHERE slug = $1)", [slug])
    detail = (await api.get(f"/v1/offerings/{offering['id']}", headers=stranger)).json()
    assert detail["sessions"] != [] and detail["sessions"][0]["priceCents"] == 0
    own = (await api.get(f"/v1/coaches/{slug}/schedule", headers=phone)).json()
    assert own["courts"] != []


async def test_credentials_and_open_classes_off(api: httpx.AsyncClient) -> None:
    _teacher, phone, slug = await _coach(api, "Alex Creds")
    stranger = await on_the_phone(await world.player("Maya Chen"))
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"credentials": False})
    page = (await api.get(f"/v1/coaches/{slug}/schedule", headers=stranger)).json()
    assert page["provider"]["certifications"] == []
    await api.patch("/v1/me/profile-visibility", headers=phone, json={"credentials": True, "openClasses": False})
    page = (await api.get(f"/v1/coaches/{slug}/schedule", headers=stranger)).json()
    assert page["sessions"] == []
    assert page["provider"]["certifications"] != []
