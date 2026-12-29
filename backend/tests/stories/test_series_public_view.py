import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _clinic(api: httpx.AsyncClient, visibility: str | None = None) -> tuple[dict, dict, list[str]]:
    teacher, coach = await people.coach("Gap Coach")
    made = await world.lesson(
        teacher,
        kind="group",
        title="Doubles Clinic",
        capacity=4,
        priceCents=0,
        methods=[],
        startDate=world.in_days(2),
        startTime="18:00",
        repeatWeekdays=[2, 4],
        endDate=world.in_days(30),
        **({"visibility": visibility} if visibility else {}),
    )
    return teacher, coach, await people.session_ids(made["offering"]["id"])


async def test_per_date_chat_names_its_own_date_and_players(api: httpx.AsyncClient) -> None:
    teacher, coach = await people.coach("Gap Coach")
    made = await world.lesson(
        teacher,
        kind="group",
        title="Doubles Clinic",
        capacity=4,
        priceCents=0,
        methods=[],
        startDate=world.in_days(2),
        startTime="18:00",
        repeatWeekdays=[2, 4],
        endDate=world.in_days(30),
        chat="dates",
    )
    ids = await people.session_ids(made["offering"]["id"])
    fans = [await world.player(name) for name in ("Sub Fan A", "Sub Fan B", "Sub Fan C")]
    await people.book(api, fans[0], ids[0])
    await people.book(api, fans[1], ids[0])
    await people.book(api, fans[2], ids[1])
    opened = await api.post("/v1/threads", headers=coach, json={"sessionId": ids[0]})
    assert opened.status_code == 201, opened.text[:300]
    first = await api.get(f"/v1/threads/{opened.json()['threadId']}/details", headers=coach)
    assert first.status_code == 200, first.text[:300]
    assert first.json()["title"].startswith("Doubles Clinic · ")
    assert first.json()["memberCount"] == 2
    other = await api.post("/v1/threads", headers=coach, json={"sessionId": ids[1]})
    assert other.status_code == 201, other.text[:300]
    second = await api.get(f"/v1/threads/{other.json()['threadId']}/details", headers=coach)
    assert second.status_code == 200, second.text[:300]
    assert second.json()["title"].startswith("Doubles Clinic · ")
    assert second.json()["title"] != first.json()["title"]
    assert second.json()["memberCount"] == 1


async def test_guest_sees_public_series_and_sessions(api: httpx.AsyncClient) -> None:
    _, _, ids = await _clinic(api)
    [offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [ids[0]])
    view = await api.get(f"/v1/offerings/{offering['id']}")
    assert view.status_code == 200, view.text[:300]
    body = view.json()
    assert body["series"]["title"] == "Doubles Clinic" and body["series"]["providerName"] == "Gap Coach"
    assert [s["id"] for s in body["sessions"]] == ids
    assert all(s["mine"] is None for s in body["sessions"])
    assert body["signedOutNote"] is not None


async def test_booker_sees_mine_state_per_session(api: httpx.AsyncClient) -> None:
    _, _, ids = await _clinic(api)
    fan = await world.player("Mine Fan")
    await people.book(api, fan, ids[0])
    [offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [ids[0]])
    view = await api.get(f"/v1/offerings/{offering['id']}", headers=await on_the_phone(fan))
    assert view.status_code == 200, view.text[:300]
    by_id = {s["id"]: s for s in view.json()["sessions"]}
    assert by_id[ids[0]]["mine"] == "booked"
    assert by_id[ids[1]]["mine"] is None


async def test_clients_and_invite_visibility_gate_like_one_session(api: httpx.AsyncClient) -> None:
    _, _, clients_ids = await _clinic(api, "clients")
    [clients_offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [clients_ids[0]])
    stranger = await on_the_phone(await world.player("Stranger Fan"))
    assert (await api.get(f"/v1/offerings/{clients_offering['id']}", headers=stranger)).status_code == 403
    assert (await api.get(f"/v1/offerings/{clients_offering['id']}")).status_code == 403
    _, invite_coach, invite_ids = await _clinic(api, "invite")
    [invite_offering] = await _db.db.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [invite_ids[0]])
    assert (await api.get(f"/v1/offerings/{invite_offering['id']}", headers=stranger)).status_code == 403
    assert (await api.get(f"/v1/offerings/{invite_offering['id']}", headers=invite_coach)).status_code == 200


async def test_unknown_series_404s(api: httpx.AsyncClient) -> None:
    assert (await api.get("/v1/offerings/off_missing")).status_code == 404
