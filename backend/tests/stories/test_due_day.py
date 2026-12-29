import datetime

import httpx

from app.core import db
from app.shared.time_display import format_date_time
from tests import world
from tests.api.people import on_the_phone

ZONE = "America/Los_Angeles"


def _day(at, zone: str = ZONE) -> str:
    return format_date_time(at, zone, {"hour": None, "minute": None})


async def _failed(api: httpx.AsyncClient, methods=("card",)) -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [coach["providerId"]])
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_due1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [coach["providerId"]]
    )
    lesson = await world.lesson(
        coach,
        kind="private",
        title="Due private",
        capacity=1,
        methods=list(methods),
        cardTiming="after_session",
        priceCents=9000,
        startDate=world.in_days(2),
        startTime="10:00",
    )
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]["id"]
    maya = await world.player("Maya Due")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    assert done.status_code == 201, done.text[:200]
    booking_id = done.json()["booking"]["id"]
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '99 hours', ends_at = now() - interval '98 hours' WHERE id = $1", [session])
    await db.db.query("UPDATE bookings SET status = 'attended', payment_status = 'failed', charge_failed_at = now() WHERE id = $1", [booking_id])
    [row] = await db.db.query(
        "SELECT s.ends_at + interval '2 hours' AS deadline, o.timezone FROM bookings b JOIN sessions s ON s.id = b.session_id "
        "JOIN offerings o ON o.id = b.offering_id WHERE b.id = $1",
        [booking_id],
    )
    return {"coach": coach, "maya": maya, "booking": booking_id, "deadline": row["deadline"], "zone": row["timezone"]}


async def _bill(api: httpx.AsyncClient, maya, booking_id: str) -> dict:
    found = await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))
    assert found.status_code == 200, found.text[:200]
    return next(i for i in found.json()["items"] if i["bookingId"] == booking_id)


async def _headline(api: httpx.AsyncClient, maya, booking_id: str) -> str:
    found = await api.get(f"/v1/bookings/{booking_id}", headers=await on_the_phone(maya))
    assert found.status_code == 200, found.text[:200]
    return found.json()["headline"]["body"]


async def test_due_day_is_charge_day(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    today = _day(world.now_utc())
    assert _day(made["deadline"], made["zone"]) != today
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {today}"
    assert f"Was due {today}." in await _headline(api, made["maya"], made["booking"])


async def test_due_day_stays_charge_deadline(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    await db.db.query("UPDATE bookings SET charge_failed_at = $2::timestamptz - interval '2 days' WHERE id = $1", [made["booking"], made["deadline"]])
    day = _day(made["deadline"], made["zone"])
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {day}"
    assert f"Was due {day}." in await _headline(api, made["maya"], made["booking"])


async def test_due_day_falls_back_to_lesson_deadline(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    await db.db.query("UPDATE bookings SET charge_failed_at = NULL WHERE id = $1", [made["booking"]])
    day = _day(made["deadline"], made["zone"])
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {day}"
    assert f"Was due {day}." in await _headline(api, made["maya"], made["booking"])
    summary = await api.get("/v1/coach/money/summary", headers=await on_the_phone(made["coach"]))
    assert made["booking"] in [o["bookingId"] for o in summary.json()["owed"]]
    reminded = await api.post(
        "/v1/coach/money/reminders", headers={**await on_the_phone(made["coach"]), "Idempotency-Key": "due-remind-01"}, json={"bookingId": made["booking"]}
    )
    assert reminded.status_code in (200, 201), reminded.text[:200]


async def test_at_booking_failure_keeps_pay_by(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    await db.db.query("UPDATE bookings SET card_timing = 'at_booking', charge_failed_at = NULL WHERE id = $1", [made["booking"]])
    [row] = await db.db.query(
        "SELECT pr.cancel_window_hours AS hours FROM bookings b JOIN providers pr ON pr.id = b.provider_id WHERE b.id = $1", [made["booking"]]
    )
    [start] = await db.db.query("SELECT starts_at AS at FROM sessions s JOIN bookings b ON b.session_id = s.id WHERE b.id = $1", [made["booking"]])

    day = _day(start["at"] - datetime.timedelta(hours=row["hours"]), made["zone"])
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {day}"
    assert f"Was due {day}." in await _headline(api, made["maya"], made["booking"])


async def test_blocked_charge_dues_today(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    assert await db.db.query("SELECT 1 FROM payments WHERE booking_id = $1 AND status = 'failed'", [made["booking"]]) == []
    today = _day(world.now_utc())
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {today}"
    assert f"Was due {today}." in await _headline(api, made["maya"], made["booking"])


async def test_mark_unmark_keeps_charge_day(api: httpx.AsyncClient) -> None:
    made = await _failed(api)
    await db.db.query("UPDATE bookings SET charge_failed_at = now() - make_interval(days => 2) WHERE id = $1", [made["booking"]])
    [failed] = await db.db.query("SELECT charge_failed_at AS at FROM bookings WHERE id = $1", [made["booking"]])
    coach_phone = await on_the_phone(made["coach"])
    marked = await api.post(
        f"/v1/coach/bookings/{made['booking']}/mark-paid", headers={**coach_phone, "Idempotency-Key": "due-mark-01"}, json={"method": "cash"}
    )
    assert marked.status_code == 200, marked.text[:200]
    undone = await api.post(f"/v1/coach/bookings/{made['booking']}/undo-mark-paid", headers={**coach_phone, "Idempotency-Key": "due-unmark-01"}, json={})
    assert undone.status_code == 200, undone.text[:200]
    assert (await _bill(api, made["maya"], made["booking"]))["dueText"] == f"Was due {_day(failed['at'])}"


async def test_switch_to_venmo_keeps_charge_day(api: httpx.AsyncClient) -> None:
    made = await _failed(api, methods=("card", "venmo"))
    await db.db.query("UPDATE bookings SET charge_failed_at = now() - make_interval(days => 2) WHERE id = $1", [made["booking"]])
    [failed] = await db.db.query("SELECT charge_failed_at AS at FROM bookings WHERE id = $1", [made["booking"]])
    changed = await api.put(
        f"/v1/bookings/{made['booking']}/pay-method", headers={**await on_the_phone(made["maya"]), "Idempotency-Key": "due-change-01"}, json={"method": "venmo"}
    )
    assert changed.status_code == 200, changed.text[:200]
    bill = await _bill(api, made["maya"], made["booking"])
    assert (bill["method"], bill["dueText"]) == ("venmo", f"Was due {_day(failed['at'])}")


async def test_after_lesson_card_owed_until_tried(api: httpx.AsyncClient) -> None:
    coach = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', stripe_account_id = 'acct_due2', charges_enabled = true, payouts_enabled = true WHERE id = $1",
        [coach["providerId"]],
    )
    lesson = await world.lesson(
        coach,
        kind="private",
        title="Later private",
        capacity=1,
        methods=["card"],
        cardTiming="after_session",
        priceCents=9000,
        startDate=world.in_days(2),
        startTime="10:00",
    )
    session = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]]))[0]["id"]
    maya = await world.player("Maya Later")
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [maya["userId"]])
    done = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session, "method": "card"})
    booking_id = done.json()["booking"]["id"]
    await db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = $1", [booking_id])
    found = await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))
    [owed_now] = [i for i in (found.json() or {}).get("items") or [] if i["bookingId"] == booking_id]
    assert (owed_now["scheduled"], owed_now["method"], owed_now["cardFailed"]) == (False, "card", False)
    assert (owed_now["amountCents"], owed_now["howText"], owed_now["chargeAt"]) == (9300, "Pay by card", None)
    assert owed_now["dueText"].startswith("Pay by ")
    roster = await api.get(f"/v1/coach/sessions/{session}/roster", headers=await on_the_phone(coach))
    assert roster.status_code == 200, roster.text[:200]
    await db.db.query("UPDATE bookings SET payment_status = 'failed', charge_failed_at = now() WHERE id = $1", [booking_id])
    [owed] = [i for i in (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()["items"] if i["bookingId"] == booking_id]
    assert (owed["scheduled"], owed["method"], owed["cardFailed"]) == (False, "card", True)
    assert (owed["amountCents"], owed["howText"]) == (9300, "Pay by card")
