import time
from collections.abc import AsyncIterator
from datetime import date, timedelta

import httpx
import pytest
import pytest_asyncio

from app.core import db
from app.core.errors import AppError
from app.core.log import on_logged
from app.domains.events.service import day_move as day_move_svc
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, signup


def _single_connection() -> bool:
    pool = getattr(db.current(), "_pool", None)
    return getattr(pool, "max_size", 0) == 1


async def _asked(api: httpx.AsyncClient, url: str, **kwargs: object) -> httpx.Response:
    started = time.monotonic()
    answer = await api.post(url, **kwargs)
    if _single_connection():
        assert time.monotonic() - started < 5
    return answer


@pytest_asyncio.fixture(autouse=True)
async def _no_swallowed_alias_failure(database: db.Db) -> AsyncIterator[None]:
    single = _single_connection()
    heard: list[str] = []
    on_logged("day_move_pool_one", lambda level, event: heard.append(event))
    yield
    if single:
        assert "chat.alias_settle_failed" not in heard


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    del api
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], title: str, start: str, end: str) -> dict:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": title,
            "audience": "all",
            "capacity": 6,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 30, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 5000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    return (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()


async def test_day_overlap_refused_and_clear_time_passes(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    detail = await _camp(api, coach_headers, "Winter Junior Camp", start, end)
    assert len(detail["days"]) == 3
    first, second = detail["days"][0], detail["days"][1]
    with pytest.raises(AppError) as refused:
        await day_move_svc.refuse_day_overlap(database, detail["event"]["id"], first["id"], second["startsAt"], second["endsAt"])
    assert refused.value.details.get("reason") == "same_camp_overlap"
    await day_move_svc.refuse_day_overlap(database, detail["event"]["id"], first["id"], second["endsAt"], second["endsAt"])


async def test_coach_clash_days_lists_other_camp(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    one = await _camp(api, coach_headers, "Camp One", start, end)
    two = await _camp(api, coach_headers, "Camp Two", start, end)
    [provider] = await db.db.query("SELECT creator_provider_id AS id FROM events WHERE id = $1", [one["event"]["id"]])
    [tz] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [one["event"]["id"]])
    clashes = await day_move_svc.clash_days(database, provider["id"], one["event"]["id"], two["days"][0]["startsAt"], two["days"][0]["endsAt"], tz["timezone"])
    assert [c["title"] for c in clashes] == ["Camp Two · up to 6 players"]


async def _signed_up(api: httpx.AsyncClient, coach_headers: dict[str, str], event_id: str, option_id: str, name: str) -> tuple[dict[str, str], str, str]:
    from tests.stories.conftest import onboard_player

    headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [player] = await db.db.query(
        "SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [(await api.get("/v1/players", headers=headers)).json()["items"][0]["userId"]]
    )
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(headers), json={"optionId": option_id, "playerId": player["id"], "photoConsent": True}
    )
    assert made.status_code in (200, 201), made.text[:300]
    reg_id = made.json()["registration"]["id"]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach_headers), json={})
    assert paid.status_code == 200, paid.text[:200]
    return headers, player["id"], reg_id


async def _camp_with_regs(api: httpx.AsyncClient) -> tuple[dict[str, str], dict, dict[str, str], str, dict[str, str], str]:
    import datetime

    coach_headers = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (datetime.date.today() + datetime.timedelta(days=2)).isoformat()
    end = (datetime.date.today() + datetime.timedelta(days=4)).isoformat()
    detail = await _camp(api, coach_headers, "Winter Junior Camp", start, end)
    option_id = detail["options"][0]["id"]
    event_id = detail["event"]["id"]
    maya_headers, maya_player, _ = await _signed_up(api, coach_headers, event_id, option_id, "Maya Chen")
    sam_headers, sam_player, _ = await _signed_up(api, coach_headers, event_id, option_id, "Sam Okafor")
    return coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player


async def test_day_ask_yes_moves_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    import datetime

    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    preview = glimpse.json()
    assert preview["booked"] == {"families": 2, "players": 2, "names": ["Maya", "Sam"], "countAs": "players"}
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": preview["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    assert asked.json()["card"]["dates"][0]["dayId"] == day_id
    assert asked.json()["card"]["dates"][0]["bookings"][0]["back"]["totalCents"] > 0
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=maya_headers)).json()
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(maya_headers),
        json={"version": seen["version"], "answers": [{"playerId": maya_player, "choice": "yes"}]},
    )
    assert yes.status_code == 200, yes.text[:400]
    assert yes.json()["card"]["state"] == "open"
    seen_sam = (await api.get(f"/v1/move-requests/{change_id}", headers=sam_headers)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(sam_headers),
        json={"version": seen_sam["version"], "answers": [{"playerId": sam_player, "choice": "yes"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    [day] = await db.db.query("SELECT starts_at FROM event_days WHERE id = $1", [day_id])
    assert "15:00" in str(day["starts_at"].astimezone(__import__("zoneinfo").ZoneInfo("America/Los_Angeles")).strftime("%H:%M"))


async def test_day_place_moves_only_that_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player = await _camp_with_regs(api)
    event_id, day_id, other_id = detail["event"]["id"], detail["days"][0]["id"], detail["days"][1]["id"]
    wish = {"place": {"text": "Riverside Court 3"}}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert glimpse.json()["dates"][0]["new"]["place"] == "Riverside Court 3"
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=maya_headers)).json()
    await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(maya_headers),
        json={"version": seen["version"], "answers": [{"playerId": maya_player, "choice": "yes"}]},
    )
    seen_sam = (await api.get(f"/v1/move-requests/{change_id}", headers=sam_headers)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(sam_headers),
        json={"version": seen_sam["version"], "answers": [{"playerId": sam_player, "choice": "yes"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["movedDates"][0]["place"] == "Riverside Court 3"
    [day] = await db.db.query("SELECT location_name, court_id FROM event_days WHERE id = $1", [day_id])
    assert (day["location_name"], day["court_id"]) == ("Riverside Court 3", None)
    [other] = await db.db.query("SELECT location_name, court_id FROM event_days WHERE id = $1", [other_id])
    assert (other["location_name"], other["court_id"]) == (None, None)
    [shown] = await db.db.query(
        "SELECT COALESCE(dc.name, d.location_name, c.name, e.location_name) AS place FROM event_days d "
        "JOIN events e ON e.id = d.event_id LEFT JOIN courts c ON c.id = e.court_id LEFT JOIN courts dc ON dc.id = d.court_id WHERE d.id = $1",
        [day_id],
    )
    assert shown["place"] == "Riverside Court 3"


async def test_day_ask_no_takes_off_with_money_back(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=maya_headers)).json()
    await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(maya_headers),
        json={"version": seen["version"], "answers": [{"playerId": maya_player, "choice": "yes"}]},
    )
    seen_sam = (await api.get(f"/v1/move-requests/{change_id}", headers=sam_headers)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(sam_headers),
        json={"version": seen_sam["version"], "answers": [{"playerId": sam_player, "choice": "no"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    [reg] = await db.db.query("SELECT day_ids, move_off_change_id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, sam_player])
    assert day_id not in (reg["day_ids"] or []) and reg["move_off_change_id"] == change_id
    [answer] = await db.db.query("SELECT back_total_cents FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, sam_player])
    assert answer["back_total_cents"] > 0


async def test_day_move_now_then_cant_comes_off(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, maya_headers, maya_player, _, _ = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    moved = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-now",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert moved.status_code == 201, moved.text[:400]
    assert moved.json()["card"]["state"] == "applied"
    change_id = moved.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=maya_headers)).json()
    off = await api.post(
        f"/v1/move-requests/{change_id}/cant-make-it", headers=keyed(maya_headers), json={"version": seen["version"], "playerIds": [maya_player]}
    )
    assert off.status_code == 200, off.text[:400]
    [answer] = await db.db.query("SELECT answer, back_total_cents FROM move_answers WHERE change_id = $1 AND player_id = $2", [change_id, maya_player])
    assert answer["answer"] == "cant" and answer["back_total_cents"] > 0
    [reg] = await db.db.query("SELECT day_ids FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, maya_player])
    assert day_id not in (reg["day_ids"] or [])


async def test_open_day_ask_blocks_overlapping_move(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, _, _, _, _ = await _camp_with_regs(api)
    event_id = detail["event"]["id"]
    first_id, second_id = detail["days"][0]["id"], detail["days"][1]["id"]
    target = (datetime.date.today() + datetime.timedelta(days=9)).isoformat()
    glimpse = await api.post(
        f"/v1/host/events/{event_id}/days/{first_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": target, "startTime": "09:00", "endTime": "12:00"}},
    )
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{first_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"date": target, "startTime": "09:00", "endTime": "12:00"}, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    blocked = await api.post(
        f"/v1/host/events/{event_id}/days/{second_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": target, "startTime": "11:00", "endTime": "13:00"}},
    )
    assert blocked.status_code == 200, blocked.text[:300]
    assert (blocked.json()["refusal"] or {}).get("reason") == "day_ask_open"


async def test_day_overlap_refusal_names_camp_and_time(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, _, _, _, _ = await _camp_with_regs(api)
    event_id = detail["event"]["id"]
    day_id = detail["days"][0]["id"]
    clash = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": detail["days"][1]["date"], "startTime": "10:00", "endTime": "11:00"}},
    )
    assert clash.status_code == 200, clash.text[:300]
    refusal = clash.json()["refusal"] or {}
    assert refusal.get("reason") == "same_camp_overlap"
    assert refusal.get("title") == "Winter Junior Camp"
    assert refusal.get("startsAt") and refusal.get("endsAt")
    late = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "22:00", "endTime": "23:00"}},
    )
    assert late.status_code == 200, late.text[:300]
    assert (late.json()["refusal"] or {}).get("reason") in (None, "ends_after_midnight")
    past = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "23:00", "endTime": "01:00"}},
    )
    assert past.status_code == 200, past.text[:300]
    assert (past.json()["refusal"] or {}).get("reason") == "ends_after_midnight"


async def test_299_same_date_second_session_moves(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player = await _camp_with_regs(api)
    event_id = detail["event"]["id"]
    day_id = detail["days"][0]["id"]
    target_date = detail["days"][2]["date"]
    clash = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": target_date, "startTime": "10:00", "endTime": "11:00"}},
    )
    assert clash.status_code == 200, clash.text[:300]
    assert clash.json()["refusal"]["reason"] == "same_camp_overlap"
    free = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": target_date, "startTime": "15:00", "endTime": "18:00"}},
    )
    assert free.status_code == 200, free.text[:300]
    preview = free.json()
    assert preview["refusal"] is None
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": {"date": target_date, "startTime": "15:00", "endTime": "18:00"}, "version": preview["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=maya_headers)).json()
    yes = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(maya_headers),
        json={"version": seen["version"], "answers": [{"playerId": maya_player, "choice": "yes"}]},
    )
    assert yes.status_code == 200, yes.text[:400]
    seen_sam = (await api.get(f"/v1/move-requests/{change_id}", headers=sam_headers)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(sam_headers),
        json={"version": seen_sam["version"], "answers": [{"playerId": sam_player, "choice": "yes"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 AND date = $2 AND status = 'scheduled'", [event_id, target_date])
    assert len(rows) == 2


async def test_day_second_open_ask_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, *_ = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    preview = (await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})).json()
    first_id = (
        await _asked(
            api,
            f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
            headers=keyed(coach_headers),
            json={"wish": wish, "version": preview["version"], "reasonKey": "weather"},
        )
    ).json()["card"]["changeId"]
    again = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": preview["version"], "reasonKey": "weather"},
    )
    assert again.status_code == 409, again.text[:400]
    assert again.json()["error"]["details"]["reason"] == "request_open"
    assert again.json()["error"]["details"]["card"]["changeId"] == first_id
    replaced = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": preview["version"], "reasonKey": "weather", "supersedes": first_id},
    )
    assert replaced.status_code == 201, replaced.text[:400]


async def test_day_expired_open_ask_no_longer_blocks(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers, detail, *_ = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    preview = (await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})).json()
    first_id = (
        await _asked(
            api,
            f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
            headers=keyed(coach_headers),
            json={"wish": wish, "version": preview["version"], "reasonKey": "weather"},
        )
    ).json()["card"]["changeId"]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 minute' WHERE id = $1", [first_id])
    again = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": preview["version"], "reasonKey": "weather"},
    )
    assert again.status_code == 201, again.text[:400]
    [old] = await db.db.query("SELECT state, end_reason FROM move_changes WHERE id = $1", [first_id])
    assert (old["state"], old["end_reason"]) == ("ended", "expired")


async def test_moved_day_marks_moved_from_and_labels(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    from app.domains.events.service import day_moved as day_moved_svc

    coach_headers, detail, maya_headers, maya_player, sam_headers, sam_player = await _camp_with_regs(api)
    event_id, day_id, other_id = detail["event"]["id"], detail["days"][0]["id"], detail["days"][1]["id"]
    option_id = detail["options"][0]["id"]
    old_start = detail["days"][0]["startsAt"]
    [maya_reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, maya_player])
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    change_id = asked.json()["card"]["changeId"]
    for headers, player in ((maya_headers, maya_player), (sam_headers, sam_player)):
        seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
        done = await api.post(
            f"/v1/move-requests/{change_id}/answers",
            headers=keyed(headers),
            json={"version": seen["version"], "answers": [{"playerId": player, "choice": "yes"}]},
        )
        assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    info = await day_moved_svc.day_move_info(database, day_id)
    assert info["movedByCoach"] is True
    assert (await day_moved_svc.day_move_info(database, day_id, maya_reg["id"]))["movedByCoach"] is False
    assert info["movedFrom"] is not None
    from app.domains.bookings.service.records import as_dt

    assert info["movedFrom"]["startsAt"] == as_dt(old_start)
    fresh = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    moved_day = next(d for d in fresh["days"] if d["id"] == day_id)
    assert moved_day["movedByCoach"] is True
    assert moved_day["movedFrom"]["place"] == "Central Park Courts"
    leo_headers, leo_player, late_reg = await _signed_up(api, coach_headers, event_id, option_id, "Leo Park")
    late = await day_moved_svc.day_move_info(database, day_id, late_reg)
    assert late["movedByCoach"] is False
    assert late["movedFrom"] is not None
    same = {"date": wish["date"], "startTime": "09:00", "endTime": "12:00"}
    glimpse2 = await api.post(f"/v1/host/events/{event_id}/days/{other_id}/move-preview", headers=coach_headers, json={"wish": same})
    assert glimpse2.status_code == 200, glimpse2.text[:300]
    asked2 = await api.post(
        f"/v1/host/events/{event_id}/days/{other_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": same, "version": glimpse2.json()["version"], "reasonKey": "weather"},
    )
    assert asked2.status_code == 201, asked2.text[:400]
    change2 = asked2.json()["card"]["changeId"]
    for headers, player in ((maya_headers, maya_player), (sam_headers, sam_player), (leo_headers, leo_player)):
        seen = (await api.get(f"/v1/move-requests/{change2}", headers=headers)).json()
        done = await api.post(
            f"/v1/move-requests/{change2}/answers",
            headers=keyed(headers),
            json={"version": seen["version"], "answers": [{"playerId": player, "choice": "yes"}]},
        )
        assert done.status_code == 200, done.text[:400]
    both = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    labels = {d["id"]: d["sessionLabel"] for d in both["days"] if d["date"] == wish["date"]}
    assert labels == {day_id: "3 PM", other_id: "9 AM"}, labels


async def test_day_move_onto_class_asks_clash(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (date.today() + timedelta(days=2)).isoformat()
    end = (date.today() + timedelta(days=4)).isoformat()
    detail = await _camp(api, coach_headers, "Winter Junior Camp", start, end)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    target = detail["days"][2]["date"]
    [coach] = await db.db.query("SELECT creator_provider_id AS p FROM events WHERE id = $1", [event_id])
    [user] = await db.db.query("SELECT user_id AS u FROM providers WHERE id = $1", [coach["p"]])
    from tests import world as _world

    await _world.lesson({"providerId": coach["p"], "userId": user["u"]}, title="3.5 Doubles Clinic", startDate=target, startTime="15:00", durationMinutes=180)
    glimpse = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-preview",
        headers=coach_headers,
        json={"wish": {"date": target, "startTime": "15:00", "endTime": "18:00"}},
    )
    assert glimpse.status_code == 200, glimpse.text[:300]
    assert glimpse.json()["refusal"] is None
    assert [c["title"] for c in glimpse.json()["clashes"]] == ["3.5 Doubles Clinic · up to 2 players"]
    from tests.stories.conftest import keyed as _keyed

    blocked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=_keyed(coach_headers),
        json={
            "wish": {"date": target, "startTime": "15:00", "endTime": "18:00"},
            "version": glimpse.json()["version"],
            "reasonKey": "weather",
        },
    )
    assert blocked.status_code == 409 and blocked.json()["error"]["details"]["reason"] == "clash", blocked.text[:300]
    allowed = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=_keyed(coach_headers),
        json={
            "wish": {"date": target, "startTime": "15:00", "endTime": "18:00"},
            "version": glimpse.json()["version"],
            "reasonKey": "weather",
            "allowOverlap": True,
        },
    )
    assert allowed.status_code == 200 and allowed.json()["movedDates"], allowed.text[:400]


async def test_hosted_event_day_carries_its_open_move_request(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, detail, _, _, _, _ = await _camp_with_regs(api)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    assert all("moveRequest" not in d for d in detail["days"])
    import datetime

    wish = {"date": (datetime.date.today() + datetime.timedelta(days=9)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach_headers, json={"wish": wish})
    assert glimpse.status_code == 200, glimpse.text[:300]
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    seen = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    [moved] = [d for d in seen["days"] if d["id"] == day_id]
    assert moved["moveRequest"] is not None and moved["moveRequest"]["changeId"] == asked.json()["card"]["changeId"]
    assert all("moveRequest" not in d for d in seen["days"] if d["id"] != day_id)


async def test_281_move_no_refunds_card_right_away(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime
    import re

    coach_actor = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    coach_headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    start = (datetime.date.today() + datetime.timedelta(days=9)).isoformat()
    end = (datetime.date.today() + datetime.timedelta(days=11)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 6,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 30, "lateRefundPct": 0},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    option_id = created.json()["options"][0]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    parent = await world.player("Dave Parent")
    leo = await world.junior(parent, "Leo Camp", 2017)
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"optionId": option_id, "playerId": mine["id"], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment_id = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment_id})
    assert paid.is_success, paid.text[:300]
    leo_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"optionId": option_id, "playerId": leo["id"], "photoConsent": True, "method": "card"},
    )
    assert leo_made.status_code == 201, leo_made.text[:300]
    leo_paid = await api.post("/api/dev/simulate", json={"action": "checkout", "id": re.search(r"id=(pay_[0-9a-f]+)", leo_made.json()["checkoutUrl"]).group(1)})
    assert leo_paid.is_success, leo_paid.text[:300]
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY date LIMIT 1", [event_id])
    wish = {"date": (datetime.date.today() + datetime.timedelta(days=20)).isoformat(), "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{day['id']}/move-preview", headers=coach_headers, json={"wish": wish})
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{day['id']}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    good = await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=keyed(phone), json={"version": seen["version"], "answers": [{"playerId": leo["id"], "choice": "yes"}]}
    )
    assert good.status_code == 200, good.text[:400]
    seen2 = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(phone),
        json={"version": seen2["version"], "answers": [{"playerId": mine["id"], "choice": "no"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    [back] = await db.db.query("SELECT refund_requested_cents AS req FROM payments WHERE id = $1", [payment_id])
    assert back["req"] > 0
    [row] = await db.db.query("SELECT amount_cents AS amount, day_id AS day FROM payment_refunds WHERE payment_id = $1", [payment_id])
    assert row["amount"] == back["req"]
    assert row["day"] == day["id"]


async def test_day_two_sessions_same_date_sort_by_time(api: httpx.AsyncClient, database: db.Db) -> None:
    import datetime

    coach_headers = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=coach_headers, json={"venmoHandle": "alex-tennis", "takesCash": True})
    start = (datetime.date.today() + datetime.timedelta(days=9)).isoformat()
    end = (datetime.date.today() + datetime.timedelta(days=10)).isoformat()
    detail = await _camp(api, coach_headers, "Winter Junior Camp", start, end)
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    headers, player_id, _ = await _signed_up(api, coach_headers, event_id, option_id, "Maya Chen")
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    assert len(days) == 2
    if days[0]["id"] > days[1]["id"]:
        first, second = days[0]["id"], days[1]["id"]
        await db.db.query("UPDATE event_days SET id = 'evd_swap_tmp' WHERE id = $1", [first])
        await db.db.query("UPDATE event_days SET id = $1 WHERE id = $2", [first, second])
        await db.db.query("UPDATE event_days SET id = $1 WHERE id = 'evd_swap_tmp'", [second])
    [early, late] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    wish = {"date": end, "startTime": "15:00", "endTime": "18:00"}
    glimpse = await api.post(f"/v1/host/events/{event_id}/days/{early['id']}/move-preview", headers=coach_headers, json={"wish": wish})
    asked = await _asked(
        api,
        f"/v1/host/events/{event_id}/days/{early['id']}/move-requests",
        headers=keyed(coach_headers),
        json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=headers)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(headers),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "yes"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied"
    host_days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert [d["id"] for d in host_days] == [late["id"], early["id"]]
    fam_days = (await api.get(f"/v1/events/{event_id}", headers=headers)).json()["days"]
    assert [d["id"] for d in fam_days] == [late["id"], early["id"]]
    [reg_id] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, player_id])
    reg_days = (await api.get(f"/v1/registrations/{reg_id['id']}", headers=headers)).json()["days"]
    assert [d["id"] for d in reg_days] == [late["id"], early["id"]]
