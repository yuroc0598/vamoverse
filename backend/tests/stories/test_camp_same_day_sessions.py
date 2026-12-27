from datetime import date, timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.shared.events_format import event_days_label
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com', safety_status = 'verified' WHERE id = $1",
        [coach_actor["providerId"]],
    )
    return await on_the_phone(coach_actor)


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, price_cents: int) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash", "zelle"],
            "options": [{"label": "Whole camp", "priceCents": price_cents}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _add_second_session(event_id: str) -> tuple[str, str]:
    [day] = await db.db.query("SELECT id, date::text AS day, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    prefix = day["id"].split("_")[0]
    second_id = f"{prefix}_{uuid4().hex}"
    await db.db.query(
        "INSERT INTO event_days (id, event_id, date, starts_at, ends_at, status) VALUES ($1, $2, $3, $4, $5, 'scheduled')",
        [second_id, event_id, day["day"], day["starts_at"] + timedelta(hours=6), day["starts_at"] + timedelta(hours=9)],
    )
    return second_id, day["day"]


async def _append_day(reg_id: str, day_id: str) -> None:
    await db.db.query(
        "UPDATE event_registrations r SET day_ids = array_append(COALESCE(r.day_ids, (SELECT day_ids FROM event_options WHERE id = r.option_id)), $1)"
        " WHERE r.id = $2",
        [day_id, reg_id],
    )


async def _signup_both(api: httpx.AsyncClient, event_id: str, option_id: str, parent: dict[str, str], noah_id: str, leo_id: str) -> tuple[str, str, str]:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, leo] = made.json()["registrations"]
    return noah["id"], leo["id"], made.json()["order"]["id"]


async def _pending_row(api: httpx.AsyncClient, headers: dict[str, str], order_id: str) -> dict:
    ledger = await api.get("/v1/money/ledger", headers=headers)
    assert ledger.status_code == 200, ledger.text[:300]
    found = [r for r in ledger.json()["pending"] if r["ref"] == order_id]
    assert len(found) == 1, ledger.json()["pending"]
    return found[0]


async def test_same_day_sessions_show_times_everywhere(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(5), 15000)
    parent, noah_id, leo_id = await _family_two(api)
    noah, leo, order_id = await _signup_both(api, event_id, option_id, parent, noah_id, leo_id)
    second_id, day = await _add_second_session(event_id)
    for reg_id in (noah, leo):
        await _append_day(reg_id, second_id)
    want = f"{event_days_label([day])} at 9 AM and 3 PM"

    mine = await _pending_row(api, parent, order_id)
    assert (mine["whenText"], mine["dateText"]) == (want, want)
    theirs = await _pending_row(api, coach, order_id)
    assert (theirs["whenText"], theirs["dateText"]) == (want, want)

    page = await api.get(f"/v1/coach/clients/{noah_id}", headers=coach)
    assert page.status_code == 200, page.text[:300]
    [owed] = [r for r in page.json()["notPaid"]["rows"] if r["registrationId"] == noah]
    assert owed["whenText"] == want

    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    reported = await _pending_row(api, coach, order_id)
    got_it = next(a for a in reported["actions"] if a["key"] == "gotIt")
    assert want in got_it["confirm"]

    paid = await api.post(f"/v1/host/registrations/{noah}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    done = await api.get("/v1/money/ledger", headers=coach)
    found = [r for m in done.json()["completed"] for r in m["rows"] if r["ref"] == noah]
    assert len(found) == 1
    assert found[0]["forText"] == f"For {want}"
    [received] = await db.db.query(
        "SELECT body FROM messages WHERE update_kind = 'payment_received' AND subject_type = 'registration' AND subject_id = $1 AND audience = 'coach'",
        [noah],
    )
    assert want in received["body"]


async def test_cancelled_session_keeps_time_on_the_other(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(5), 15000)
    parent, noah_id, leo_id = await _family_two(api)
    noah, leo, order_id = await _signup_both(api, event_id, option_id, parent, noah_id, leo_id)
    second_id, day = await _add_second_session(event_id)
    for reg_id in (noah, leo):
        await _append_day(reg_id, second_id)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second_id})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": second_id, "version": preview.json()["version"], "reasonKey": "work_school"}
    )
    assert cancelled.is_success, cancelled.text[:300]
    want = f"{event_days_label([day])} at 9 AM"

    mine = await _pending_row(api, parent, order_id)
    assert (mine["whenText"], mine["dateText"]) == (want, want)
    page = await api.get(f"/v1/coach/clients/{noah_id}", headers=coach)
    [owed] = [r for r in page.json()["notPaid"]["rows"] if r["registrationId"] == noah]
    assert owed["whenText"] == want

    sent = await api.post(f"/v1/orders/{order_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    paid = await api.post(f"/v1/orders/{order_id}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    done = await api.get("/v1/money/ledger", headers=coach)
    found = [r for m in done.json()["completed"] for r in m["rows"] if r["ref"] == order_id]
    assert len(found) == 1
    assert found[0]["forText"] == f"{want} + {event_days_label([day])} at 3 PM late fees"


async def _signup_single(api: httpx.AsyncClient, event_id: str, option_id: str, parent: dict[str, str], player_id: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": player_id, "optionId": option_id}], "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["registrations"][0]["id"]


async def test_chat_lines_name_both_sessions(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(5), 15000)
    parent, noah_id, _ = await _family_two(api)
    reg_id = await _signup_single(api, event_id, option_id, parent, noah_id)
    second_id, day = await _add_second_session(event_id)
    await _append_day(reg_id, second_id)
    want = f"{event_days_label([day])} at 9 AM and 3 PM"
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    [posted] = await db.db.query("SELECT body FROM messages WHERE update_kind = 'payment_sent' AND subject_id = $1 AND audience = 'coach'", [reg_id])
    assert want in posted["body"]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    [received] = await db.db.query("SELECT body FROM messages WHERE update_kind = 'payment_received' AND subject_id = $1 AND audience = 'coach'", [reg_id])
    assert want in received["body"]


async def test_chat_lines_keep_time_after_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(5), 15000)
    parent, noah_id, _ = await _family_two(api)
    reg_id = await _signup_single(api, event_id, option_id, parent, noah_id)
    second_id, day = await _add_second_session(event_id)
    await _append_day(reg_id, second_id)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second_id})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": second_id, "version": preview.json()["version"], "reasonKey": "work_school"}
    )
    assert cancelled.is_success, cancelled.text[:300]
    want = f"{event_days_label([day])} at 9 AM"
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    [posted] = await db.db.query("SELECT body FROM messages WHERE update_kind = 'payment_sent' AND subject_id = $1 AND audience = 'coach'", [reg_id])
    assert want in posted["body"]


async def test_plain_two_day_camp_keeps_short_names(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(6), 15000)
    parent, noah_id, leo_id = await _family_two(api)
    _, _, order_id = await _signup_both(api, event_id, option_id, parent, noah_id, leo_id)
    days = await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 2
    want = event_days_label([days[0]["day"], days[1]["day"]])

    mine = await _pending_row(api, parent, order_id)
    assert (mine["whenText"], mine["dateText"]) == (want, want)


async def test_completed_freezes_days_reported_before_family_cancel(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(7), 15000)
    parent, noah_id, _ = await _family_two(api)
    reg_id = await _signup_single(api, event_id, option_id, parent, noah_id)
    days = await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": days[1]["id"]})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": days[1]["id"], "version": preview.json()["version"], "reasonKey": "work_school"}
    )
    assert cancelled.is_success, cancelled.text[:300]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    labels = [f"{event_days_label([d['day']])}{', ' + d['day'][:4] if d['day'][:4] != days[0]['day'][:4] else ''}" for d in days]
    done = await api.get("/v1/money/ledger", headers=coach)
    found = [r for m in done.json()["completed"] for r in m["rows"] if r["ref"] == reg_id]
    assert len(found) == 1
    assert found[0]["forText"] == f"For {labels[0]}, {labels[1]} and {labels[2]}"


async def test_completed_names_kept_days_when_cancel_before_report(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    event_id, option_id = await _camp(api, coach, _in(5), _in(7), 15000)
    parent, noah_id, _ = await _family_two(api)
    reg_id = await _signup_single(api, event_id, option_id, parent, noah_id)
    days = await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": days[1]["id"]})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": days[1]["id"], "version": preview.json()["version"], "reasonKey": "work_school"}
    )
    assert cancelled.is_success, cancelled.text[:300]
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "zelle"})
    assert paid.status_code == 200, paid.text[:300]
    want = event_days_label([days[0]["day"], days[2]["day"]])
    done = await api.get("/v1/money/ledger", headers=coach)
    found = [r for m in done.json()["completed"] for r in m["rows"] if r["ref"] == reg_id]
    assert len(found) == 1
    assert found[0]["forText"] == f"{want} + {event_days_label([days[1]['day']])} late fee"
