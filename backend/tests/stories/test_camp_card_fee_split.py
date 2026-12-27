from __future__ import annotations

import re

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.test_camp_spot_fees import _camp, _card_coach, _family_two, _in, _pay_order, _weekday


async def _move_first_to_second_3pm(event_id: str) -> tuple[str, str]:
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    first, second = days[0], days[1]
    await db.db.query(
        "UPDATE event_days SET starts_at = date_trunc('day', $2::timestamptz) + interval '15 hours', ends_at = date_trunc('day', $2::timestamptz)"
        " + interval '18 hours', date = ($2::timestamptz AT TIME ZONE 'UTC')::date, moved_from_start = $3, moved_from_end = $3 WHERE id = $1",
        [first["id"], second["starts_at"], first["starts_at"]],
    )
    return first["id"], second["id"]


async def _place_two(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, noah_id: str, leo_id: str):
    return await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )


async def test_moved_day_keeps_creation_order_for_odd_cents(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    moved_id, _ = await _move_first_to_second_3pm(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    await _pay_order(api, await _place_two(api, parent, event_id, option_id, noah_id, leo_id))
    rows = await db.db.query(
        "SELECT d.id, f.fee_share_cents AS fee FROM event_spot_fees f JOIN event_days d ON d.id = f.day_id"
        " JOIN event_registrations r ON r.id = f.registration_id WHERE r.event_id = $1 ORDER BY r.order_position, r.created_at, r.id",
        [event_id],
    )
    assert [r["fee"] for r in rows if r["id"] == moved_id] == [231, 231]
    assert sum(r["fee"] for r in rows if r["id"] == moved_id) + 7500 * 2 == 15462


async def test_unmoved_three_days_split_as_before(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(11), 15000, weekdays=[_weekday(9), _weekday(10), _weekday(11)])
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(parent), json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "card"}
    )
    await _pay_order(api, made)
    rows = await db.db.query(
        "SELECT f.fee_share_cents AS fee FROM event_spot_fees f JOIN event_days d ON d.id = f.day_id"
        " JOIN event_registrations r ON r.id = f.registration_id WHERE r.event_id = $1 ORDER BY d.starts_at, d.id",
        [event_id],
    )
    assert [r["fee"] for r in rows] == [159, 159, 161]


async def test_second_charge_alone_carries_the_whole_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach, _in(9), _in(12), 17000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    made = await _place_two(api, parent, event_id, option_id, noah_id, leo_id)
    assert made.status_code == 201, made.text[:300]
    regs = made.json()["registrations"]
    [noah_pay] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [regs[0]["id"]])
    together = await db.db.query(
        "SELECT amount_cents, processing_fee_cents FROM payments WHERE registration_id = ANY($1) AND status = 'pending'", [[r["id"] for r in regs]]
    )
    assert sum(p["amount_cents"] + p["processing_fee_cents"] for p in together) == 35047
    reopened = await api.post(f"/v1/registrations/{regs[0]['id']}/checkout", headers=keyed(parent))
    assert reopened.is_success, reopened.text[:300]
    assert re.search(r"id=(pay_[0-9a-f]+)", reopened.json()["checkoutUrl"]).group(1) == noah_pay["id"]
    [leo_pay] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending'", [regs[1]["id"]])
    await db.db.query("UPDATE payments SET status = 'succeeded' WHERE id = $1", [leo_pay["id"]])
    await db.db.query("UPDATE event_registrations SET status = 'confirmed', payment_status = 'paid' WHERE id = $1", [regs[1]["id"]])
    solo = await api.post(f"/v1/registrations/{regs[0]['id']}/checkout", headers=keyed(parent))
    assert solo.is_success, solo.text[:300]
    [noah_solo] = await db.db.query(
        "SELECT amount_cents, processing_fee_cents FROM payments WHERE registration_id = $1 AND status = 'pending'", [regs[0]["id"]]
    )
    assert (noah_solo["amount_cents"], noah_solo["processing_fee_cents"]) == (17000, 539)
