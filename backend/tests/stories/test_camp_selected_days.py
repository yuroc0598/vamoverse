from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_player, signup
from tests.stories.people import card_coach


async def _camp(api: httpx.AsyncClient, database: db.Db) -> tuple[dict[str, str], str, str, list[str]]:
    coach_headers = await card_coach(api)
    [coach] = await database.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE display_name = 'Alex Rivera')")
    await database.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["id"]])
    start = date.fromisoformat(world.today()) + timedelta(days=10)
    days = [(start + timedelta(days=i)).isoformat() for i in range(3)]
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Day Camp",
            "audience": "juniors",
            "capacity": 10,
            "ageMin": 8,
            "ageMax": 14,
            "schedule": {"startDate": days[0], "endDate": days[2], "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "All three days", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers), json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    return coach_headers, event_id, detail["options"][0]["id"], [d["id"] for d in detail["days"]]


async def _junior(api: httpx.AsyncClient, database: db.Db, parent_headers: dict[str, str], name: str) -> str:
    made = await api.post(
        "/v1/players",
        headers=keyed(parent_headers),
        json={"displayName": name, "birthYear": int(world.today()[:4]) - 10, "gender": "male", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert made.is_success, made.text[:200]
    return made.json()["id"]


async def test_own_days_count_list_and_roster(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers, event_id, option_id, day_ids = await _camp(api, database)
    dave_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    noah = await _junior(api, database, dave_headers, "Noah Kim")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave_headers),
        json={"entries": [{"playerId": noah, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registrations"][0]["id"]
    await database.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [reg_id, [day_ids[1], day_ids[2]]])

    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert [d["seatsTaken"] for d in days] == [0, 1, 1]

    async def roster(day_id: str) -> list[str]:
        sheet = await api.get(f"/v1/host/events/{event_id}/days/{day_id}/attendance", headers=coach_headers)
        assert sheet.is_success, sheet.text[:200]
        return [r["registrationId"] for r in sheet.json()["rows"]]

    assert await roster(day_ids[0]) == []
    assert await roster(day_ids[1]) == [reg_id]
    assert await roster(day_ids[2]) == [reg_id]

    preview = await api.get(f"/v1/host/events/{event_id}/days/{day_ids[0]}/cancel-preview", headers=coach_headers)
    assert preview.json()["notified"] == 0
    for day_id in day_ids[1:]:
        covered = await api.get(f"/v1/host/events/{event_id}/days/{day_id}/cancel-preview", headers=coach_headers)
        assert covered.status_code == 200, covered.text[:200]
        assert covered.json()["notified"] == 1


async def test_own_days_gate_capacity_and_attendance(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers, event_id, option_id, day_ids = await _camp(api, database)
    dave_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    noah = await _junior(api, database, dave_headers, "Noah Kim")
    leo = await _junior(api, database, dave_headers, "Leo Kim")

    async def register(player_id: str) -> str:
        placed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(dave_headers),
            json={"entries": [{"playerId": player_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
        )
        assert placed.status_code in (200, 201), placed.text[:300]
        return placed.json()["registrations"][0]["id"]

    noah_reg = await register(noah)
    await database.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [noah_reg, [day_ids[0]]])
    leo_reg = await register(leo)
    small = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"capacity": 1})
    assert (small.status_code, small.json()["error"]["details"]["reason"]) == (409, "capacity_below_taken")
    await database.query("UPDATE event_registrations SET status = 'cancelled' WHERE id = $1", [leo_reg])
    grown = await api.patch(f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"capacity": 1})
    assert grown.is_success, grown.text[:200]
    days = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()["days"]
    assert [d["seatsTaken"] for d in days] == [1, 0, 0]

    await database.query(
        "UPDATE event_days SET starts_at = starts_at - interval '12 days', ends_at = ends_at - interval '12 days' WHERE id = ANY($1)",
        [[day_ids[0], day_ids[1]]],
    )

    async def came(day_id: str) -> int:
        marked = await api.post(f"/v1/host/events/{event_id}/days/{day_id}/everyone-came", headers=keyed(coach_headers), json={})
        assert marked.is_success, marked.text[:200]
        rows = await database.query("SELECT 1 FROM event_attendance WHERE registration_id = $1 AND event_day_id = $2", [noah_reg, day_id])
        return len(rows)

    assert await came(day_ids[0]) == 1
    assert await came(day_ids[1]) == 0


async def test_money_and_student_page_show_chosen_days(api: httpx.AsyncClient, database: db.Db) -> None:

    coach_headers, event_id, option_id, day_ids = await _camp(api, database)
    dave_headers = await onboard_player(api, await signup(api, fresh_phone(), "Dave Kim"), "Dave Kim")
    noah = await _junior(api, database, dave_headers, "Noah Kim")
    placed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave_headers),
        json={"entries": [{"playerId": noah, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert placed.status_code in (200, 201), placed.text[:300]
    reg_id = placed.json()["registrations"][0]["id"]
    await database.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [reg_id, [day_ids[1], day_ids[2]]])
    [first, last] = await database.query("SELECT date FROM event_days WHERE id = ANY($1) ORDER BY date", [[day_ids[1], day_ids[2]]])

    start_day = date.fromisoformat(str(first["date"]))
    end_day = date.fromisoformat(str(last["date"]))
    want = f"{start_day.strftime('%b')} {start_day.day}\u2013{end_day.day}"

    ledger = (await api.get("/v1/money/ledger", headers=dave_headers, params={"timezone": "America/Los_Angeles"})).json()
    assert ledger["pending"][0]["whenText"] == want
    student = (await api.get(f"/v1/coach/clients/{noah}", headers=coach_headers)).json()
    assert student["camps"][0]["dateText"] == want
