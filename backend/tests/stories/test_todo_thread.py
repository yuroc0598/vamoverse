import httpx

from app.core import db as _db
from app.domains.todo.service.todo_completion import bounded_tx, with_deadline
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal
from tests.stories import people as help


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def _thread(api: httpx.AsyncClient, person: dict) -> dict:
    seen = await api.get("/v1/todo/thread", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _item(api: httpx.AsyncClient, person: dict, item_id: str) -> dict:
    seen = await api.get(f"/v1/todo/items/{item_id}", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, dict]:
    teacher, _ = await _coach(api)
    maya, _ = await help.player("Maya Chen")
    intro = await help.series(teacher, startTime="07:00", startDate=world.in_days(2))
    await help.book(api, maya, intro, method="venmo")
    priv = await world.lesson(
        teacher,
        kind="private",
        title="Private lesson",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        audience="adults",
        startDate=world.in_days(3),
        startTime="10:00",
    )
    [priv_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [priv["offering"]["id"]])
    invited = await api.post(
        f"/v1/coach/sessions/{priv_session['id']}/invites", headers=await on_the_phone(teacher), json={"playerId": await help.player_id(maya["userId"])}
    )
    assert invited.status_code == 201, invited.text[:300]
    paid = await help.series(teacher, title="Cardio", capacity=4, priceCents=2500, methods=["cash", "venmo"], startDate=world.in_days(6))
    await help.book(api, maya, paid, method="venmo")
    return teacher, maya, priv


async def test_thread_mirrors_todo_list_oldest_first(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    seen = await api.get("/v1/todo", headers=await on_the_phone(maya))
    assert seen.status_code == 200, seen.text[:200]
    cards = seen.json()["cards"]
    t = await _thread(api, maya)
    assert sorted(i["id"] for i in t["open"]) == sorted(c["id"] for c in cards)
    assert t["count"] == seen.json()["badge"]
    assert t["done"] == []
    assert t["history"] == {"days": 30, "limit": 50}
    assert [i["at"] for i in t["open"]] == sorted(i["at"] for i in t["open"])
    for item in t["open"]:
        assert sorted(item.keys()) == sorted(
            [
                "actions",
                "allowed",
                "amount",
                "at",
                "completedAt",
                "context",
                "days",
                "detail",
                "dueAt",
                "dueKind",
                "dueSoon",
                "group",
                "id",
                "kind",
                "manual",
                "outcome",
                "path",
                "pending",
                "people",
                "sessionKind",
                "state",
                "timeZone",
                "title",
                "titleMain",
            ]
            + (["invite"] if item["kind"] == "invite" else [])
            + (["held", "payee"] if item["kind"] == "pay" else [])
        )
        assert item["state"] == "open" and item["manual"] is False
        assert item["title"] and item["context"] and item["detail"]
        assert len(item["actions"]) <= 2
        card = next(c for c in cards if c["id"] == item["id"])
        for action in item["actions"]:
            assert action in card["actions"]
    invite = next(i for i in t["open"] if i["kind"] == "invite")
    assert invite["title"] == "Private lesson"


async def test_thread_pinned_row_counts_open(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)
    newest = sorted(t["open"], key=lambda i: i["at"])[-1]
    assert t["pinned"] == {"title": "To do", "count": t["count"], "preview": newest["title"], "at": newest["at"]}
    sam, _ = await help.player("Sam Okafor")
    assert await _thread(api, sam) == {
        "count": 0,
        "open": [],
        "done": [],
        "pinned": {"title": "To do", "count": 0, "preview": "No tasks yet", "at": None},
        "history": {"days": 30, "limit": 50},
    }


async def test_thread_is_account_scoped(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)
    sam, _ = await help.player("Sam Okafor")
    assert refusal(await api.get(f"/v1/todo/items/{t['open'][0]['id']}", headers=await on_the_phone(sam)))[0:2] == (404, "not_found")
    assert await _item(api, maya, t["open"][0]["id"]) == t["open"][0]


async def _done_rows(person: dict) -> list[dict]:
    return await _db.db.query("SELECT item_id AS id, outcome, command FROM todo_done WHERE user_id = $1 ORDER BY item_id", [person["userId"]])


async def test_decline_moves_invite_to_done(api: httpx.AsyncClient) -> None:
    _, maya, _priv = await _world(api)
    before = await _thread(api, maya)
    invite = next(i for i in before["open"] if i["kind"] == "invite")
    next(a for a in invite["actions"] if a["key"] == "decline")
    done = await api.post(f"/v1/bookings/{invite['id'].replace('invite:', '')}/decline-invite", headers=await on_the_phone(maya), json={})
    assert done.status_code == 200, done.text[:200]
    after = await _thread(api, maya)
    assert invite["id"] not in [i["id"] for i in after["open"]]
    assert after["count"] == before["count"] - 1
    assert len(after["done"]) == 1
    assert after["done"][0]["id"] == invite["id"] and after["done"][0]["state"] == "done"
    assert after["done"][0]["outcome"] == "Declined the invite from Alex"
    assert after["done"][0]["actions"] == [] and after["done"][0]["pending"] is None and after["done"][0]["manual"] is False
    assert after["done"][0]["completedAt"] is not None
    assert after["pinned"]["count"] == after["count"]
    assert await _item(api, maya, invite["id"]) == after["done"][0]
    assert await _done_rows(maya) == [{"id": invite["id"], "outcome": "Declined the invite from Alex", "command": "bookings.declineInvite"}]


async def test_accept_invite_and_approve_join_record_done(api: httpx.AsyncClient) -> None:
    teacher, maya, _ = await _world(api)
    invite = next(i for i in (await _thread(api, maya))["open"] if i["kind"] == "invite")
    accept = await api.post(
        f"/v1/bookings/{invite['id'].replace('invite:', '')}/accept-invite", headers=await on_the_phone(maya), json={"allInSeries": False, "method": "cash"}
    )
    assert accept.status_code == 200, accept.text[:200]
    assert [(i["id"], i["outcome"]) for i in (await _thread(api, maya))["done"]] == [(invite["id"], "Accepted the lesson with Alex")]
    kai, _ = await help.player("Kai Ito")
    gated = await help.series(teacher, title="Winter hitting", capacity=4, priceCents=0, methods=[], startDate=world.in_days(9), levelTiers=["advanced"])
    await help.book(api, kai, gated)
    coach_thread = await _thread(api, teacher)
    request = next(i for i in coach_thread["open"] if i["kind"] == "join_request")
    assert request["title"] == "Kai Ito asked to join Winter hitting"
    assert [a["key"] for a in request["actions"]] == ["accept", "add_to_waitlist", "decline"]
    primary = next(a for a in request["actions"] if a["style"] == "primary")
    ask = primary["request"]
    approve = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert approve.status_code in (200, 201), approve.text[:200]
    done = await _thread(api, teacher)
    assert sorted((i["id"], i["outcome"]) for i in done["done"]) == sorted([(request["id"], "Let Kai in"), (invite["id"], "Maya accepted")])
    assert request["id"] not in [i["id"] for i in done["open"]]


async def test_no_done_invented_for_gone_or_failed(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)
    invite = next(i for i in t["open"] if i["kind"] == "invite")
    sam, _ = await help.player("Sam Okafor")
    denied = await api.post(f"/v1/bookings/{invite['id'].replace('invite:', '')}/decline-invite", headers=await on_the_phone(sam), json={})
    assert denied.status_code >= 400, denied.text[:200]
    assert await _done_rows(maya) == []
    assert await _done_rows(sam) == []
    await _db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [invite["id"].replace("invite:", "")])
    gone = await _thread(api, maya)
    assert invite["id"] not in [i["id"] for i in gone["open"]]
    assert gone["done"] == []
    assert await _done_rows(maya) == []


async def test_done_keeps_30_days_50_items(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)

    async def insert(item_id: str, days: int) -> None:
        await _db.db.query(
            "INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command, completed_at) VALUES "
            "($1, $2, 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'declineInvite', now() - make_interval(days => $3::int))",
            [maya["userId"], item_id, days],
        )

    await insert("invite:old", 31)
    for n in range(52):
        await insert(f"invite:recent{n}", 1)
    await insert(t["open"][0]["id"], 0)
    after = await _thread(api, maya)
    assert len(after["done"]) == 50
    assert "invite:old" not in [i["id"] for i in after["done"]]
    assert t["open"][0]["id"] not in [i["id"] for i in after["done"]]
    assert all(i["state"] == "done" for i in after["done"])


async def _session_badges(api: httpx.AsyncClient, person: dict) -> dict:
    me = await api.get("/v1/auth/session", headers=await on_the_phone(person))
    assert me.status_code == 200, me.text[:200]
    body = me.json()
    return {"tabs": {t["key"]: t["badge"] for t in body["tabs"]}, "chatBadge": body["chatBadge"], "iconCount": body["iconCount"]}


async def test_chat_badge_is_unread_plus_open_todo(api: httpx.AsyncClient) -> None:
    teacher, maya, _ = await _world(api)
    start = await api.post("/v1/threads", headers=await on_the_phone(maya), json={"providerId": teacher["providerId"]})
    assert start.status_code in (200, 201), start.text[:200]
    thread_id = start.json()["threadId"]
    sent = await api.post(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(teacher), json={"body": "See you Saturday"})
    assert sent.status_code in (200, 201), sent.text[:200]
    t = await _thread(api, maya)
    first = await _session_badges(api, maya)
    assert first["tabs"]["calendar"] is None
    assert first["chatBadge"] == {"unread": 4, "todo": t["count"], "total": 4 + t["count"]}
    assert first["tabs"]["chat"] == first["chatBadge"]["total"]
    assert first["iconCount"] == first["chatBadge"]["total"]
    assert t["pinned"]["count"] == first["chatBadge"]["todo"]

    async def unread_of() -> int:
        threads = await api.get("/v1/threads", headers=await on_the_phone(maya))
        assert threads.status_code == 200, threads.text[:200]
        return next(x for x in threads.json()["items"] if x["id"] == thread_id)["unread"]

    assert await unread_of() == 4
    invite = next(i for i in t["open"] if i["kind"] == "invite")
    declined = await api.post(f"/v1/bookings/{invite['id'].replace('invite:', '')}/decline-invite", headers=await on_the_phone(maya), json={})
    assert declined.status_code == 200, declined.text[:200]
    second = await _session_badges(api, maya)
    assert second["chatBadge"] == {"unread": 5, "todo": t["count"] - 1, "total": t["count"] + 4}
    assert second["iconCount"] == second["chatBadge"]["total"]
    assert await unread_of() == 5
    read = await api.put(f"/v1/threads/{thread_id}/read-position", headers=await on_the_phone(maya), json={"throughMessageId": sent.json()["id"]})
    assert read.status_code in (200, 204), read.text[:200]
    third = await _session_badges(api, maya)
    assert third["chatBadge"] == {"unread": 1, "todo": t["count"] - 1, "total": t["count"]}
    assert third["tabs"]["chat"] == t["count"]


async def test_empty_session_has_null_badges(api: httpx.AsyncClient) -> None:
    sam, _ = await help.player("Sam Okafor")
    badges = await _session_badges(api, sam)
    assert list(badges["tabs"].values()) == [None, None, None, None]
    assert badges["chatBadge"] == {"unread": 0, "todo": 0, "total": 0}
    assert badges["iconCount"] == 0
    seen = await api.get("/v1/todo", headers=await on_the_phone(sam))
    assert seen.json() == {"badge": 0, "cards": []}


async def _claim_world(api: httpx.AsyncClient) -> tuple[dict, dict, str]:
    teacher, headers = await _coach(api)
    saved = await api.patch("/v1/coach/pay-methods", headers=headers, json={"zelleContact": "alex@example.com"})
    assert saved.status_code == 200, saved.text[:200]
    dave, _ = await help.player("Dave Kim")
    [noah] = await help.kids(dave, ("Noah Kim",))
    lesson = await help.series(
        teacher,
        title="Private lesson",
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["venmo", "zelle", "cash"],
        audience="all",
        startDate=world.in_days(4),
    )
    made = await help.book(api, dave, lesson, playerIds=[noah["id"]], method="venmo")
    bid = made["bookings"][0]["id"]
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(dave), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    await help.started(lesson)
    return teacher, dave, bid


async def test_claim_yes_and_remind_complete_through_thread(api: httpx.AsyncClient) -> None:
    teacher, _dave, _ = await _claim_world(api)
    first = next(i for i in (await _thread(api, teacher))["open"] if i["kind"] == "claim")
    assert first["title"] == "Check Dave’s $90 Venmo"
    assert [a["key"] for a in first["actions"]] == ["yes", "remind"]
    assert first["pending"] is None
    remind = next(a for a in first["actions"] if a["key"] == "remind")
    ask = remind["request"]
    sent = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert sent.status_code in (200, 201, 204), sent.text[:200]
    reminded = next(i for i in (await _thread(api, teacher))["open"] if i["id"] == first["id"])
    assert reminded["pending"] == "Reminder sent to Dave · still waiting"
    assert [a["key"] for a in reminded["actions"]] == ["yes"]
    assert (await _thread(api, teacher))["done"] == []
    assert await _done_rows(teacher) == []
    yes = next(a for a in reminded["actions"] if a["key"] == "yes")
    ask = yes["request"]
    got = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert got.status_code in (200, 201, 204), got.text[:200]
    after = await _thread(api, teacher)
    assert first["id"] not in [i["id"] for i in after["open"]]
    assert [(i["id"], i["outcome"]) for i in after["done"]] == [(first["id"], "Confirmed $90 from Dave")]
    assert after["pinned"]["count"] == 0
    assert after["pinned"]["preview"] == "Done · Confirmed $90 from Dave"


async def _attendance_world(api: httpx.AsyncClient) -> tuple[dict, str]:
    teacher, _ = await _coach(api)
    dave, _ = await help.player("Dave Kim")
    [noah] = await help.kids(dave, ("Noah Kim",))
    lesson = await help.series(
        teacher, title="Junior lesson", kind="private", capacity=1, priceCents=9000, methods=["cash"], audience="all", startDate=world.in_days(2)
    )
    await help.book(api, dave, lesson, playerIds=[noah["id"]], method="cash")
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [lesson])
    return teacher, lesson


async def test_per_person_attendance_save_records_done(api: httpx.AsyncClient) -> None:
    teacher, _lesson = await _attendance_world(api)
    card = next(i for i in (await _thread(api, teacher))["open"] if i["kind"] == "attendance")
    [bid] = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1", [card["id"].replace("attendance:", "")])
    coach = await on_the_phone(teacher)
    first = await api.put(f"/v1/coach/bookings/{bid['id']}/attendance", headers=coach, json={"outcome": "attended"})
    assert first.status_code == 200, first.text[:200]
    second = await api.put(f"/v1/coach/bookings/{bid['id']}/attendance", headers=coach, json={"outcome": "attended"})
    assert second.status_code == 200, second.text[:200]
    assert await _done_rows(teacher) == [{"id": card["id"], "outcome": "Saved attendance · everyone came", "command": "attendance.marked"}]


async def test_everyone_came_records_once(api: httpx.AsyncClient) -> None:
    teacher, _lesson = await _attendance_world(api)
    card = next(i for i in (await _thread(api, teacher))["open"] if i["kind"] == "attendance")
    run_all = next(a for a in card["actions"] if a["key"] == "all")
    ask = run_all["request"]
    done = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert done.status_code in (200, 201), done.text[:200]
    assert await _done_rows(teacher) == [{"id": card["id"], "outcome": "Saved attendance · everyone came", "command": "attendance.everyoneCame"}]
    [stamp] = await _db.db.query("SELECT completed_at AS at FROM todo_done WHERE user_id = $1", [teacher["userId"]])
    again = await api.post(f"/v1/coach/sessions/{card['id'].replace('attendance:', '')}/everyone-came", headers=await on_the_phone(teacher), json={})
    assert again.status_code in (200, 201), again.text[:200]
    [kept] = await _db.db.query("SELECT completed_at AS at FROM todo_done WHERE user_id = $1", [teacher["userId"]])
    assert kept["at"] == stamp["at"]


async def test_done_shows_capped_but_deletes_nothing(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)

    async def insert(item_id: str, days: int) -> None:
        await _db.db.query(
            "INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command, completed_at) VALUES "
            "($1, $2, 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'declineInvite', now() - make_interval(days => $3::int))",
            [maya["userId"], item_id, days],
        )

    await insert("invite:stale", 40)
    await insert("invite:fresh", 2)
    invite = next(i for i in t["open"] if i["kind"] == "invite")
    declined = await api.post(f"/v1/bookings/{invite['id'].replace('invite:', '')}/decline-invite", headers=await on_the_phone(maya), json={})
    assert declined.status_code == 200, declined.text[:200]
    rows = await _db.db.query("SELECT item_id AS id FROM todo_done WHERE user_id = $1 ORDER BY item_id", [maya["userId"]])
    assert sorted(r["id"] for r in rows) == sorted(["invite:fresh", "invite:stale", invite["id"]])
    assert sorted(i["id"] for i in (await _thread(api, maya))["done"]) == sorted(["invite:fresh", invite["id"]])


async def test_account_deletion_removes_done_history(api: httpx.AsyncClient) -> None:
    ola, _ = await help.player("Ola Rows")
    await _db.db.query(
        "INSERT INTO todo_done (user_id, item_id, kind, title, context, detail, path, at, outcome, command) VALUES "
        "($1, 'invite:x', 'invite', 'T', 'C', 'D', '/b/x', now(), 'Declined', 'declineInvite')",
        [ola["userId"]],
    )
    gone = await delete_account(api, await on_the_phone(ola))
    assert gone.status_code in (200, 201, 204), gone.text[:200]
    assert await _db.db.query("SELECT 1 FROM todo_done WHERE user_id = $1", [ola["userId"]]) == []


async def test_thread_refuses_unfinished_accounts(api: httpx.AsyncClient) -> None:
    _, maya, _ = await _world(api)
    t = await _thread(api, maya)
    newbie = await world.player("Nico Newbie")
    await _db.db.query("UPDATE users SET onboarded_at = NULL WHERE id = $1", [newbie["userId"]])
    assert refusal(await api.get("/v1/todo/thread", headers=await on_the_phone(newbie)))[2] == "setup_required"
    assert refusal(await api.get(f"/v1/todo/items/{t['open'][0]['id']}", headers=await on_the_phone(newbie)))[2] == "setup_required"


async def test_watch_deadline_passes_fast_jobs(api: httpx.AsyncClient) -> None:
    async def value() -> int:
        return 7

    async def down() -> int:
        raise RuntimeError("down")

    assert await with_deadline(value(), 50) == 7
    assert await with_deadline(down(), 50) is None
    seen = await bounded_tx(1000, lambda t, live: _timeouts(t))
    assert seen == {"statement": "750ms", "lock": "250ms"}


async def _timeouts(t) -> dict:
    statement = await t.query("SHOW statement_timeout")
    lock = await t.query("SHOW lock_timeout")
    return {"statement": statement[0]["statement_timeout"], "lock": lock[0]["lock_timeout"]}
