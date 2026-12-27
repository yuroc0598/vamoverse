import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [provider])
    return coach_headers


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], days: int = 3) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(9 + days - 1), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["venmo"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _order(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str) -> list[str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return [r["id"] for r in made.json()["registrations"]]


async def _group_line(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> str:
    detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
    assert detail.is_success, detail.text[:300]
    return detail.json()["groupLine"]


async def test_group_line_drops_label_when_day_cancelled(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, _] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    assert "Whole camp" in await _group_line(api, parent, noah_reg)
    [middle] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1 OFFSET 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{middle['id']}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert cancelled.is_success, cancelled.text[:300]
    line = await _group_line(api, parent, noah_reg)
    assert "Whole camp" not in line, line
    assert " and " in line, line
    mine = await api.get("/v1/registrations", headers=parent)
    rows = [r for r in mine.json()["items"] if r["id"] == noah_reg]
    assert len(rows) == 1
    assert "Whole camp" not in rows[0]["groupLine"], rows[0]["groupLine"]


async def test_group_line_drops_label_when_day_moved(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, _] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    await db.db.query(
        "UPDATE event_days SET moved_by_coach = true, moved_at = now(), moved_from_start = starts_at, moved_from_end = ends_at WHERE id = $1",
        [first["id"]],
    )
    line = await _group_line(api, parent, noah_reg)
    assert "Whole camp" not in line, line


async def test_group_line_bill_names_union_of_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, days=2)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, _] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    removed = await api.post(f"/v1/host/registrations/{noah_reg}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert removed.is_success, removed.text[:300]
    line = await _group_line(api, parent, noah_reg)
    assert "Whole camp" not in line, line
    first_day = (date.today() + timedelta(days=9)).strftime("%b %-d")
    assert "–" in line and first_day in line, line


async def test_group_line_keeps_label_when_whole(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, _] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    line = await _group_line(api, parent, noah_reg)
    assert line.startswith("Winter Junior Camp · Whole camp · "), line


async def test_group_line_tournament_unchanged(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "match",
            "title": "Spring Open",
            "audience": "all",
            "capacity": 32,
            "schedule": {"startDate": _in(9), "endDate": _in(10), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Boys 12s", "priceCents": 0, "capacity": 8, "division": {"format": "singles", "gender": "mixed"}}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id, option_id = created.json()["event"]["id"], created.json()["options"][0]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noah Kim", 2015)
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(phone), json={"optionId": option_id, "playerId": junior["id"], "photoConsent": True}
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    before = await _group_line(api, phone, reg_id)
    assert "Boys 12s" in before, before
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/days/{first['id']}/cancel", headers=keyed(coach), json={"reason": "Rain"})
    assert cancelled.is_success, cancelled.text[:300]
    line = await _group_line(api, phone, reg_id)
    assert "Boys 12s" in line, line


async def _cancel_days(api: httpx.AsyncClient, parent: dict[str, str], day_id: str, kids: list[str]) -> None:
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day_id, "playerIds": kids})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day_id, "playerIds": kids, "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]


async def _cancel_whole(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, kids: list[str]) -> None:
    preview = await api.post("/v1/registrations/cancel-preview", headers=parent, json={"eventId": event_id, "playerIds": kids})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(parent),
        json={"eventId": event_id, "playerIds": kids, "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]


async def _live_labels(event_id: str) -> tuple[list[tuple[str, object]], str]:
    rows = await db.db.query(
        "SELECT date::text AS day, starts_at AS \"startsAt\" FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at", [event_id]
    )
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    return [(r["day"], r["startsAt"]) for r in rows], ev["timezone"]


async def test_group_line_leaves_cancelled_sib_days_out(api: httpx.AsyncClient, database: db.Db) -> None:
    from app.shared.events_format import event_session_label

    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, days=2)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, leo_reg] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    [first, second] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    taken = await api.post(f"/v1/host/registrations/{noah_reg}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert taken.is_success, taken.text[:300]
    await _cancel_days(api, parent, second["id"], [noah_id, leo_id])
    [noah] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [noah_reg])
    assert noah["status"] == "cancelled"
    sessions, tz = await _live_labels(event_id)
    line = await _group_line(api, parent, leo_reg)
    assert line == f"Winter Junior Camp · {event_session_label([sessions[0]], tz)}", line


async def test_group_line_cancelled_signup_names_only_own_days(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, days=2)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, _] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    taken = await api.post(f"/v1/host/registrations/{noah_reg}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert taken.is_success, taken.text[:300]
    await _cancel_whole(api, parent, event_id, [noah_id])
    [noah] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [noah_reg])
    assert noah["status"] == "cancelled"
    line = await _group_line(api, parent, noah_reg)
    first_day = (date.today() + timedelta(days=9)).strftime("%b %-d")
    second_day = (date.today() + timedelta(days=10)).strftime("%b %-d")
    assert first_day not in line and second_day in line, line


async def test_group_line_live_partial_sibs_still_union(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, days=2)
    parent, noah_id, leo_id = await _family_two(api)
    [noah_reg, leo_reg] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    taken = await api.post(f"/v1/host/registrations/{noah_reg}/days/{first['id']}/remove", headers=keyed(coach), json={"reasonKey": "sick"})
    assert taken.is_success, taken.text[:300]
    line = await _group_line(api, parent, leo_reg)
    assert "Whole camp" not in line, line
    first_day = (date.today() + timedelta(days=9)).strftime("%b %-d")
    assert first_day in line, line


async def test_group_line_whole_cancelled_sib_leaves_stayer_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, days=2)
    parent, noah_id, leo_id = await _family_two(api)
    [_, leo_reg] = await _order(api, parent, event_id, option_id, noah_id, leo_id)
    await _cancel_whole(api, parent, event_id, [noah_id])
    line = await _group_line(api, parent, leo_reg)
    assert line.startswith("Winter Junior Camp · Whole camp · "), line
