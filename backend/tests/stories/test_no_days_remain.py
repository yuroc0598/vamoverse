import re

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_rain_on_chosen_days import _camp, _card, _coach, _family_cancels, _rain, _reg, _signed_up

GONE = "Winter Junior Camp was cancelled. No days remain."
NOTHING = "Nothing was booked or charged."


async def _page(api: httpx.AsyncClient, phone: dict[str, str], reg_id: str) -> dict:
    shown = await api.get(f"/v1/registrations/{reg_id}", headers=phone)
    assert shown.is_success, shown.text[:300]
    return shown.json()


async def _paying(api: httpx.AsyncClient, event_id: str, option_id: str) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    kid = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    phone = await on_the_phone(parent)
    body = {"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "card"}
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(phone), json=body)
    assert made.status_code == 201, made.text[:300]
    return phone, made.json()["registration"]["id"], re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)


async def _told(reg_id: str) -> list[str]:
    rows = await db.db.query("SELECT body FROM notifications WHERE link LIKE '%' || $1 || '%' ORDER BY created_at, id", [reg_id])
    return [row["body"] for row in rows]


async def test_the_last_day_is_cancelled_while_somebody_pays(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    phone, reg_id, payment = await _paying(api, event_id, option_id)
    for day in days[:2]:
        await _rain(api, coach, event_id, day)
        page = await _page(api, phone, reg_id)
        assert (page["registration"]["status"], page["notice"]) == ("held", None)
    await _rain(api, coach, event_id, days[2])
    for _ in range(2):
        page = await _page(api, phone, reg_id)
        assert page["registration"]["status"] == "expired"
        assert (page["headline"]["title"], page["headline"]["body"], page["notice"]) == (GONE, NOTHING, GONE)
        assert page["hold"] is None and page["paymentStopped"] is None and page["canPayBalance"] is False
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})).is_success
    [row] = await db.db.query("SELECT status, payment_intent_id AS intent FROM payments WHERE id = $1", [payment])
    assert row["status"] == "canceled"
    assert await _card(reg_id) == (22500, 703, 0)


async def test_nobody_waits_for_a_camp_without_days(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    await db.db.query("UPDATE events SET capacity = 1 WHERE id = $1", [event_id])
    phone, _, reg_id = await _signed_up(api, event_id, option_id, "Noah", "venmo")
    waiting_phone, _, waiting = await _signed_up(api, event_id, option_id, "Ava", "venmo")
    assert (await _reg(waiting))["status"] == "waitlisted"
    for day in days[:2]:
        await _rain(api, coach, event_id, day)
    assert (await _reg(waiting))["status"] == "waitlisted"
    asked = await api.get(f"/v1/host/events/{event_id}/days/{days[2]}/cancel-preview", headers=keyed(coach))
    assert asked.json()["question"]["waitlistCount"] == 1
    assert (await _reg(waiting))["status"] == "waitlisted"
    await _rain(api, coach, event_id, days[2])
    page = await _page(api, waiting_phone, waiting)
    assert page["registration"]["status"] == "expired"
    assert (page["headline"]["title"], page["headline"]["body"]) == (GONE, NOTHING)
    assert await _told(waiting) == [f"{GONE} Ava Kim was on the waitlist. Nothing was charged."]
    page = await _page(api, phone, reg_id)
    assert (page["headline"]["title"], page["headline"]["body"], page["balanceDueCents"]) == (GONE, None, 0)
    again = await api.post(f"/v1/registrations/{waiting}/join-waitlist", headers=keyed(waiting_phone))
    assert (again.status_code, again.json()["error"]["message"]) == (409, f"{GONE} {NOTHING}")


async def test_a_child_without_a_day_left_reads_it_while_the_camp_goes_on(api: httpx.AsyncClient) -> None:
    coach = await _coach(api)
    event_id, option_id, days = await _camp(api, coach, 12)
    phone, noah, reg_id = await _signed_up(api, event_id, option_id, "Noah", "card")
    other_phone, _, other = await _signed_up(api, event_id, option_id, "Ava", "card")
    await _family_cancels(api, phone, days[0], noah)
    await _family_cancels(api, phone, days[2], noah)
    await _rain(api, coach, event_id, days[1])
    paid, fee, back = await _card(reg_id)
    assert back == paid + fee
    assert (await _page(api, other_phone, other))["notice"] is None
    assert (await _page(api, other_phone, other))["headline"]["title"].startswith("You’re signed up")
