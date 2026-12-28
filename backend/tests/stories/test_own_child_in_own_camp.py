from __future__ import annotations

from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.chat.service import moves as chat_moves
from tests import world
from tests.api.people import on_the_phone

DIVISION = {"format": "singles", "gender": "open"}
KINDS = {
    "camp": {"kind": "camp", "options": [{"label": "Whole camp", "priceCents": 5000}]},
    "tournament": {"kind": "match", "options": [{"label": "Open", "priceCents": 5000, "capacity": 16, "division": DIVISION}]},
}
ALONE = """SELECT c.id FROM conversations c WHERE (c.direct_user_id IS NOT NULL OR c.pair_user_a IS NOT NULL)
     AND (SELECT count(*) FROM conversation_members m WHERE m.conversation_id = c.id) < 2"""
READ = """SELECT c.direct_user_id IS NOT NULL OR c.pair_user_a IS NOT NULL AS private, m.body FROM messages m
     JOIN conversations c ON c.id = m.conversation_id WHERE m.recipient_user_id = $1 AND m.update_kind = $2 ORDER BY m.created_at, m.id"""
SIGN_UPS = "SELECT to_jsonb(r) - 'updated_at' AS row FROM event_registrations r WHERE r.event_id = $1 ORDER BY r.id"
WISH = {"startTime": "13:00", "endTime": "16:00"}


async def _post(api: httpx.AsyncClient, who: dict, path: str, body: dict, key: str | None = None) -> httpx.Response:
    return await api.post(path, headers={**who["headers"], "Idempotency-Key": key or uuid4().hex}, json=body)


async def _person(actor: dict) -> dict:
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    return {"actor": actor, "id": actor["userId"], "player": mine["id"], "headers": await on_the_phone(actor)}


async def _sign_up(api: httpx.AsyncClient, at: dict, who: dict, player_id: str, key: str | None = None) -> httpx.Response:
    wish = {"optionId": at["option"], "playerId": player_id, "photoConsent": True, "method": "venmo"}
    return await _post(api, who, f"/v1/events/{at['event']}/registrations", wish, key)


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return await _person(teacher)


async def _camp(api: httpx.AsyncClient, kind: str = "camp", others: bool = True) -> dict:
    coach = await _coach()
    made = await world.camp(coach["actor"], audience="all", methods=["venmo"], **KINDS[kind])
    kid = await world.junior(coach["actor"], "Eva Rivera", 2015)
    at = {"coach": coach, "event": made["event"]["id"], "option": made["options"][0]["id"], "kid": kid["id"], "others": []}
    at["day"] = (await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [at["event"]]))[0]["id"]
    at["path"] = f"/v1/host/events/{at['event']}/days/{at['day']}"
    for name in ("Maya Chen", "Sam Park") if others else ():
        person = await _person(await world.player(name))
        assert (await _sign_up(api, at, person, person["player"])).status_code == 201
        at["others"].append(person)
    own = await _sign_up(api, at, coach, at["kid"])
    assert own.status_code == 201, own.text[:300]
    at["own"] = own.json()["registration"]["id"]
    return at


async def _day(at: dict) -> dict:
    [day] = await db.db.query("SELECT starts_at, ends_at FROM event_days WHERE id = $1", [at["day"]])
    return dict(day)


async def _move(api: httpx.AsyncClient, at: dict, how: str, wish: dict | None = None) -> httpx.Response:
    asked = wish or WISH
    look = await api.post(f"{at['path']}/move-preview", headers=at["coach"]["headers"], json={"wish": asked})
    assert look.status_code == 200, look.text[:300]
    return await _post(api, at["coach"], f"{at['path']}/{how}", {"wish": asked, "version": look.json()["version"], "reasonKey": "weather"})


async def _read(person: dict, kind: str = "change_request") -> tuple[list[str], list[str]]:
    rows = await db.db.query(READ, [person["id"], kind])
    return [r["body"] for r in rows if r["private"]], [r["body"] for r in rows if not r["private"]]


async def _open(api: httpx.AsyncClient, person: dict) -> list[str]:
    return [i["kind"] for i in (await api.get("/v1/todo/thread", headers=person["headers"])).json()["open"]]


async def _answer(api: httpx.AsyncClient, person: dict, change_id: str, choice: str) -> dict:
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=person["headers"])).json()
    said = {"version": seen["version"], "answers": [{"playerId": person["player"], "choice": choice}]}
    done = await _post(api, person, f"/v1/move-requests/{change_id}/answers", said)
    assert done.status_code == 200, done.text[:300]
    return done.json()["card"]


@pytest.mark.parametrize("kind", KINDS)
async def test_the_own_child_signs_up_once_and_nobody_chats_with_themselves(api: httpx.AsyncClient, kind: str) -> None:
    at = await _camp(api, kind)
    child = await world.junior(at["coach"]["actor"], "Ben Rivera", 2016)
    before = await db.db.query(SIGN_UPS, [at["event"]])
    first = await _sign_up(api, at, at["coach"], child["id"], "own-child-once")
    again = await _sign_up(api, at, at["coach"], child["id"], "own-child-once")
    assert (first.status_code, again.status_code) == (201, 201)
    assert again.json()["registration"]["id"] == first.json()["registration"]["id"]
    third = await _sign_up(api, at, at["coach"], child["id"])
    assert (third.status_code, third.json()["registration"]["id"]) == (201, first.json()["registration"]["id"])
    after = await db.db.query(SIGN_UPS, [at["event"]])
    assert len(after) == len(before) + 1 and [r for r in after if r in before] == before
    assert await db.db.query(ALONE) == []
    for person in at["others"]:
        assert len((await _read(person, "camp_signed_up"))[0]) == 1


@pytest.mark.parametrize("kind", KINDS)
async def test_move_now_tells_each_other_family_once_and_keeps_every_sign_up(api: httpx.AsyncClient, kind: str) -> None:
    at = await _camp(api, kind)
    before, old = await db.db.query(SIGN_UPS, [at["event"]]), await _day(at)
    done = await _move(api, at, "move-now")
    assert done.status_code == 201, done.text[:300]
    new = await _day(at)
    assert ((new["starts_at"] - old["starts_at"]).total_seconds(), (new["ends_at"] - old["ends_at"]).total_seconds()) == (14400, 14400)
    for person in at["others"]:
        private, everyone = await _read(person)
        assert len(private) == 1 and len(everyone) == 1
        assert private[0].startswith("Alex moved your ") and "from 9 AM–12 PM to 1–4 PM on " in private[0]
        assert sorted(await _open(api, person)) == ["move_ok", "pay"]
    assert await db.db.query(ALONE) == []
    assert await _open(api, at["coach"]) == ["pay"]
    assert await db.db.query(SIGN_UPS, [at["event"]]) == before
    own = await api.get(f"/v1/registrations/{at['own']}", headers=at["coach"]["headers"])
    assert own.status_code == 200 and new["starts_at"].strftime("%Y-%m-%dT%H:%M") in own.text
    assert (await _move(api, at, "move-now", wish={"startTime": "15:00", "endTime": "18:00"})).status_code == 201
    for person in at["others"]:
        assert [len(lines) for lines in await _read(person)] == [2, 2]


async def test_the_same_request_twice_moves_and_tells_once(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    look = await api.post(f"{at['path']}/move-preview", headers=at["coach"]["headers"], json={"wish": WISH})
    body = {"wish": WISH, "version": look.json()["version"], "reasonKey": "weather"}
    first = await _post(api, at["coach"], f"{at['path']}/move-now", body, "same-tap")
    second = await _post(api, at["coach"], f"{at['path']}/move-now", body, "same-tap")
    assert (first.status_code, second.status_code) == (201, 201)
    assert second.json()["card"]["changeId"] == first.json()["card"]["changeId"]
    assert await db.db.query("SELECT count(*)::int AS n FROM move_changes") == [{"n": 1}]
    for person in at["others"]:
        assert [len(lines) for lines in await _read(person)] == [1, 1]


async def test_asking_doesnt_wait_for_the_coach_and_both_yes_move_the_day(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    old = await _day(at)
    asked = await _move(api, at, "move-requests")
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    assert await _open(api, at["coach"]) == ["pay"]
    for person in at["others"]:
        private, everyone = await _read(person)
        assert len(private) == 1 and len(everyone) == 1 and private[0].startswith("Alex asked to move your ")
    maya, sam = at["others"]
    assert (await _answer(api, maya, change_id, "yes"))["state"] == "open"
    assert await _day(at) == old
    assert (await _answer(api, sam, change_id, "yes"))["state"] == "applied"
    assert (await _day(at))["starts_at"] != old["starts_at"]
    assert await db.db.query(ALONE) == []
    assert {r["row"]["status"] for r in await db.db.query(SIGN_UPS, [at["event"]])} == {"confirmed"}


async def test_the_own_child_alone_never_decides(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    old = await _day(at)
    change_id = (await _move(api, at, "move-requests")).json()["card"]["changeId"]
    maya, sam = at["others"]
    await _answer(api, maya, change_id, "no")
    ended = await _answer(api, sam, change_id, "no")
    assert (ended["state"], ended["endReason"]) == ("ended", "declined")
    assert await _day(at) == old
    assert {r["row"]["status"] for r in await db.db.query(SIGN_UPS, [at["event"]])} == {"confirmed"}


async def test_an_open_request_that_moves_now_tells_both_families(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    card = (await _move(api, at, "move-requests")).json()["card"]
    body = {"version": card["version"], "seenAnswered": 0}
    done = await _post(api, at["coach"], f"/v1/coach/move-requests/{card['changeId']}/move-now", body)
    assert done.status_code == 200, done.text[:300]
    assert (await _day(at))["starts_at"].minute == 0
    for person in at["others"]:
        private, everyone = await _read(person)
        assert [line.split(" ")[1] for line in private] == ["asked", "moved"]
        assert [line.split(" ")[1] for line in everyone] == ["asked", "moved"]


@pytest.mark.parametrize("how", ["move-now", "move-requests"])
async def test_with_only_the_own_child_the_day_simply_moves(api: httpx.AsyncClient, how: str) -> None:
    at = await _camp(api, others=False)
    old = await _day(at)
    done = await _move(api, at, how)
    assert (done.status_code, done.json()["card"]) == (200, None)
    assert (await _day(at))["starts_at"] != old["starts_at"]
    assert await db.db.query("SELECT id FROM move_changes") == []


async def test_one_day_off_cancelling_and_reminding_all_go_through(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    seen = [await _read(person) for person in at["others"]]
    days = [r["id"] for r in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date", [at["event"]])]
    remind = await _post(api, at["coach"], f"/v1/host/registrations/{at['own']}/remind", {})
    assert remind.status_code == 200, remind.text[:300]
    off = f"/v1/host/registrations/{at['own']}/days"
    look = await api.post(f"{off}/takeoff-preview", headers=at["coach"]["headers"], json={"dayIds": [days[0]]})
    done = await _post(api, at["coach"], f"{off}/takeoff", {"dayIds": [days[0]], "version": look.json()["version"], "reasonKey": "weather"})
    assert done.status_code == 200, done.text[:300]
    one = await _post(api, at["coach"], f"/v1/registrations/{at['own']}/days/{days[1]}/cancel", {})
    assert one.status_code == 200, one.text[:300]
    whole = await _post(api, at["coach"], f"/v1/registrations/{at['own']}/cancel", {})
    assert whole.status_code == 200, whole.text[:300]
    assert [await _read(person) for person in at["others"]] == seen
    assert await db.db.query(ALONE) == []
    assert (await _sign_up(api, at, at["coach"], at["kid"])).status_code == 201


@pytest.mark.parametrize("what", ["camp", "class"])
async def test_move_now_happens_as_a_whole_or_not_at_all(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, what: str) -> None:
    at = await _camp(api)
    times, move = "SELECT id, starts_at FROM event_days ORDER BY id", lambda: _move(api, at, "move-now")
    if what == "class":
        made = await world.lesson(at["coach"]["actor"], kind="group", capacity=6)
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
        for person in at["others"]:
            await world.booked(person["actor"], session["id"])
        wish = {"sessionId": session["id"], "startTime": "20:00"}

        async def move_class() -> httpx.Response:
            look = await api.post("/v1/coach/move-preview", headers=at["coach"]["headers"], json={"wish": wish})
            return await _post(api, at["coach"], "/v1/coach/move-now", {"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})

        times, move = "SELECT id, starts_at FROM sessions ORDER BY id", move_class
    before, told = await db.db.query(times), [await _read(person) for person in at["others"]]

    async def broken(*_: object, **__: object) -> None:
        raise RuntimeError("the chat is down")

    with monkeypatch.context() as patched:
        patched.setattr(chat_moves, "post_update", broken)
        assert (await move()).status_code == 500
    assert await db.db.query(times) == before
    assert await db.db.query("SELECT id FROM move_changes") == []
    assert [await _read(person) for person in at["others"]] == told
    done = await move()
    assert done.status_code in (200, 201), done.text[:300]
    assert await db.db.query(times) != before
    for person in at["others"]:
        assert sum(len(lines) for lines in await _read(person)) == (2 if what == "camp" else 1)


async def test_a_message_to_all_students_and_a_chat_leave_the_coach_out(api: httpx.AsyncClient) -> None:
    at = await _camp(api)
    seen = (await api.get("/v1/coach/broadcasts/audience", headers=at["coach"]["headers"])).json()
    assert {r["userId"] for r in seen["recipients"]} == {person["id"] for person in at["others"]}
    sent = await _post(api, at["coach"], "/v1/coach/broadcasts", {"body": "Bring water", "mode": "private"})
    assert sent.status_code == 201, sent.text[:300]
    rows = await db.db.query("SELECT user_id, state FROM coach_broadcast_deliveries")
    assert {(r["user_id"], r["state"]) for r in rows} == {(person["id"], "sent") for person in at["others"]}
    own = await _post(api, at["coach"], "/v1/threads", {"playerId": at["kid"]})
    assert (own.status_code, own.json()["error"]["message"]) == (400, "That’s you.")


async def test_the_own_child_still_cant_book_the_coachs_own_time(api: httpx.AsyncClient) -> None:
    coach = await _coach()
    kid = await world.junior(coach["actor"], "Eva Rivera", 2015)
    when = {"startDate": world.in_days(5), "startTime": "16:00", "durationMinutes": 60}
    for kind, capacity in (("private", 1), ("group", 6)):
        made = await world.lesson(coach["actor"], kind=kind, capacity=capacity)
        [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
        booked = await _post(api, coach, "/v1/bookings", {"sessionId": session["id"], "playerIds": [kid["id"]]})
        assert (booked.status_code, booked.json()["error"]["details"]["reason"]) == (403, "own_session")
    lesson = {"kind": "private", "title": "Private lesson", "audience": "all", "capacity": 1, "priceCents": 0, "forPlayerId": kid["id"], **when}
    made = await _post(api, coach, "/v1/coach/offerings", lesson)
    assert (made.status_code, made.json()["error"]["details"]["reason"]) == (403, "own_session")
    assert await db.db.query("SELECT id FROM bookings") == []
