from uuid import uuid4

import httpx

from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _package(api: httpx.AsyncClient, coach: dict) -> None:
    pack = await api.post(
        "/v1/coach/packages",
        headers={**coach, "Idempotency-Key": uuid4().hex},
        json={"name": "5 privates", "credits": 5, "priceCents": 40000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    return pack.json()["id"]


async def _buy(api: httpx.AsyncClient, coach: dict, person: dict, pack_id: str) -> None:
    mine = await on_the_phone(person)
    bought = await api.post(f"/v1/packages/{pack_id}/purchases", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [purchase] = (await api.get("/v1/package-purchases", headers=mine)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{purchase['id']}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={})
    assert paid.status_code == 200, paid.text[:200]


async def _private(api: httpx.AsyncClient, teacher: dict, coach: dict, person: dict, method: str = "cash") -> str:
    made = await world.lesson(
        teacher,
        kind="private",
        title="Solo",
        capacity=1,
        audience="all",
        priceCents=9000,
        methods=["cash", "card"],
        acceptsCredits=True,
        startDate=world.in_days(4),
    )
    session = await help.session_id(made["offering"]["id"])
    body = await help.book(api, person, session, method=method)
    return body["bookings"][0]["id"]


async def test_use_prepaid_twice_stays_put(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.connect_card(api, teacher)
    pack_id = await _package(api, coach)
    maya = await world.player("Maya Prepaid")
    await _buy(api, coach, maya, pack_id)
    booking_id = await _private(api, teacher, coach, maya)
    mine = await on_the_phone(maya)
    first = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert first.status_code == 200, first.text[:300]
    assert first.json()["booking"]["paymentStatus"] == "credit"
    twice = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers={**mine, "Idempotency-Key": uuid4().hex}, json={})
    assert twice.status_code == 200, twice.text[:300]
    assert twice.json()["booking"]["paymentStatus"] == "credit"
    [credit] = (await api.get("/v1/credits", headers=mine)).json()["items"]
    assert credit["creditsUsed"] == 1


async def test_use_prepaid_on_someone_elses_booking_is_hidden(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.connect_card(api, teacher)
    pack_id = await _package(api, coach)
    maya = await world.player("Maya Prepaid")
    sam = await world.player("Sam Prepaid")
    await _buy(api, coach, sam, pack_id)
    booking_id = await _private(api, teacher, coach, maya)
    other = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers={**(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex}, json={})
    assert other.status_code == 404, other.text[:300]


async def test_use_prepaid_on_a_group_lesson_is_refused(api: httpx.AsyncClient) -> None:
    teacher, coach = await help.coach("Coach Alex")
    await help.connect_card(api, teacher)
    pack_id = await _package(api, coach)
    maya = await world.player("Maya Prepaid")
    await _buy(api, coach, maya, pack_id)
    made = await world.lesson(teacher, kind="group", title="Clinic", capacity=4, audience="all", priceCents=3000, methods=["cash"], startDate=world.in_days(4))
    session = await help.session_id(made["offering"]["id"])
    booking_id = (await help.book(api, maya, session, method="cash"))["bookings"][0]["id"]
    refused = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "prepaid_not_eligible")
