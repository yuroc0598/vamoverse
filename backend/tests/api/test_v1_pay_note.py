from __future__ import annotations

from typing import Any
from urllib.parse import parse_qs, urlparse

import httpx

from app.core import db
from app.domains.payments.service.direct import pay_note_many
from app.shared.format import name_list
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_camp_spot_fees import _camp as _make_camp
from tests.stories.test_camp_spot_fees import _family_two, _weekday
from tests.stories.test_camp_spot_fees import _in as _in_days

_DAY = {"weekday": None, "hour": None, "minute": None}


def _label(starts_at: Any, time_zone: str = "America/Los_Angeles") -> str:
    return format_date_time(starts_at, time_zone, _DAY)


def _note_urls(how: dict[str, Any]) -> None:
    assert how["note"] == parse_qs(urlparse(how["venmo"]["appUrl"]).query)["note"][0]
    assert how["note"] == parse_qs(urlparse(how["venmo"]["webUrl"]).query)["note"][0]


async def _coach() -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query(
        "UPDATE providers SET venmo_handle = 'coach', safety_status = 'verified', cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]]
    )
    return teacher, await on_the_phone(teacher)


async def _camp_bill(api: httpx.AsyncClient) -> tuple[str, str, str, dict[str, str], list[str]]:
    _teacher, phone = await _coach()
    event_id, option_id = await _make_camp(api, phone, _in_days(9), _in_days(12), 15000, methods=["venmo"], weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    days = await db.db.query("SELECT starts_at FROM event_days WHERE event_id = $1 AND status = 'scheduled' ORDER BY starts_at, id", [event_id])
    [event] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    return event_id, regs[0]["id"], regs[1]["id"], parent, [_label(d["starts_at"], event["timezone"]) for d in days]


async def _detail_how(api: httpx.AsyncClient, parent: dict[str, str], reg_id: str) -> dict[str, Any]:
    got = await api.get(f"/v1/registrations/{reg_id}", headers=keyed(parent))
    assert got.status_code == 200, got.text[:300]
    return got.json()["howToPay"]


async def test_camp_note_names_both_children_and_days(api: httpx.AsyncClient) -> None:
    _event_id, noah_reg, _leo_reg, parent, days = await _camp_bill(api)
    assert len(days) == 2
    how = await _detail_how(api, parent, noah_reg)
    assert how["note"] == f"Winter Junior Camp {days[0]} and {days[1]} – Noah and Leo"
    _note_urls(how)


async def test_camp_note_union_days_across_children(api: httpx.AsyncClient) -> None:
    event_id, noah_reg, _leo_reg, parent, days = await _camp_bill(api)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    await db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [noah_reg, [first["id"]]])
    how = await _detail_how(api, parent, noah_reg)
    assert how["note"] == f"Winter Junior Camp {days[0]} and {days[1]} – Noah and Leo"


async def test_camp_note_skips_cancelled_day(api: httpx.AsyncClient) -> None:
    event_id, noah_reg, _leo_reg, parent, days = await _camp_bill(api)
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [first["id"]])
    how = await _detail_how(api, parent, noah_reg)
    assert how["note"] == f"Winter Junior Camp {days[1]} – Noah and Leo"


async def test_class_note_one_date_both_children(api: httpx.AsyncClient) -> None:
    teacher, _phone = await _coach()
    group = await world.lesson(teacher, kind="group", title="Junior Match Play", capacity=8, priceCents=4000, methods=["venmo"], audience="all")
    [srow] = await db.db.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id"
        " WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id LIMIT 1",
        [group["offering"]["id"]],
    )
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    quoted = await api.post(
        "/v1/quotes",
        headers=await on_the_phone(parent),
        json={"sessionId": srow["id"], "playerIds": [first["id"], second["id"]], "method": "venmo"},
    )
    assert quoted.status_code == 200, quoted.text[:300]
    assert quoted.json()["howToPay"]["note"] == f"Junior Match Play {_label(srow['starts_at'], srow['timezone'])} – Noah and Leo"


async def test_weekly_note_lists_all_dates(api: httpx.AsyncClient) -> None:
    teacher, _phone = await _coach()
    group = await world.lesson(
        teacher,
        kind="group",
        title="3.5 Doubles Clinic",
        capacity=8,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(2),
        repeat_weekdays=[world.weekday_in(2)],
        end_date=world.in_days(23),
    )
    rows = await db.db.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id",
        [group["offering"]["id"]],
    )
    assert len(rows) == 4
    payer = await world.player("Maya Move")
    quoted = await api.post(
        "/v1/quotes",
        headers=await on_the_phone(payer),
        json={"sessionId": rows[0]["id"], "playerIds": [payer["playerId"]], "method": "venmo", "repeat": {"untilDate": world.in_days(23)}},
    )
    assert quoted.status_code == 200, quoted.text[:300]
    days = name_list([_label(r["starts_at"], r["timezone"]) for r in rows])
    assert quoted.json()["howToPay"]["note"] == f"3.5 Doubles Clinic {days} – Maya"


async def test_single_lesson_note_as_today(api: httpx.AsyncClient) -> None:
    teacher, _phone = await _coach()
    lesson = await world.lesson(teacher, kind="private", title="Private lesson", capacity=1, priceCents=4000, methods=["venmo"], audience="all")
    [srow] = await db.db.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id"
        " WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id LIMIT 1",
        [lesson["offering"]["id"]],
    )
    parent = await world.player("Pat Parent")
    junior = await world.junior(parent, "Noah Kim", 2015)
    quoted = await api.post("/v1/quotes", headers=await on_the_phone(parent), json={"sessionId": srow["id"], "playerIds": [junior["id"]], "method": "venmo"})
    assert quoted.status_code == 200, quoted.text[:300]
    assert quoted.json()["howToPay"]["note"] == f"Private lesson {_label(srow['starts_at'], srow['timezone'])} – Noah"


async def test_weekly_booking_detail_note(api: httpx.AsyncClient) -> None:
    teacher, _phone = await _coach()
    group = await world.lesson(
        teacher,
        kind="group",
        title="3.5 Doubles Clinic",
        capacity=8,
        priceCents=4000,
        methods=["venmo"],
        audience="all",
        startDate=world.in_days(2),
        repeat_weekdays=[world.weekday_in(2)],
        end_date=world.in_days(23),
    )
    rows = await db.db.query(
        "SELECT s.id, s.starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.offering_id = $1 ORDER BY s.starts_at, s.id",
        [group["offering"]["id"]],
    )
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    mine = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": "note-weekly-1"},
        json={"sessionId": rows[0]["id"], "playerIds": [first["id"], second["id"]], "method": "venmo", "repeat": {"untilDate": world.in_days(23)}},
    )
    assert made.status_code == 201, made.text[:300]
    bids = [b["id"] for b in made.json()["bookings"]]
    await db.db.query("UPDATE bookings SET order_id = (SELECT order_id FROM bookings WHERE id = $1) WHERE id = ANY($2)", [bids[0], bids])
    bid = bids[0]
    got = await api.get(f"/v1/bookings/{bid}", headers=mine)
    assert got.status_code == 200, got.text[:300]
    days = name_list([_label(r["starts_at"], r["timezone"]) for r in rows])
    assert got.json()["howToPay"]["note"] == f"3.5 Doubles Clinic {days} – Noah and Leo"


async def test_note_never_longer_than_280_at_word_end() -> None:
    days = [f"Dec {d}" for d in range(1, 29)]
    players = [f"Player{i}" for i in range(30)]
    full = f"Winter Junior Camp {name_list(days)} – {name_list(players)}"
    note = pay_note_many("Winter Junior Camp", days, players)
    assert len(note) <= 280
    assert full.startswith(note) and (len(full) <= 280 or full[len(note)] == " ")
