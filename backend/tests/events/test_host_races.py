from __future__ import annotations

import asyncio
from typing import Any

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.events.schemas import NewEvent
from app.domains.events.service import checkout as event_checkout
from app.domains.events.service import events as events_svc
from app.domains.events.service import host_draws
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service import hosts as hosts_svc
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world
from tests.bookings.test_money_races import _card_coach


def _camp(price_cents: int = 0, kind: str = "camp") -> NewEvent:
    option: dict[str, Any] = {"label": "Whole camp", "priceCents": price_cents}
    if kind == "match":
        option["division"] = {"format": "singles", "gender": "open"}
        option["capacity"] = 8
    return NewEvent.model_validate(
        {
            "kind": kind,
            "title": "Summer Camp",
            "locationName": "Central Park Courts",
            "capacity": 20,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["card"] if price_cents else [],
            "options": [option],
        }
    )


async def _camp_event(teacher: Any, price_cents: int = 0, kind: str = "camp") -> dict[str, Any]:
    assert teacher["providerId"] is not None
    made = await host_events_svc.create_event(db.db, teacher["providerId"], teacher, _camp(price_cents, kind))
    return made["event"]


async def _open_camp(teacher: Any, price_cents: int = 0, kind: str = "camp") -> dict[str, Any]:
    event = await _camp_event(teacher, price_cents, kind)
    await host_events_svc.publish_event(db.db, teacher, event["id"])
    return event


async def test_registration_checkout_waits_for_the_event_lock(database: db.Db) -> None:
    teacher = await _card_coach()
    payer = await world.player()
    event = await _open_camp(teacher, 4000)
    [option] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event["id"]])
    signed = await register_family(
        db.db, payer, event["id"], NewRegistration(player_id=payer["playerId"], option_id=option["id"], photo_consent=True), f"race-{option['id']}", None
    )
    reg_id = signed["registration"]["id"]
    async with tx() as t:
        await events_svc.require_event_row(t, event["id"], for_update=True)
        task = asyncio.create_task(event_checkout.registration_checkout_url(db.db, reg_id))
        await asyncio.sleep(0.5)
        assert not task.done()
    url, _repriced = await asyncio.wait_for(task, 10)
    assert url is not None and "id=" in url


async def test_concurrent_phone_invites_yield_one_row(database: db.Db) -> None:
    teacher = await _card_coach()
    event = await _camp_event(teacher)
    row = await events_svc.get_event_row(db.db, event["id"])
    assert row is not None
    first, second = await asyncio.gather(
        hosts_svc.invite_host(db.db, row, teacher["userId"], phone="+14155550101"),
        hosts_svc.invite_host(db.db, row, teacher["userId"], phone="+14155550101"),
        return_exceptions=True,
    )
    ok = [r for r in (first, second) if not isinstance(r, BaseException)]
    bad = [r for r in (first, second) if isinstance(r, BaseException)]
    assert len(ok) == 1
    assert len(bad) == 1 and isinstance(bad[0], AppError) and bad[0].details.get("reason") == "already_host"
    rows = await db.db.query("SELECT id FROM event_hosts WHERE event_id = $1 AND invite_phone = $2", [event["id"], "+14155550101"])
    assert len(rows) == 1


async def _drawn_match(database: db.Db, teacher: Any) -> tuple[dict[str, Any], str]:
    event = await _open_camp(teacher, 0, "match")
    [option] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event["id"]])
    for name in ("Quinn A", "Quinn B"):
        player = await world.player(name)
        await register_family(
            db.db, player, event["id"], NewRegistration(player_id=player["playerId"], option_id=option["id"], photo_consent=True), f"race-{name}", None
        )
    view = await host_draws.make_draw(db.db, teacher, option["id"], "single_elimination", "random")
    match_id = view["rounds"][0]["matches"][0]["id"]
    return event, match_id


async def test_match_writes_wait_for_the_event_lock(database: db.Db) -> None:
    teacher = await _card_coach()
    event, match_id = await _drawn_match(database, teacher)
    async with tx() as t:
        await events_svc.require_event_row(t, event["id"], for_update=True)
        task = asyncio.create_task(host_draws.set_match_result(db.db, teacher, match_id, "completed", "a", [{"a": 6, "b": 4, "tiebreak": None}], None))
        await asyncio.sleep(0.5)
        assert not task.done()
    await asyncio.wait_for(task, 10)


async def test_concurrent_draw_writes_stay_clean(database: db.Db) -> None:
    teacher = await _card_coach()
    event, match_id = await _drawn_match(database, teacher)
    [option] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event["id"]])
    for _ in range(3):
        await asyncio.gather(
            host_draws.set_match_result(db.db, teacher, match_id, "completed", "a", [{"a": 6, "b": 4, "tiebreak": None}], None),
            host_draws.make_draw(db.db, teacher, option["id"], "single_elimination", "random"),
            host_draws.schedule_match(db.db, teacher, match_id, None, "Court 1"),
            host_draws.clear_match_result(db.db, teacher, match_id),
            return_exceptions=True,
        )
    view = await host_draws.get_draw(db.db, teacher, event["id"], option["id"])
    assert view["rounds"] and all("matches" in r for r in view["rounds"])
