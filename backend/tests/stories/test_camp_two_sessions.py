from datetime import date, timedelta

import httpx

from app.core import db
from app.domains.events.schemas import EventOption
from app.domains.events.service.event_internals import insert_day, save_options
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> dict[str, str]:
    coach_actor = await world.coach(name)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    return await on_the_phone(coach_actor)


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _two_session_camp(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str, str]:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {
                "startDate": _in(9),
                "endDate": _in(11),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(9), _weekday(11)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    [row] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    extra = await insert_day(db.db, event_id, row["timezone"], _in(11), "15:00", "18:00")
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    return coach, event_id, created.json()["options"][0]["id"], extra


async def test_two_sessions_share_one_date(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, event_id, _option_id, extra_id = await _two_session_camp(api)
    rows = await db.db.query("SELECT id, date::text AS date FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert [(r["id"] == extra_id, r["date"]) for r in rows] == [(False, _in(9)), (False, _in(11)), (True, _in(11))]
    detail = await api.get(f"/v1/host/events/{event_id}", headers=coach)
    assert detail.is_success, detail.text[:200]
    label = detail.json()["event"]["daysLabel"]
    assert " at 9 AM and 3 PM" in label, label


async def test_dated_option_covers_both_sessions(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, event_id, option_id, _extra = await _two_session_camp(api)
    await save_options(db.db, event_id, [EventOption.model_validate({"id": option_id, "label": "Whole camp", "priceCents": 0, "dates": [_in(11)]})])
    [row] = await db.db.query("SELECT day_ids FROM event_options WHERE id = $1", [option_id])
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 AND date = $2::date", [event_id, _in(11)])
    assert sorted(row["day_ids"]) == sorted(d["id"] for d in days)


async def test_same_start_twice_is_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, event_id, _option_id, _extra = await _two_session_camp(api)
    [row] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    try:
        await insert_day(db.db, event_id, row["timezone"], _in(11), "09:00", "12:00")
    except Exception as exc:
        assert "event_days_event_id_starts_at_key" in str(exc), str(exc)[:200]
    else:
        raise AssertionError("duplicate start accepted")


async def test_single_date_two_sessions_label_has_no_leading_join(api: httpx.AsyncClient, database: db.Db) -> None:
    coach = await _coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "title": "One Day Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {
                "startDate": _in(11),
                "endDate": _in(11),
                "startTime": "09:00",
                "endTime": "12:00",
                "weekdays": [_weekday(11)],
            },
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    [row] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    await insert_day(db.db, event_id, row["timezone"], _in(11), "15:00", "18:00")
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    detail = await api.get(f"/v1/host/events/{event_id}", headers=coach)
    label = detail.json()["event"]["daysLabel"]
    assert label.endswith(" at 9 AM and 3 PM") and not label.startswith(" and "), label


async def _choices(api: httpx.AsyncClient, event_id: str) -> list[dict]:
    page = await api.get(f"/v1/events/{event_id}")
    assert page.is_success, page.text[:200]
    return page.json()["options"]


async def test_two_groups_on_one_date_are_told_apart_by_their_time(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, event_id, option_id, extra_id = await _two_session_camp(api)
    [first, morning] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 AND id <> $2 ORDER BY starts_at", [event_id, extra_id])
    monday, twice = (date.today() + timedelta(days=9)), (date.today() + timedelta(days=11))
    names = [f"{day:%a}, {day:%b} {day.day}" for day in (monday, twice)]
    groups = [EventOption.model_validate({"id": option_id, "label": names[0], "priceCents": 0})]
    groups += [EventOption.model_validate({"label": names[1], "priceCents": 0}) for _ in range(2)]
    await save_options(db.db, event_id, groups)
    rows = await db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY position, id", [event_id])
    for row, day in zip(rows, (first["id"], morning["id"], extra_id), strict=True):
        await db.db.query("UPDATE event_options SET day_ids = $2 WHERE id = $1", [row["id"], [day]])
    want = [names[0], f"{names[1]} at 9 AM", f"{names[1]} at 3 PM"]

    shown = await _choices(api, event_id)
    assert [o["label"] for o in shown] == want
    assert [o["publicLine"].split(" · ")[0] for o in shown] == want

    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [morning["id"]])
    left = await _choices(api, event_id)
    assert [o["label"] for o in left] == [names[0], names[1]]
    assert [o["dayIds"] for o in left] == [[first["id"]], [extra_id]]


async def test_own_days_and_the_pay_note_name_both_times(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, event_id, option_id, extra_id = await _two_session_camp(api)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    await db.db.query("UPDATE events SET pay_methods = ARRAY['venmo'] WHERE id = $1", [event_id])
    await db.db.query(
        "UPDATE event_options SET price_cents = 15000, day_ids = (SELECT array_agg(id ORDER BY starts_at) FROM event_days WHERE event_id = $2) WHERE id = $1",
        [option_id, event_id],
    )
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo'")
    parent = await world.player("Pat Parent")
    kid = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(mine),
        json={"entries": [{"playerId": kid["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    monday, twice = (date.today() + timedelta(days=9)), (date.today() + timedelta(days=11))
    both = f"{twice:%b} {twice.day} at 9 AM and 3 PM"

    async def said() -> tuple[str | None, str]:
        page = (await api.get(f"/v1/events/{event_id}", headers=mine)).json()
        bill = (await api.get(f"/v1/registrations/{reg_id}", headers=mine)).json()
        return page["myRegistrations"][0]["daysText"], bill["howToPay"]["note"]

    whole = f"{monday:%b} {monday.day} and {both}"
    assert await said() == (whole, f"Winter Junior Camp {whole} – Leo")
    await db.db.query(
        "UPDATE event_registrations SET day_ids = array_remove((SELECT day_ids FROM event_options WHERE id = $2), $3) WHERE id = $1",
        [reg_id, option_id, first["id"]],
    )
    assert await said() == (both, f"Winter Junior Camp {both} – Leo")
    await db.db.query("UPDATE event_registrations SET day_ids = ARRAY[$2] WHERE id = $1", [reg_id, extra_id])
    late = f"{twice:%b} {twice.day} at 3 PM"
    assert await said() == (late, f"Winter Junior Camp {late} – Leo")
    await db.db.query("UPDATE event_registrations SET day_ids = ARRAY[$2] WHERE id = $1", [reg_id, first["id"]])
    only = f"{monday:%b} {monday.day}"
    assert await said() == (only, f"Winter Junior Camp {only} – Leo")
