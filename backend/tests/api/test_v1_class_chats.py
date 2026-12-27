from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

THREADS = "/v1/threads"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _series(coach: dict, **changes: object) -> dict:
    wish = {"kind": "group", "capacity": 8, "priceCents": 0, "startTime": "18:00", "repeat_weekdays": [2], "end_date": world.in_days(30)}
    return await world.lesson(coach, **{**wish, **changes})


async def _sessions(offering_id: str) -> list[dict]:
    return await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering_id])


async def _modes(offering_id: str, mode: str, weeks: int | None) -> None:
    await db.db.query("UPDATE offerings SET chat_mode = $2, archive_after_weeks = $3 WHERE id = $1", [offering_id, mode, weeks])


async def _threads(offering_id: str) -> dict[str, str | None]:
    rows = await db.db.query("SELECT id, session_id FROM conversations WHERE kind = 'offering' AND offering_id = $1", [offering_id])
    out: dict[str, str | None] = {"series": None}
    for row in rows:
        if row["session_id"] is None:
            out["series"] = row["id"]
        else:
            out[row["session_id"]] = row["id"]
    return out


async def _book(api: httpx.AsyncClient, mine: dict[str, str], session_id: str, player_id: str | None = None) -> str:
    made = await api.post(
        "/v1/bookings",
        headers=_new(mine),
        json={"sessionId": session_id, **({"playerIds": [player_id]} if player_id else {}), "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["booking"]["id"]


async def test_series_chat_and_booked_dates_only(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    maya = await world.player("Maya Class")
    other = await world.player("Other Player")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    assert len(sessions) >= 3
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    threads = await _threads(offering_id)
    assert threads["series"] is not None
    assert threads[sessions[0]["id"]] is not None
    coach_phone, maya_phone = await on_the_phone(coach), await on_the_phone(maya)
    seen = await api.get(f"{THREADS}/{threads['series']}/dates", headers=coach_phone)
    assert seen.status_code == 200, seen.text[:300]
    assert [row["sessionId"] for row in seen.json()["dates"]] == [s["id"] for s in sessions]
    assert {row["archived"] for row in seen.json()["dates"]} == {False}
    assert {row["past"] for row in seen.json()["dates"]} == {False}
    assert (seen.json()["chat"], seen.json()["archiveAfterWeeks"]) == ("dates", 2)
    assert (await api.get(f"{THREADS}/{threads['series']}/dates", headers=await on_the_phone(other))).status_code == 404
    await _book(api, maya_phone, sessions[0]["id"])
    await _book(api, maya_phone, sessions[2]["id"])
    answer = (await api.get(f"{THREADS}/{threads['series']}/dates", headers=maya_phone)).json()
    mine = answer["dates"]
    assert [row["sessionId"] for row in mine] == [sessions[0]["id"], sessions[2]["id"]]
    assert [row["threadId"] for row in mine] == [threads[sessions[0]["id"]], threads[sessions[2]["id"]]]
    assert "chat" not in answer and "archiveAfterWeeks" not in answer


async def test_cancel_removes_that_date(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    maya = await world.player("Maya Cancel")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    series = (await _threads(offering_id))["series"]
    assert series is not None
    maya_phone = await on_the_phone(maya)
    first = await _book(api, maya_phone, sessions[0]["id"])
    await _book(api, maya_phone, sessions[1]["id"])
    before = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in before] == [sessions[0]["id"], sessions[1]["id"]]
    gone = await api.post(f"/v1/bookings/{first}/cancel", headers=_new(maya_phone), json={})
    assert gone.status_code == 200, gone.text[:300]
    after = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in after] == [sessions[1]["id"]]
    coach_rows = (await api.get(f"{THREADS}/{series}/dates", headers=await on_the_phone(coach))).json()["dates"]
    assert [row["sessionId"] for row in coach_rows] == [s["id"] for s in sessions]


async def test_past_and_archived_dates(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    parent = await world.player("Pat Parent")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    junior = await world.junior(parent, "Kid Class", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    made = await _series(coach, audience="all")
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    parent_phone = await on_the_phone(parent)
    await _book(api, parent_phone, sessions[0]["id"], junior["id"])
    await _book(api, parent_phone, sessions[1]["id"], junior["id"])
    third = await _book(api, parent_phone, sessions[2]["id"], junior["id"])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    series = (await _threads(offering_id))["series"]
    assert series is not None
    from datetime import timedelta

    from app.core import clock as business_clock

    moment = business_clock.business_now()
    await db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [sessions[0]["id"], moment - timedelta(days=3), moment - timedelta(days=3) + timedelta(hours=1)],
    )
    await db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [sessions[1]["id"], moment - timedelta(days=20), moment - timedelta(days=20) + timedelta(hours=1)],
    )
    threads = await _threads(offering_id)
    coach_phone = await on_the_phone(coach)
    current = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone)).json()["dates"]
    assert [row["sessionId"] for row in current] == [s["id"] for s in sessions[2:]] + [sessions[0]["id"]]
    assert [row["past"] for row in current] == [False] * (len(sessions) - 2) + [True]
    assert sessions[1]["id"] not in [row["sessionId"] for row in current]
    old = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone, params={"archived": "true"})).json()["dates"]
    assert [row["sessionId"] for row in old] == [sessions[1]["id"]]
    assert (old[0]["archived"], old[0]["threadId"]) == (True, threads[sessions[1]["id"]])
    parent_rows = (await api.get(f"{THREADS}/{series}/dates", headers=parent_phone)).json()["dates"]
    assert [row["sessionId"] for row in parent_rows] == [sessions[2]["id"], sessions[0]["id"]]
    parent_old = (await api.get(f"{THREADS}/{series}/dates", headers=parent_phone, params={"archived": "true"})).json()["dates"]
    assert [row["sessionId"] for row in parent_old] == [sessions[1]["id"]]
    await db.db.query("UPDATE bookings SET status = 'no_show' WHERE id = $1", [third])
    absent = (await api.get(f"{THREADS}/{series}/dates", headers=parent_phone)).json()["dates"]
    assert [row["sessionId"] for row in absent] == [sessions[2]["id"], sessions[0]["id"]]
    await _modes(offering_id, "dates", None)
    back = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone)).json()["dates"]
    assert sessions[1]["id"] in [row["sessionId"] for row in back]
    assert (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone, params={"archived": "true"})).json()["dates"] == []
    await _modes(offering_id, "dates", 0)
    now_only = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone)).json()["dates"]
    assert [row["sessionId"] for row in now_only] == [s["id"] for s in sessions[2:]]


async def test_mode_switch_archives_and_restores(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode
    from app.domains.schedule.schemas import UpdateOffering

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Switch")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    maya_phone, coach_phone = await on_the_phone(maya), await on_the_phone(coach)
    await _book(api, maya_phone, sessions[0]["id"])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    threads = await _threads(offering_id)
    series = threads["series"]
    assert series is not None
    date_thread = threads[sessions[0]["id"]]
    assert date_thread is not None
    said = await api.post(f"{THREADS}/{date_thread}/messages", headers=_new(maya_phone), json={"body": "See you there"})
    assert said.status_code == 201, said.text[:300]
    done = await class_mode.apply_offering_chat(db.db, coach["providerId"], offering_id, UpdateOffering(chat="one"))
    assert done["mode"] == "one"
    single = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone)).json()["dates"]
    assert [row["sessionId"] for row in single] == [s["id"] for s in sessions]
    assert {row["archived"] for row in single} == {True}
    assert {row["threadId"] for row in single} == {None}
    kept = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone, params={"archived": "true"})).json()["dates"]
    assert [row["sessionId"] for row in kept] == [sessions[0]["id"]]
    assert kept[0]["threadId"] == date_thread
    [line] = await db.db.query("SELECT body, sender_user_id, system_kind FROM messages WHERE conversation_id = $1 AND system_kind = 'chat_mode'", [series])
    assert (line["sender_user_id"], line["system_kind"]) == (coach["userId"], "chat_mode")
    assert line["body"] == "{coach} changed this to one chat for all dates. The chats of single dates are archived."
    back = await class_mode.apply_offering_chat(db.db, coach["providerId"], offering_id, UpdateOffering(chat="dates"))
    assert back["mode"] == "dates"
    assert back["createdThreadIds"] == []
    again = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in again] == [sessions[0]["id"]]
    assert again[0]["threadId"] == date_thread
    same = await class_mode.apply_offering_chat(db.db, coach["providerId"], offering_id, UpdateOffering(chat="dates"))
    assert same == {"mode": "dates", "createdThreadIds": []}


async def test_hide_date_and_session(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    maya = await world.player("Maya Hide")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    maya_phone, coach_phone = await on_the_phone(maya), await on_the_phone(coach)
    await _book(api, maya_phone, sessions[0]["id"])
    await _book(api, maya_phone, sessions[1]["id"])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    series = (await _threads(offering_id))["series"]
    assert series is not None
    day = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"][0]["date"]
    assert (await api.put(f"{THREADS}/{series}/hidden-dates/{day}", headers=maya_phone)).status_code == 204
    hidden = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in hidden] == [sessions[1]["id"]]
    assert (await api.delete(f"{THREADS}/{series}/hidden-dates/{day}", headers=maya_phone)).status_code == 204
    assert (await api.put(f"{THREADS}/{series}/hidden-sessions/{sessions[0]['id']}", headers=maya_phone)).status_code == 204
    hidden_one = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in hidden_one] == [sessions[1]["id"]]
    assert (await api.delete(f"{THREADS}/{series}/hidden-sessions/{sessions[0]['id']}", headers=maya_phone)).status_code == 204
    assert (await api.put(f"{THREADS}/{series}/hidden-sessions/ses_nothing", headers=maya_phone)).status_code == 404
    assert (await api.put(f"{THREADS}/{series}/hidden-sessions/{sessions[0]['id']}", headers=coach_phone)).status_code == 204
    coach_rows = (await api.get(f"{THREADS}/{series}/dates", headers=coach_phone)).json()["dates"]
    assert sessions[0]["id"] not in [row["sessionId"] for row in coach_rows]
    maya_rows = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert sessions[0]["id"] in [row["sessionId"] for row in maya_rows]


async def test_blocked_pair_keeps_class_dates(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service import class_mode
    from app.domains.chat.service.threads import direct_thread

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Blocked")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    maya_phone = await on_the_phone(maya)
    await _book(api, maya_phone, sessions[0]["id"])
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    series = (await _threads(offering_id))["series"]
    assert series is not None
    direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    assert (await api.put(f"{THREADS}/{direct}/block", headers=maya_phone)).status_code == 204
    rows = (await api.get(f"{THREADS}/{series}/dates", headers=maya_phone)).json()["dates"]
    assert [row["sessionId"] for row in rows] == [sessions[0]["id"]]
    assert (await api.delete(f"{THREADS}/{direct}/block", headers=maya_phone)).status_code == 204


async def test_event_dates_carry_no_archive(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    player = await world.player("Maya Camp")
    made = await world.camp(coach)
    await world.registered(player, made)
    rows = await db.db.query("SELECT id FROM conversations WHERE kind = 'event' AND event_id = $1", [made["event"]["id"]])
    assert rows
    seen = await api.get(f"{THREADS}/{rows[0]['id']}/dates", headers=await on_the_phone(player))
    assert seen.status_code == 200, seen.text[:300]
    assert {row["archived"] for row in seen.json()["dates"]} == {False}
    assert {row["past"] for row in seen.json()["dates"]} == {False}
    assert (await api.get(f"{THREADS}/{rows[0]['id']}/dates", headers=await on_the_phone(player), params={"archived": "true"})).json() == {"dates": []}


async def test_date_chat_archived_helpers(api: httpx.AsyncClient) -> None:
    from app.core import clock
    from app.domains.chat.repo.class_mode import date_chat_archived_sql
    from app.domains.chat.service import class_mode
    from app.domains.chat.service.threads import load_convo

    coach = await world.coach()
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    threads = await _threads(offering_id)
    convo = await load_convo(db.db, threads[sessions[0]["id"]])
    assert convo is not None
    assert await class_mode.is_date_chat_archived(db.db, convo, clock.business_now()) is False
    assert await class_mode.is_date_chat_archived(db.db, await load_convo(db.db, threads["series"])) is None
    from datetime import timedelta as date_delta

    ago = clock.business_now()
    await db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [sessions[0]["id"], ago - date_delta(days=20), ago - date_delta(days=20) + date_delta(hours=1)],
    )
    assert await class_mode.is_date_chat_archived(db.db, convo, clock.business_now()) is True
    found = await db.db.query(
        f"SELECT s.id FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 AND s.status = 'scheduled'"
        f" AND {date_chat_archived_sql('s', 'o', '$2::timestamptz')}",
        [offering_id, clock.business_now()],
    )
    assert [row["id"] for row in found] == [sessions[0]["id"]]
    await _modes(offering_id, "one", 2)
    assert await class_mode.is_date_chat_archived(db.db, convo, clock.business_now()) is True


async def test_old_command_lists_coming_dates(api: httpx.AsyncClient) -> None:
    from datetime import timedelta

    from app.core import clock
    from app.core.context import Context
    from app.domains.chat.commands.messages import thread_dates_cmd
    from app.domains.chat.inputs import ThreadInput
    from app.domains.chat.service import class_mode

    coach = await world.coach()
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", 2)
    sessions = await _sessions(offering_id)
    await class_mode.handle_offering_published(db.db, {"kind": "offering.published", "offeringId": offering_id})
    series = (await _threads(offering_id))["series"]
    assert series is not None
    moment = clock.business_now()
    await db.db.query(
        "UPDATE sessions SET starts_at = $2, ends_at = $3 WHERE id = $1",
        [sessions[0]["id"], moment - timedelta(days=20), moment - timedelta(days=20) + timedelta(hours=1)],
    )
    seen = await thread_dates_cmd(Context(db.db, coach), ThreadInput(threadId=series))
    assert [row["sessionId"] for row in seen["dates"]] == [s["id"] for s in sessions[1:]]
    assert {row["archived"] for row in seen["dates"]} == {False}


async def test_offering_create_wires_chat_choice(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    made = await _series(coach, chat="dates", archive_after_weeks=4)
    offering_id = made["offering"]["id"]
    [row] = await db.db.query('SELECT chat_mode AS "mode", archive_after_weeks AS "weeks" FROM offerings WHERE id = $1', [offering_id])
    assert (row["mode"], row["weeks"]) == ("dates", 4)
    threads = await _threads(offering_id)
    assert threads["series"] is not None
    sessions = await _sessions(offering_id)
    assert [threads.get(s["id"]) is not None for s in sessions] == [True for _ in sessions]
    plain = await _series(coach, startTime="10:00")
    plain_id = plain["offering"]["id"]
    [row] = await db.db.query('SELECT chat_mode AS "mode", archive_after_weeks AS "weeks" FROM offerings WHERE id = $1', [plain_id])
    assert (row["mode"], row["weeks"]) == ("one", 2)
    threads = await _threads(plain_id)
    assert threads["series"] is not None
    assert [v for k, v in threads.items() if k != "series"] == []


async def test_offering_patch_switches_chat(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    coach_phone = await on_the_phone(coach)
    changed = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=coach_phone, json={"chat": "dates", "archiveAfterWeeks": 4})
    assert changed.status_code == 200, changed.text[:300]
    [row] = await db.db.query('SELECT chat_mode AS "mode", archive_after_weeks AS "weeks" FROM offerings WHERE id = $1', [offering_id])
    assert (row["mode"], row["weeks"]) == ("dates", 4)
    threads = await _threads(offering_id)
    assert threads["series"] is not None
    sessions = await _sessions(offering_id)
    assert threads.get(sessions[0]["id"]) is not None
    [line] = await db.db.query("SELECT body, sender_user_id FROM messages WHERE conversation_id = $1 AND system_kind = 'chat_mode'", [threads["series"]])
    assert (line["sender_user_id"], line["body"]) == (coach["userId"], "{coach} changed this to one chat per date.")
    again = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=coach_phone, json={"archiveAfterWeeks": None})
    assert again.status_code == 200, again.text[:300]
    [row] = await db.db.query('SELECT chat_mode AS "mode", archive_after_weeks AS "weeks" FROM offerings WHERE id = $1', [offering_id])
    assert (row["mode"], row["weeks"]) == ("dates", None)
    lines = await db.db.query("SELECT id FROM messages WHERE conversation_id = $1 AND system_kind = 'chat_mode'", [threads["series"]])
    assert len(lines) == 1
    bad = await api.patch(f"/v1/coach/offerings/{offering_id}", headers=coach_phone, json={"chat": "many"})
    assert bad.status_code == 422


async def test_new_series_chat_on_top(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.threads import direct_thread

    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Top")
    first = await _series(coach)
    sessions = await _sessions(first["offering"]["id"])
    await _book(api, await on_the_phone(maya), sessions[0]["id"])
    direct = await direct_thread(db.db, coach["providerId"], maya["userId"])
    said = await api.post(f"{THREADS}/{direct}/messages", headers=_new(await on_the_phone(coach)), json={"body": "Hi Maya"})
    assert said.status_code == 201, said.text[:300]
    made = await _series(coach, startTime="10:00")
    series = (await _threads(made["offering"]["id"]))["series"]
    assert series is not None
    listed = (await api.get("/v1/threads", headers=await on_the_phone(coach))).json()["items"]
    assert listed[0]["id"] == series


async def test_locations_carry_address_and_session(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    assert coach["providerId"] is not None
    maya = await world.player("Maya Places")
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await db.db.query(
        "INSERT INTO courts (id, provider_id, name, address, latitude, longitude) VALUES ($1, $2, $3, $4, $5, $6)",
        ["crt_142test", coach["providerId"], "Fremont Tennis Center", "1110 Stevenson Blvd, Fremont", 37.548, -121.988],
    )
    await db.db.query("UPDATE offerings SET court_id = $2 WHERE id = $1", [offering_id, "crt_142test"])
    sessions = await _sessions(offering_id)
    await _book(api, await on_the_phone(maya), sessions[0]["id"])
    series = (await _threads(offering_id))["series"]
    assert series is not None
    seen = (await api.get(f"{THREADS}/{series}/locations", headers=await on_the_phone(coach))).json()["locations"]
    assert seen
    [pin] = [row for row in seen if row["id"] == sessions[0]["id"]]
    assert pin["address"] == "1110 Stevenson Blvd, Fremont"
    assert pin["session"].startswith("Group lesson, ")
    assert pin["session"].endswith(", 6 PM")


async def test_backfill_series_chats_rerunnable(api: httpx.AsyncClient) -> None:
    from app.domains.chat.service.class_mode import backfill_series_chats

    coach = await world.coach()
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    series = (await _threads(offering_id))["series"]
    assert series is not None
    await db.db.query("DELETE FROM conversations WHERE id = $1", [series])
    assert await backfill_series_chats(db.db) == 1
    [row] = await db.db.query(
        "SELECT id, last_message_at AS \"lastMessageAt\" FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL",
        [offering_id],
    )
    assert row["lastMessageAt"] is None
    assert await backfill_series_chats(db.db) == 0
    assert len(await db.db.query("SELECT id FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [offering_id])) == 1


async def test_series_chat_wins_over_existing_date_chats(api: httpx.AsyncClient) -> None:
    from app.domains.chat.repo import threads as threads_repo
    from app.domains.chat.service import class_mode
    from app.domains.chat.service.starting import start_session_thread
    from app.domains.chat.service.threads import session_thread
    from app.domains.schedule.schemas import UpdateOffering

    coach = await world.coach("Alex Series")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    made = await _series(coach)
    offering_id = made["offering"]["id"]
    await _modes(offering_id, "dates", None)
    sessions = await _sessions(offering_id)
    assert len(sessions) >= 2
    first = await session_thread(
        db.db,
        {
            "providerId": coach["providerId"],
            "offeringId": offering_id,
            "id": sessions[0]["id"],
            "title": "Match Play",
            "startsAt": sessions[0]["starts_at"],
            "timezone": "America/Los_Angeles",
            "audience": "adults",
        },
    )
    second = await session_thread(
        db.db,
        {
            "providerId": coach["providerId"],
            "offeringId": offering_id,
            "id": sessions[1]["id"],
            "title": "Match Play",
            "startsAt": sessions[1]["starts_at"],
            "timezone": "America/Los_Angeles",
            "audience": "adults",
        },
    )
    assert first != second
    await db.db.query("DELETE FROM conversations WHERE kind = 'offering' AND offering_id = $1 AND session_id IS NULL", [offering_id])
    found = await db.db.query(threads_repo.group_find_sql("offering_id"), [offering_id, "offering"])
    assert {first, second} & {r["id"] for r in found} == set()
    done = await class_mode.apply_offering_chat(db.db, coach["providerId"], offering_id, UpdateOffering(chat="one"))
    assert done["mode"] == "one"
    [general] = done["createdThreadIds"]
    assert general not in (first, second)
    [row] = await db.db.query("SELECT session_id FROM conversations WHERE id = $1", [general])
    assert row["session_id"] is None
    [line] = await db.db.query("SELECT body FROM messages WHERE conversation_id = $1 AND system_kind = 'chat_mode'", [general])
    assert "one chat for all dates" in line["body"]
    assert await start_session_thread(db.db, coach, sessions[0]["id"]) == general
    assert await start_session_thread(db.db, coach, sessions[1]["id"]) == general
