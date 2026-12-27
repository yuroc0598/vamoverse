from datetime import timedelta

import httpx

from app.core import clock, db
from app.domains.bookings.repo import moves as moves_repo
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_todo_moves import _thread, _verified_coach
from tests.api.test_v1_todo_movewords import _new


async def _sessions(coach_phone, api) -> list[str]:
    made = await api.post(
        "/v1/coach/offerings",
        headers=_new(coach_phone),
        json={
            "kind": "group",
            "title": "Junior Development",
            "audience": "all",
            "capacity": 8,
            "priceCents": 2000,
            "methods": ["cash"],
            "startDate": (await _day(3)),
            "repeatWeekdays": [1, 3, 5],
            "startTime": "16:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert made.is_success, made.text[:400]
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [made.json()["offering"]["id"]])
    return [r["id"] for r in rows]


async def _day(n: int) -> str:
    return (clock.business_now() + timedelta(days=n)).date().isoformat()


async def _book(api, phone, session_id: str, kids: list[str]) -> None:
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session_id, "playerIds": kids, "method": "cash"})
    assert made.status_code == 201, made.text[:400]


async def _move(api, coach_phone, session_id: str, start: str, scope: str | None = None) -> None:
    wish = {"sessionId": session_id, "startTime": start}
    if scope:
        wish["scope"] = scope
    look = await api.post("/v1/coach/move-preview", headers=coach_phone, json={"wish": wish})
    assert look.status_code == 200, look.text[:400]
    done = await api.post("/v1/coach/move-now", headers=_new(coach_phone), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})
    assert done.status_code == 200, done.text[:400]


async def _cards(api, phone) -> list[dict]:
    return [i for i in (await _thread(api, phone))["open"] if i["kind"] == "move_ok"]


async def _tap_ok(api, phone, item) -> httpx.Response:
    ok = next(a for a in item["actions"] if a["key"] == "ok")
    r = ok["request"]
    return await api.request(r["method"], r["path"], headers=_new(phone), json=r["body"])


async def _world(api):
    teacher = await _verified_coach()
    coach = await on_the_phone(teacher)
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2014), await world.junior(dave, "Leo Kim", 2016)
    amy = await world.player("Amy Wu")
    chloe = await world.junior(amy, "Chloe Wu", 2015)
    return coach, (await on_the_phone(dave)), noah["id"], leo["id"], (await on_the_phone(amy)), chloe["id"], await _sessions(coach, api)


async def test_two_dates_make_one_card_and_one_ok(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, amy, chloe, days = await _world(api)
    for d in days[:3]:
        await _book(api, dave, d, [noah])
        await _book(api, amy, d, [chloe])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [card] = await _cards(api, dave)
    assert len(card["change"]["dates"]) >= 3 and card["titleFor"] == "for Noah"
    r = await _tap_ok(api, dave, card)
    assert r.status_code == 200, r.text[:300]
    assert await _cards(api, dave) == []
    assert len(await _cards(api, amy)) == 1
    again = await _tap_ok(api, dave, card)
    assert again.status_code in (200, 409), again.text[:200]
    assert await _cards(api, dave) == []


async def test_two_children_make_one_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah, leo])
    await _move(api, coach, days[0], "18:00")
    [card] = await _cards(api, dave)
    assert "Noah" in card["titleFor"] and "Leo" in card["titleFor"], card["titleFor"]
    assert "keep the spots" in card["rule"]
    assert (await _tap_ok(api, dave, card)).status_code == 200
    assert await _cards(api, dave) == []


async def test_the_chat_cards_ok_closes_it_and_a_second_move_opens_a_new_one(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    await _move(api, coach, days[0], "18:00")
    [card] = await _cards(api, dave)
    change = card["change"]
    r = await api.post(f"/v1/move-requests/{change['changeId']}/ok", headers=_new(dave), json={"version": change["version"], "playerIds": [noah]})
    assert r.status_code == 200, r.text[:300]
    assert await _cards(api, dave) == []
    await _move(api, coach, days[0], "19:00")
    [fresh] = await _cards(api, dave)
    assert fresh["change"]["changeId"] != change["changeId"]
    assert (await _tap_ok(api, dave, fresh)).status_code == 200
    assert await _cards(api, dave) == []


async def test_two_changes_make_two_cards(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    await _book(api, dave, days[1], [noah])
    await _move(api, coach, days[0], "18:00")
    await _move(api, coach, days[1], "17:30")
    cards = await _cards(api, dave)
    assert len(cards) == 2
    assert (await _tap_ok(api, dave, cards[0])).status_code == 200
    [left] = await _cards(api, dave)
    assert left["id"] == cards[1]["id"]


async def test_the_card_names_only_my_children(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, amy, chloe, days = await _world(api)
    await _book(api, dave, days[0], [noah, leo])
    await _book(api, amy, days[0], [chloe])
    await _move(api, coach, days[0], "18:00")
    [mine] = await _cards(api, dave)
    [_other] = await _cards(api, amy)
    ok = next(a for a in mine["actions"] if a["key"] == "ok")
    assert sorted(ok["request"]["body"]["playerIds"]) == sorted([noah, leo]), ok
    stolen = await api.request(ok["request"]["method"], ok["request"]["path"], headers=_new(amy), json=ok["request"]["body"])
    assert stolen.status_code in (403, 404, 409)
    assert len(await _cards(api, dave)) == 1 and len(await _cards(api, amy)) == 1


async def test_done_and_detail(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah, leo])
    await _book(api, dave, days[1], [noah])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [card] = await _cards(api, dave)
    one = await api.get(f"/v1/todo/items/{card['id']}", headers=dave)
    assert one.status_code == 200, one.text[:200]
    r = await _tap_ok(api, dave, card)
    assert r.status_code == 200, r.text[:300]
    t = await _thread(api, dave)
    done = [i for i in t["done"] if i["kind"] == "move_ok"]
    assert len(done) == 1


async def test_a_change_the_old_way_after_an_ok_opens_a_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    await _move(api, coach, days[0], "18:00")
    [card] = await _cards(api, dave)
    assert (await _tap_ok(api, dave, card)).status_code == 200
    assert await _cards(api, dave) == []
    [row] = await db.db.query("SELECT (starts_at AT TIME ZONE 'America/Los_Angeles')::date::text AS d FROM sessions WHERE id = $1", [days[0]])
    old = await api.post(f"/v1/coach/sessions/{days[0]}/move", headers=_new(coach), json={"date": row["d"], "startTime": "19:30"})
    cards = await _cards(api, dave)
    assert old.is_success and len(cards) == 1
    assert "7:30" in cards[0]["context"], cards[0]["context"]
    assert (await _tap_ok(api, dave, cards[0])).status_code == 200
    assert await _cards(api, dave) == []


async def test_cant_for_one_of_several_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    for d in days[:3]:
        await _book(api, dave, d, [noah])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [card] = await _cards(api, dave)
    ch = card["change"]
    r = await api.post(f"/v1/move-requests/{ch['changeId']}/cant-make-it", headers=_new(dave), json={"version": ch["version"], "playerIds": [noah]})
    assert r.status_code == 200, r.text[:300]
    rows = await db.db.query("SELECT status FROM bookings WHERE player_id = $1", [noah])
    assert {row["status"] for row in rows} == {"cancelled"}
    assert await _cards(api, dave) == []


async def test_the_booking_answers_the_link_way(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    await _move(api, coach, days[0], "18:00")
    [b] = await db.db.query("SELECT id FROM bookings WHERE player_id = $1", [noah])
    r = await api.post(f"/v1/bookings/{b['id']}/answer-move", headers=_new(dave), json={"answer": "ok"})
    assert r.status_code == 200 and await _cards(api, dave) == []


async def test_the_old_way_after_a_yes_opens_a_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    await _book(api, dave, days[0], [noah])
    wish = {"sessionId": days[0], "startTime": "18:00"}
    look = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    asked = await api.post("/v1/coach/move-requests", headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"})
    assert asked.is_success, asked.text[:300]
    [card] = [i for i in (await _thread(api, dave))["open"] if i.get("change")]
    ch = card["change"]
    yes = await api.post(
        f"/v1/move-requests/{ch['changeId']}/answers", headers=_new(dave), json={"version": ch["version"], "answers": [{"playerId": noah, "choice": "yes"}]}
    )
    assert yes.is_success, yes.text[:300]
    assert await _cards(api, dave) == []
    [row] = await db.db.query("SELECT (starts_at AT TIME ZONE 'America/Los_Angeles')::date::text AS d FROM sessions WHERE id = $1", [days[0]])
    old = await api.post(f"/v1/coach/sessions/{days[0]}/move", headers=_new(coach), json={"date": row["d"], "startTime": "19:30"})
    assert old.is_success, old.text[:200]
    [again] = await _cards(api, dave)
    assert "7:30" in again["context"]
    assert (await _tap_ok(api, dave, again)).status_code == 200
    assert await _cards(api, dave) == []


async def test_a_date_moved_again_keeps_its_own_card(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, _, _, days = await _world(api)
    for d in days[:3]:
        await _book(api, dave, d, [noah])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    await _move(api, coach, days[1], "20:00")
    cards = await _cards(api, dave)
    first = min(cards, key=lambda c: c["change"]["dates"][0]["new"]["startsAt"])
    assert (await _tap_ok(api, dave, first)).status_code == 200
    left = await _cards(api, dave)
    assert [c["id"] for c in left] == [c["id"] for c in cards if c["id"] != first["id"]]


async def test_nobody_who_said_ok_is_reminded(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, _, amy, chloe, days = await _world(api)
    await _book(api, dave, days[2], [noah])
    await _book(api, amy, days[2], [chloe])
    await _move(api, coach, days[2], "18:00")
    [card] = await _cards(api, dave)
    assert (await _tap_ok(api, dave, card)).status_code == 200
    [s] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [days[2]])
    due = await db.db.query(moves_repo.REMIND_DUE, [["confirmed", "booked", "pending", "requested"], s["starts_at"] - timedelta(hours=5)])
    assert [d["playerId"] for d in due] == [chloe]


async def test_after_ok_no_card_offers_an_answer_any_more(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, dave, noah, leo, _, _, days = await _world(api)
    for d in days[:3]:
        await _book(api, dave, d, [noah, leo])
    await _move(api, coach, days[0], "18:00", "from_then_on")
    [card] = await _cards(api, dave)
    assert {tuple(p["allowed"]) for p in card["change"]["players"]} == {("ok", "cant_make_it")}
    assert (await _tap_ok(api, dave, card)).status_code == 200
    fresh = (await api.get(f"/v1/move-requests/{card['change']['changeId']}", headers=dave)).json()
    assert [p["answer"] for p in fresh["players"]] == ["seen", "seen"] and all(p["allowed"] == [] for p in fresh["players"])
    late = await api.post(f"/v1/move-requests/{fresh['changeId']}/cant-make-it", headers=_new(dave), json={"version": fresh["version"], "playerIds": [noah]})
    assert late.status_code == 200, late.text[:300]
