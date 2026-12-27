import httpx

from app.core import db
from app.domains.chat.service.threads import direct_thread
from tests.stories.conftest import keyed
from tests.stories.test_camp_cancel_quote import _camp, _card_coach, _family_two, _in, _weekday


async def _bodies(thread_id: str) -> list[tuple[str, str]]:
    rows = await db.db.query("SELECT audience, body FROM messages WHERE conversation_id = $1 ORDER BY created_at, audience", [thread_id])
    return [(r["audience"], r["body"]) for r in rows]


async def _setup(api: httpx.AsyncClient) -> tuple[dict, dict[str, str], str, dict[str, str], list[str], str]:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    weekdays = [_weekday(5) % 7, _weekday(8) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=weekdays, methods=["venmo"])
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    regs = [r["id"] for r in made.json()["registrations"]]
    [order] = await db.db.query("SELECT order_id AS id FROM event_registrations WHERE id = $1", [regs[0]])
    [teacher] = await db.db.query('SELECT user_id AS "userId" FROM providers WHERE id = $1', [provider])
    [payer] = await db.db.query("SELECT booked_by_user_id AS id FROM event_registrations WHERE id = $1", [regs[0]])
    thread_id = await direct_thread(db.db, provider, payer["id"])
    return teacher, coach_headers, event_id, parent, regs, order["id"], thread_id


async def test_bill_reminder_posts_once_for_the_whole_bill(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, regs, order_id, thread_id = await _setup(api)
    before = await _bodies(thread_id)
    first = await api.post("/v1/coach/money/reminders", headers=keyed(coach_headers), json={"orderId": order_id})
    assert first.status_code == 200, first.text[:300]
    new = (await _bodies(thread_id))[len(before) :]
    assert [audience for audience, _ in new] == ["coach", "others"]
    assert all("Noah" in body and "Leo" in body and "$300" in body for _, body in new)
    from app.domains.payments.service.order_status import pending_groups

    [coach] = await db.db.query("SELECT user_id AS u, id AS p FROM providers WHERE id = (SELECT provider_id FROM event_registrations WHERE id = $1)", [regs[0]])
    groups = (await pending_groups(db.db, {"userId": coach["u"], "providerId": coach["p"]}, {"registrationIds": regs}, early=True))["groups"]
    row = next(g for g in groups if g["orderId"] == order_id)
    assert " and " in row["members"][0]["whenText"], row["members"][0]["whenText"]
    again = await api.post("/v1/coach/money/reminders", headers=keyed(coach_headers), json={"orderId": order_id})
    assert again.status_code != 200
    assert len(await _bodies(thread_id)) == len(before) + 2


async def test_confirm_and_refund_post_both_sides(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, parent, regs, _, thread_id = await _setup(api)
    sent = await api.post(f"/v1/registrations/{regs[0]}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    before = await _bodies(thread_id)
    got_it = await api.post(f"/v1/host/registrations/{regs[0]}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]
    new = (await _bodies(thread_id))[len(before) :]
    assert [audience for audience, _ in new] == ["coach", "others"]
    [paid] = await db.db.query("SELECT split_part(player_name, ' ', 1) AS name FROM event_registrations WHERE id = $1", [regs[0]])
    assert all(f"({paid['name']})" in body for _, body in new), new
    [told] = await db.db.query("SELECT body FROM notifications WHERE kind = 'payment.received'")
    assert f" for {paid['name']}’s " in told["body"], told


async def test_refund_sent_names_the_day(api: httpx.AsyncClient) -> None:
    _, coach_headers, event_id, parent, regs, _, thread_id = await _setup(api)
    sent = await api.post(f"/v1/registrations/{regs[0]}/mark-sent", headers=keyed(parent), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    got_it = await api.post(f"/v1/host/registrations/{regs[0]}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]
    [who] = await db.db.query("SELECT player_id AS id FROM event_registrations WHERE id = $1", [regs[0]])
    [first] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    asked = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": first["id"], "playerIds": [who["id"]]})
    assert asked.status_code == 200, asked.text[:300]
    [due] = await db.db.query("SELECT day_id AS id FROM refunds_due WHERE registration_id = $1 ORDER BY created_at DESC LIMIT 1", [regs[0]])
    assert due["id"] == first["id"]
    before = await _bodies(thread_id)
    confirmed = await api.post(f"/v1/host/registrations/{regs[0]}/refund-sent", headers=keyed(coach_headers), json={})
    assert confirmed.status_code == 200, confirmed.text[:300]
    new = (await _bodies(thread_id))[len(before) :]
    assert [audience for audience, _ in new] == ["coach", "others"]
    assert all("Winter Junior Camp" in body for _, body in new)
    from app.shared.time import format_date_time

    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    [starts] = await db.db.query("SELECT starts_at FROM event_days WHERE id = $1", [first["id"]])
    want = format_date_time(starts["starts_at"], ev["timezone"], {"hour": None, "minute": None})
    assert all(want in body for _, body in new), new
