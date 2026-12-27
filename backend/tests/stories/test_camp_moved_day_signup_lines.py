import datetime
from uuid import uuid4

import httpx

from app.core import db
from app.shared import time as time_lib
from app.shared.events_format import short_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _in(days: int) -> str:
    return (datetime.date.today() + datetime.timedelta(days=days)).isoformat()


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], start: str, end: str, options: list[dict], kind: str = "camp") -> dict:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": kind,
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp" if kind == "camp" else "Holiday Junior Open",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 30, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": options,
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))
    assert published.is_success, published.text[:200]
    return (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()


async def _signed_up(api: httpx.AsyncClient, event_id: str, option_id: str, name: str = "Lily Chen") -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    child = await world.junior(parent, name, 2016)
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": child["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return phone, child["id"], made.json()["registrations"][0]["id"]


async def _append_day(reg_id: str, day_id: str) -> None:
    await db.db.query(
        "UPDATE event_registrations r SET day_ids = array_append(COALESCE(r.day_ids, (SELECT day_ids FROM event_options WHERE id = r.option_id)), $1)"
        " WHERE r.id = $2",
        [day_id, reg_id],
    )


async def _move_day(api: httpx.AsyncClient, coach: dict[str, str], phone: dict[str, str], event_id: str, day_id: str, player_id: str, wish: dict) -> None:
    look = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/move-preview", headers=coach, json={"wish": wish})
    assert look.status_code == 200, look.text[:300]
    asked = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/move-requests",
        headers=keyed(coach),
        json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather"},
    )
    assert asked.status_code == 201, asked.text[:400]
    change_id = asked.json()["card"]["changeId"]
    seen = (await api.get(f"/v1/move-requests/{change_id}", headers=phone)).json()
    done = await api.post(
        f"/v1/move-requests/{change_id}/answers",
        headers=keyed(phone),
        json={"version": seen["version"], "answers": [{"playerId": player_id, "choice": "yes"}]},
    )
    assert done.status_code == 200, done.text[:400]
    assert done.json()["card"]["state"] == "applied", done.text[:400]


async def _coach_row(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> dict:
    rows = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    assert len(rows) == 1, rows
    return rows[0]


async def _shown_words(api: httpx.AsyncClient, event_id: str) -> str:
    options = (await api.get(f"/v1/events/{event_id}")).json()["options"]
    assert len(options) == 1, options
    return options[0]["label"] or options[0]["daysText"]


def _day_head(moment: str, time_zone: str) -> str:
    return time_lib.format_date_time(moment, time_zone, {"weekday": None, "hour": None, "minute": None})


async def test_a_moved_day_renames_the_coach_line_to_the_new_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    start = _in(7)
    first = datetime.date.fromisoformat(start)
    label = f"{('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')[first.weekday()]} {first.strftime('%b')} {first.day}"
    detail = await _camp(api, coach, start, start, [{"label": label, "priceCents": 5000, "dates": [start]}])
    event_id = detail["event"]["id"]
    phone, player_id, reg_id = await _signed_up(api, event_id, detail["options"][0]["id"])
    assert (await _coach_row(api, coach, event_id))["optionLabel"] == await _shown_words(api, event_id)
    target = _in(9)
    await _move_day(api, coach, phone, event_id, detail["days"][0]["id"], player_id, {"date": target, "startTime": "09:00", "endTime": "12:00"})
    words = await _shown_words(api, event_id)
    assert words and label not in words, words
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == words, row
    receipt = (await api.get(f"/v1/registrations/{reg_id}", headers=phone)).json()
    day = words.split(", ")[-1]
    assert day in row["optionLabel"] and day in receipt["groupLine"], (row["optionLabel"], receipt["groupLine"])


async def test_a_moved_day_inside_a_group_updates_the_group_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "Whole camp", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    zone = detail["event"]["timezone"]
    old_head = _day_head(detail["days"][0]["startsAt"], zone)
    phone, player_id, _ = await _signed_up(api, event_id, detail["options"][0]["id"])
    target = _in(12)
    await _move_day(api, coach, phone, event_id, detail["days"][0]["id"], player_id, {"date": target, "startTime": "09:00", "endTime": "12:00"})
    words = await _shown_words(api, event_id)
    fresh = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    heads = [_day_head(d["startsAt"], zone) for d in fresh["days"] if d["status"] == "scheduled"]
    assert old_head not in heads, heads
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == words, row
    assert row["dayLabels"] == heads, row["dayLabels"]


async def test_a_cancelled_day_leaves_the_group_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "Whole camp", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    zone = detail["event"]["timezone"]
    old_head = _day_head(detail["days"][0]["startsAt"], zone)
    await _signed_up(api, event_id, detail["options"][0]["id"])
    preview = (await api.get(f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/cancel-preview", headers=coach)).json()
    gone = await api.post(
        f"/v1/host/events/{event_id}/days/{detail['days'][0]['id']}/cancel",
        headers=keyed(coach),
        json={"reasonKey": "weather", "version": preview["question"]["version"]},
    )
    assert gone.status_code == 200, gone.text[:300]
    words = await _shown_words(api, event_id)
    fresh = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    heads = [_day_head(d["startsAt"], zone) for d in fresh["days"] if d["status"] == "scheduled"]
    assert old_head not in heads and len(heads) == 2, heads
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == words, row
    assert row["dayLabels"] == heads, row["dayLabels"]


async def test_two_sessions_on_one_day_name_their_times(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    start = _in(7)
    first = datetime.date.fromisoformat(start)
    label = f"{('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')[first.weekday()]} {first.strftime('%b')} {first.day}"
    detail = await _camp(api, coach, start, start, [{"label": label, "priceCents": 5000, "dates": [start]}])
    event_id = detail["event"]["id"]
    [day] = await db.db.query("SELECT id, date::text AS day, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    second_id = f"{day['id'].split('_')[0]}_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO event_days (id, event_id, date, starts_at, ends_at, status) VALUES ($1, $2, $3, $4, $5, 'scheduled')",
        [second_id, event_id, day["day"], day["starts_at"] + datetime.timedelta(hours=6), day["starts_at"] + datetime.timedelta(hours=9)],
    )
    _, _, reg_id = await _signed_up(api, event_id, detail["options"][0]["id"], "Noah Kim")
    await _append_day(reg_id, second_id)
    [noah] = (await api.get(f"/v1/host/events/{event_id}/registrations", headers=coach)).json()["items"]
    zone = detail["event"]["timezone"]
    head = _day_head(day["starts_at"].isoformat(), zone)
    assert noah["dayLabels"] == [f"{head} at {short_time(day['starts_at'], zone)}", f"at {short_time(day['starts_at'] + datetime.timedelta(hours=6), zone)}"], (
        noah["dayLabels"]
    )
    assert "at " in noah["optionLabel"], noah["optionLabel"]


async def test_the_csv_names_the_new_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    start = _in(7)
    first = datetime.date.fromisoformat(start)
    label = f"{('Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun')[first.weekday()]} {first.strftime('%b')} {first.day}"
    detail = await _camp(api, coach, start, start, [{"label": label, "priceCents": 5000, "dates": [start]}])
    event_id = detail["event"]["id"]
    phone, player_id, _ = await _signed_up(api, event_id, detail["options"][0]["id"])
    target = _in(9)
    await _move_day(api, coach, phone, event_id, detail["days"][0]["id"], player_id, {"date": target, "startTime": "09:00", "endTime": "12:00"})
    words = await _shown_words(api, event_id)
    sheet = (await api.get(f"/v1/host/events/{event_id}/registrations/csv", headers=coach)).json()
    [line] = [line for line in sheet["csv"].splitlines() if "Lily Chen" in line]
    assert words in line, line
    assert label not in line, line


async def test_a_tournament_line_keeps_its_stored_label(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(
        api,
        coach,
        _in(7),
        _in(7),
        [{"label": "Singles", "priceCents": 3000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
        kind="match",
    )
    event_id = detail["event"]["id"]
    phone, player_id, _ = await _signed_up(api, event_id, detail["options"][0]["id"])
    assert (await _coach_row(api, coach, event_id))["optionLabel"] == "Singles"
    await _move_day(api, coach, phone, event_id, detail["days"][0]["id"], player_id, {"date": _in(9), "startTime": "09:00", "endTime": "12:00"})
    assert (await _coach_row(api, coach, event_id))["optionLabel"] == "Singles"


async def test_a_child_with_some_days_keeps_her_own_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "Whole camp", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    phone, _, reg_id = await _signed_up(api, event_id, detail["options"][0]["id"])
    off = await api.post(f"/v1/registrations/{reg_id}/days/{detail['days'][0]['id']}/cancel", headers=keyed(phone))
    assert off.status_code == 200, off.text[:300]
    row = await _coach_row(api, coach, event_id)
    assert len(row["dayLabels"]) == 2, row["dayLabels"]
    assert row["optionLabel"] == await _shown_words(api, event_id), row["optionLabel"]


async def _cancel_day(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str) -> None:
    preview = (await api.get(f"/v1/host/events/{event_id}/days/{day_id}/cancel-preview", headers=coach)).json()
    gone = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/cancel",
        headers=keyed(coach),
        json={"reasonKey": "weather", "version": preview["question"]["version"]},
    )
    assert gone.status_code == 200, gone.text[:300]


async def test_a_fully_cancelled_camp_keeps_the_group_label(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "All 3 days", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    await _signed_up(api, event_id, detail["options"][0]["id"])
    preview = (await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=coach)).json()
    gone = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(coach), json={"reasonKey": "weather", "version": preview["question"]["version"]})
    assert gone.status_code == 200, gone.text[:300]
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == "All 3 days", row
    sheet = (await api.get(f"/v1/host/events/{event_id}/registrations/csv", headers=coach)).json()
    assert "All 3 days" in sheet["csv"] and "All 0 days" not in sheet["csv"], sheet["csv"]


async def test_days_cancelled_one_by_one_keep_the_group_label_at_zero(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "All 3 days", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    await _signed_up(api, event_id, detail["options"][0]["id"])
    for day in detail["days"]:
        await _cancel_day(api, coach, event_id, day["id"])
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == "All 3 days", row
    sheet = (await api.get(f"/v1/host/events/{event_id}/registrations/csv", headers=coach)).json()
    assert "All 3 days" in sheet["csv"] and "All 0 days" not in sheet["csv"], sheet["csv"]


async def test_a_signup_with_all_own_days_off_keeps_the_group_label(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "All 3 days", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    phone, _, reg_id = await _signed_up(api, event_id, detail["options"][0]["id"])
    for day in detail["days"]:
        off = await api.post(f"/v1/registrations/{reg_id}/days/{day['id']}/cancel", headers=keyed(phone))
        assert off.status_code == 200, off.text[:300]
    row = await _coach_row(api, coach, event_id)
    assert row["optionLabel"] == "All 3 days", row


async def test_one_day_left_matches_the_camp_page(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    detail = await _camp(api, coach, _in(7), _in(9), [{"label": "All 3 days", "priceCents": 5000}])
    event_id = detail["event"]["id"]
    await _signed_up(api, event_id, detail["options"][0]["id"])
    await _cancel_day(api, coach, event_id, detail["days"][0]["id"])
    await _cancel_day(api, coach, event_id, detail["days"][1]["id"])
    assert (await _coach_row(api, coach, event_id))["optionLabel"] == await _shown_words(api, event_id)
