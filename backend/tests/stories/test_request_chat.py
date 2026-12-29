import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help
from tests.stories.conftest import keyed


async def _hitter(name: str = "Sam Hitter") -> tuple[dict, dict]:
    teacher = await world.coach(name)
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', offers_hitting = true, hitting_minutes = 60, rate_hitting_cents = 4000 WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _requested(api: httpx.AsyncClient, junior: bool = False, price_cents: int = 4000, kind: str = "hitting") -> dict:
    teacher, coach = await _hitter()
    lesson = await world.lesson(
        teacher,
        kind=kind,
        priceCents=price_cents,
        methods=["cash"] if price_cents else [],
        capacity=1,
        audience="all",
        levelSystem="ntrp",
        levelMin=3,
        levelMax=4,
    )
    session = await help.session_id(lesson["offering"]["id"])
    booker = await world.player("Pat Booker")
    body: dict = {"method": "cash"} if price_cents else {}
    if junior:
        [kid] = await help.kids(booker, ("Junior",))
        await _db.db.query("UPDATE players SET ntrp = 1.0 WHERE id = $1", [kid["id"]])
        body["playerIds"] = [kid["id"]]
    made = await help.book(api, booker, session, **body)
    assert made["booking"]["status"] == "requested", made
    return {"teacher": teacher, "coach": coach, "booker": booker, "booking": made["booking"], "session": session}


async def _start(api: httpx.AsyncClient, coach, body: dict) -> httpx.Response:
    return await api.post("/v1/threads", headers=keyed(coach), json=body)


async def _labels(api: httpx.AsyncClient, coach: dict, booking_id: str) -> list:
    todo = await api.get("/v1/todo", headers=coach)
    assert todo.status_code == 200, todo.text[:300]
    card = next(c for c in todo.json()["cards"] if c["id"] == f"request:{booking_id}")
    return [a["label"] for a in card["actions"]]


async def _conversations() -> list:
    return await _db.db.query("SELECT id FROM conversations ORDER BY id")


async def _tables() -> dict:
    out = {}
    for name, sql in [
        ("booking", "SELECT * FROM bookings t ORDER BY t::text"),
        ("messages", "SELECT * FROM messages t ORDER BY t::text"),
        ("notifications", "SELECT * FROM notifications t ORDER BY t::text"),
        ("connections", "SELECT * FROM connections t ORDER BY t::text"),
        ("requests", "SELECT * FROM connection_requests t ORDER BY t::text"),
        ("payments", "SELECT * FROM payments t ORDER BY t::text"),
    ]:
        out[name] = await _db.db.query(sql)
    return out


async def test_request_chat_returns_each_requesters_own_thread_and_writes_nothing(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    other = await world.player("Another Booker")
    other_booking = (await help.book(api, other, found["session"], method="cash"))["booking"]
    first = await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})
    assert first.status_code == 201, first.text[:300]
    before = await _tables()
    again = await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})
    assert again.json() == first.json()
    second = await _start(api, found["coach"], {"bookingId": other_booking["id"]})
    assert second.status_code == 201, second.text[:300]
    assert second.json()["threadId"] != first.json()["threadId"]
    assert await _tables() == before


async def test_request_chat_opens_only_the_guardians_thread_for_a_junior(api: httpx.AsyncClient) -> None:
    found = await _requested(api, junior=True)
    before = await _tables()
    done = await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})
    assert done.status_code == 201, done.text[:300]
    [row] = await _db.db.query("SELECT id, direct_user_id, kind FROM conversations")
    assert (row["id"], row["kind"]) == (done.json()["threadId"], "direct")
    assert row["direct_user_id"] == found["booker"]["userId"]
    members = await _db.db.query("SELECT user_id FROM conversation_members WHERE conversation_id = $1", [row["id"]])
    assert {m["user_id"] for m in members} == {found["teacher"]["userId"], found["booker"]["userId"]}
    assert await _tables() == before
    assert (await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})).json() == done.json()


async def test_request_chat_refuses_strangers_and_extra_fields(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    before_convs = await _conversations()
    teacher, _ = await _hitter("Other Hitter")
    assert refusal(await _start(api, await on_the_phone(found["booker"]), {"bookingId": found["booking"]["id"]}))[0:2] == (403, "forbidden")
    assert refusal(await _start(api, await on_the_phone(teacher), {"bookingId": found["booking"]["id"]}))[0:2] == (404, "not_found")
    assert refusal(await _start(api, found["coach"], {"bookingId": "missing"}))[0:2] == (404, "not_found")
    for field in ["userId", "playerId", "groupId", "threadId"]:
        assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"], field: found["booker"]["userId"]}))[0] == 422
    assert await _conversations() == before_convs


@pytest.mark.parametrize("kind,price_cents", [("private", 4000), ("hitting", 0)])
async def test_request_chat_never_for_out_of_scope_requests(api: httpx.AsyncClient, kind: str, price_cents: int) -> None:
    found = await _requested(api, price_cents=price_cents, kind=kind)
    before_convs = await _conversations()
    assert await _labels(api, found["coach"], found["booking"]["id"]) == ["Accept", "Add to waitlist", "Decline"]
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (400, "bad_request", "not_a_hitting_request")
    assert await _conversations() == before_convs


async def test_request_chat_stale_after_decline_or_start(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    declined = await api.post(f"/v1/coach/bookings/{found['booking']['id']}/decline", headers=found["coach"], json={})
    assert declined.status_code == 200, declined.text[:300]
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (409, "conflict", "request_not_pending")
    live = await _requested(api)
    after_live_convs = await _conversations()
    await help.started(live["session"])
    assert refusal(await _start(api, live["coach"], {"bookingId": live["booking"]["id"]})) == (409, "conflict", "request_not_pending")
    assert await _conversations() == after_live_convs


async def test_request_chat_needs_the_paid_hitting_role(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    before_convs = await _conversations()
    await _db.db.query("UPDATE providers SET offers_hitting = false WHERE id = $1", [found["teacher"]["providerId"]])
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]}))[0:2] == (403, "forbidden")
    assert await _conversations() == before_convs


@pytest.mark.parametrize("block", ["user_out", "user_in", "provider_out", "provider_in"])
async def test_request_chat_checks_blocks_in_all_four_directions(api: httpx.AsyncClient, block: str) -> None:
    found = await _requested(api)
    before_convs = await _conversations()
    if block == "provider_out":
        await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [found["teacher"]["providerId"], found["booker"]["userId"]])
    elif block == "provider_in":
        other = await world.coach("Another Hitter")
        await _db.db.query("UPDATE providers SET user_id = $1 WHERE id = $2", [found["booker"]["userId"], other["providerId"]])
        await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [other["providerId"], found["teacher"]["userId"]])
    else:
        pair = [found["teacher"]["userId"], found["booker"]["userId"]] if block == "user_out" else [found["booker"]["userId"], found["teacher"]["userId"]]
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", pair)
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (403, "forbidden", "blocked_pair")
    assert await _conversations() == before_convs


async def test_request_chat_refuses_without_a_reachable_adult(api: httpx.AsyncClient) -> None:
    found = await _requested(api, junior=True)
    before_convs = await _conversations()
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [found["booker"]["userId"]])
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (409, "conflict", "no_reachable_adult")
    assert await _conversations() == before_convs


async def test_request_chat_refuses_a_booking_by_a_former_guardian(api: httpx.AsyncClient) -> None:
    found = await _requested(api, junior=True)
    before_convs = await _conversations()
    [booking] = await _db.db.query("SELECT player_id FROM bookings WHERE id = $1", [found["booking"]["id"]])
    other = await world.player("New Guardian")
    await _db.db.query("UPDATE players SET guardian_user_id = $2 WHERE id = $1", [booking["player_id"], other["userId"]])
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (409, "conflict", "no_reachable_adult")
    assert await _conversations() == before_convs


async def test_request_chat_refuses_a_deleted_adult(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    before_convs = await _conversations()
    await _db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [found["booker"]["userId"]])
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (409, "conflict", "no_reachable_adult")
    assert await _conversations() == before_convs


async def test_request_chat_refuses_without_a_messaging_connection(api: httpx.AsyncClient) -> None:
    found = await _requested(api)
    before_convs = await _conversations()
    await _db.db.query("DELETE FROM connections WHERE user_a = $1 OR user_b = $1", [found["booker"]["userId"]])
    assert refusal(await _start(api, found["coach"], {"bookingId": found["booking"]["id"]})) == (409, "conflict", "no_reachable_adult")
    assert await _conversations() == before_convs
