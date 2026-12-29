import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _chat(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, str]:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    lesson = await world.lesson(teacher, capacity=4, priceCents=0, audience="adults")
    session = await help.session_id(lesson["offering"]["id"])
    dave = await world.player("Dave Kim")
    await help.book(api, dave, session)
    tid = (await api.post("/v1/threads", headers=await on_the_phone(dave), json={"providerId": teacher["providerId"]})).json()["threadId"]
    return teacher, coach, dave, await on_the_phone(dave), tid


async def _send(api: httpx.AsyncClient, headers, thread_id: str, body: dict) -> httpx.Response:
    return await api.post(f"/v1/threads/{thread_id}/messages", headers=headers, json=body)


async def _read(api: httpx.AsyncClient, headers, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=headers)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()["messages"]


async def test_location_send_stores_the_pin(api: httpx.AsyncClient) -> None:
    _, _, _, dave, tid = await _chat(api)
    sent = await _send(api, dave, tid, {"location": {"lat": 37.7749, "lng": -122.4194, "label": "Golden Gate Park"}})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["kind"] == "location"
    assert sent.json()["body"] == "Golden Gate Park"
    assert sent.json()["location"] == {"lat": 37.7749, "lng": -122.4194, "label": "Golden Gate Park"}
    back = next(m for m in await _read(api, dave, tid) if m["kind"] == "location")
    assert back["location"] == {"lat": 37.7749, "lng": -122.4194, "label": "Golden Gate Park"}


async def test_location_without_label_gets_a_default_body(api: httpx.AsyncClient) -> None:
    _, _, _, dave, tid = await _chat(api)
    sent = await _send(api, dave, tid, {"location": {"lat": 37, "lng": -122}})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["body"] == "Shared location"
    assert sent.json()["location"]["label"] is None


async def test_bad_coordinates_are_refused(api: httpx.AsyncClient) -> None:
    _, _, _, dave, tid = await _chat(api)
    assert refusal(await _send(api, dave, tid, {"location": {"lat": 91, "lng": 0}})) == (400, "bad_request", "location_invalid")


async def test_provider_contact_carries_slug_and_page_link(api: httpx.AsyncClient) -> None:
    teacher, _, _, dave, tid = await _chat(api)
    sent = await _send(api, dave, tid, {"contact": {"providerId": teacher["providerId"]}})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["kind"] == "contact"
    assert sent.json()["body"] == "Alex Rivera"
    contact = sent.json()["contact"]
    assert contact["providerId"] == teacher["providerId"]
    assert contact["viewHref"] == f"/p/{contact['slug']}"
    back = next(m for m in await _read(api, dave, tid) if m["kind"] == "contact")
    assert back["contact"]["providerId"] == teacher["providerId"]
    assert back["contact"]["viewHref"] == f"/p/{contact['slug']}"


async def test_player_contact_links_for_all_viewers(api: httpx.AsyncClient) -> None:
    teacher, coach, _, dave, tid = await _chat(api)
    sam = await world.player("Sam Lee")
    [code] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    joined = await api.post("/v1/me/coaches", headers=await on_the_phone(sam), json={"code": code["code"]})
    assert joined.status_code in (200, 201), joined.text[:300]
    sam_id = await help.player_id(sam["userId"])
    assert (await _send(api, dave, tid, {"contact": {"playerId": sam_id}})).status_code == 201
    coach_view = next(m for m in await _read(api, coach, tid) if m["kind"] == "contact")
    assert coach_view["contact"]["playerId"] == sam_id
    assert coach_view["contact"]["viewHref"] == f"/players/{sam['userId']}"
    assert coach_view["contact"]["username"]
    dave_view = next(m for m in await _read(api, dave, tid) if m["kind"] == "contact")
    assert dave_view["contact"]["playerId"] == sam_id
    assert dave_view["contact"]["viewHref"] == f"/players/{sam['userId']}"


async def test_junior_contacts_are_refused(api: httpx.AsyncClient) -> None:
    _, _, dave_person, dave, tid = await _chat(api)
    [kid] = await help.kids(dave_person, ("Noah Kim",))
    assert refusal(await _send(api, dave, tid, {"contact": {"playerId": kid["id"]}})) == (400, "bad_request", "contact_junior")


async def test_contact_takes_exactly_one_id(api: httpx.AsyncClient) -> None:
    teacher, _, _, dave, tid = await _chat(api)
    assert refusal(await _send(api, dave, tid, {"contact": {"providerId": teacher["providerId"], "playerId": "x"}})) == (
        400,
        "bad_request",
        "contact_invalid",
    )
    assert refusal(await _send(api, dave, tid, {"contact": {}})) == (400, "bad_request", "contact_invalid")
