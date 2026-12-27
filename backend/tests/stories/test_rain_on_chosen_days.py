import re
from datetime import date, timedelta

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> dict[str, str]:
    coach_actor = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', safety_status = 'verified' WHERE id = $1", [coach_actor["providerId"]])
    headers = await on_the_phone(coach_actor)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return headers


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach: dict[str, str], first: int) -> tuple[str, str, list[str]]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(first), "endDate": _in(first + 2), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card", "venmo"],
            "pricing": {"mode": "full", "priceCents": 22500},
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach))).is_success
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return event_id, created.json()["options"][0]["id"], [d["id"] for d in days]


async def _signed_up(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, method: str) -> tuple[dict[str, str], str, str]:
    parent = await world.player(f"{name} Parent")
    kid = await world.junior(parent, f"{name} Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    if method == "card":
        payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
        await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return phone, kid["id"], made.json()["registration"]["id"]


async def _family_cancels(api: httpx.AsyncClient, phone: dict[str, str], day_id: str, kid: str) -> None:
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(phone), json={"dayId": day_id, "playerIds": [kid]})
    assert preview.is_success, preview.text[:300]
    body = {"dayId": day_id, "playerIds": [kid], "version": preview.json()["version"], "reasonKey": "sick"}
    done = await api.post("/v1/registrations/days/cancel", headers=keyed(phone), json=body)
    assert done.is_success, done.text[:300]


async def _rain(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str) -> dict:
    asked = await api.get(f"/v1/host/events/{event_id}/days/{day_id}/cancel-preview", headers=keyed(coach))
    assert asked.is_success, asked.text[:300]
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/cancel",
        headers=keyed(coach),
        json={"reasonKey": "weather", "version": asked.json()["question"]["version"]},
    )
    assert done.is_success, done.text[:300]
    assert done.json()["refundedCents"] == asked.json()["refundedCents"]
    return done.json()


async def _reg(reg_id: str) -> dict:
    [row] = await db.db.query(
        "SELECT status, price_cents AS price, balance_due_cents AS due, payment_status AS pay FROM event_registrations WHERE id = $1",
        [reg_id],
    )
    return row


async def _card(reg_id: str) -> tuple[int, int, int]:
    [row] = await db.db.query(
        "SELECT sum(amount_cents)::int AS paid, sum(processing_fee_cents)::int AS fee,"
        " sum(refund_requested_cents)::int + sum(fee_refund_requested_cents)::int AS back FROM payments WHERE registration_id = $1",
        [reg_id],
    )
    return row["paid"], row["fee"], row["back"]


async def test_rain_gives_each_family_the_share_of_their_own_day(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    noah_phone, noah, noah_reg = await _signed_up(api, event_id, option_id, "Noah", "card")
    _, _, ava_reg = await _signed_up(api, event_id, option_id, "Ava", "card")
    leo_phone, leo, leo_reg = await _signed_up(api, event_id, option_id, "Leo", "venmo")
    await _family_cancels(api, noah_phone, days[0], noah)
    await _family_cancels(api, leo_phone, days[2], leo)
    said = await _rain(api, coach, event_id, days[1])
    assert said["notified"] == 3
    paid, fee, back = await _card(noah_reg)
    assert (await _reg(noah_reg))["price"] == 7500
    assert (paid, fee, back) == (22500, 703, 15000 + 234 + 234)
    paid, fee, back = await _card(ava_reg)
    assert (await _reg(ava_reg))["price"] == 15000
    assert (paid, fee, back) == (22500, 703, 7500 + 234)
    leo_row = await _reg(leo_reg)
    assert leo_row["price"] == 7500 and leo_row["pay"] == "due"
    assert (leo_row["due"] if leo_row["due"] is not None else leo_row["price"]) == 7500


async def test_rain_on_the_only_day_a_child_has_left_gives_all_of_it_back(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    phone, noah, reg_id = await _signed_up(api, event_id, option_id, "Noah", "card")
    await _signed_up(api, event_id, option_id, "Ava", "card")
    await _family_cancels(api, phone, days[0], noah)
    await _family_cancels(api, phone, days[2], noah)
    await _rain(api, coach, event_id, days[1])
    paid, fee, back = await _card(reg_id)
    assert back == paid + fee
    seen = await api.get(f"/v1/registrations/{reg_id}", headers=phone)
    assert seen.is_success, seen.text[:300]
    assert (await _reg(reg_id))["price"] == 0


async def test_rain_keeps_a_late_fee_that_was_kept_before(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 4)
    phone, noah, reg_id = await _signed_up(api, event_id, option_id, "Noah", "venmo")
    await _family_cancels(api, phone, days[0], noah)
    assert (await _reg(reg_id))["price"] == 15000 + 3750
    await _rain(api, coach, event_id, days[1])
    row = await _reg(reg_id)
    assert row["price"] == 7500 + 3750
    assert (row["due"] if row["due"] is not None else row["price"]) == 7500 + 3750


@pytest.mark.parametrize("which", [0, 1, 2])
async def test_a_day_nobody_of_that_family_has_any_more_changes_nothing_for_them(api: httpx.AsyncClient, which: int) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    phone, noah, reg_id = await _signed_up(api, event_id, option_id, "Noah", "venmo")
    await _signed_up(api, event_id, option_id, "Ava", "venmo")
    await _family_cancels(api, phone, days[which], noah)
    before = await _reg(reg_id)
    said = await _rain(api, coach, event_id, days[which])
    assert said["notified"] == 1
    assert await _reg(reg_id) == before


async def test_cancel_everything_on_a_rainy_date_takes_the_camp_day_with_it(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    phone, noah, reg_id = await _signed_up(api, event_id, option_id, "Noah", "venmo")
    await _family_cancels(api, phone, days[0], noah)
    asked = await api.get(f"/v1/coach/days/{_in(13)}/cancel-preview", headers=keyed(coach))
    assert asked.is_success, asked.text[:300]
    body = {"reasonKey": "weather", "version": asked.json().get("version")}
    done = await api.post(f"/v1/coach/days/{_in(13)}/cancel", headers=keyed(coach), json={k: v for k, v in body.items() if v is not None})
    assert done.is_success, done.text[:300]
    assert done.json()["campDays"] == 1
    assert (await _reg(reg_id))["price"] == 7500
