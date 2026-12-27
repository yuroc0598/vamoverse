import re
from datetime import date

import httpx

from app.core import db
from app.domains.payments.service.camp_day_text import camp_days_text
from app.domains.schedule.service.day_cancel import cancel_provider_day, preview_day_cancel
from app.shared.events_format import event_days_label
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach' WHERE id = $1", [teacher["providerId"]])
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, headers


async def _camp(teacher: dict, late_pct: int = 0) -> dict:
    return await world.camp(
        teacher,
        methods=["card", "cash", "venmo"],
        audience="juniors",
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": late_pct},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )


async def _family() -> tuple[dict, dict]:
    dave = await world.player("Dave Parent")
    return dave, await world.junior(dave, "Noah Kim", 2015)


async def _cancel_middle(teacher: dict) -> None:
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(3))
    await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], world.in_days(3), None, {"version": preview["version"], "reasonKey": "weather"})


async def _days(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    return [r["day"] for r in rows]


def _want(days: list[str]) -> str:
    first = date.fromisoformat(days[0]).year
    labels = [event_days_label([day]) for day in days]
    shown = [label if date.fromisoformat(day).year == first else f"{label}, {date.fromisoformat(day).year}" for label, day in zip(labels, days, strict=True)]
    return f"For {shown[0]}, {shown[1]} and {shown[2]}"


async def _want_fee_text(reg_id: str, event_id: str) -> str:
    [reg] = await db.db.query('SELECT billed_day_starts AS "billed", billed_late_day_starts AS "late" FROM event_registrations WHERE id = $1', [reg_id])
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    camp = [r["startsAt"] for r in await db.db.query('SELECT starts_at AS "startsAt" FROM event_days WHERE event_id = $1', [event_id])]
    late = sorted(set(reg["late"] or []))
    booked = [day for day in sorted(reg["billed"] or []) if day not in late]
    late_text = f"{camp_days_text(late, ev['timezone'], camp)} {'late fee' if len(reg['late'] or []) == 1 else 'late fees'}"
    return f"{camp_days_text(booked, ev['timezone'], camp)} + {late_text}" if booked else late_text


async def _paid_for_text(api: httpx.AsyncClient, viewer: dict, teacher: dict) -> str:
    ledger = await api.get("/v1/money/ledger", headers=await on_the_phone(viewer))
    assert ledger.status_code == 200, ledger.text[:300]
    rows = [r for m in ledger.json()["completed"] for r in m["rows"] if r["kind"] == "registration" and r["state"] == "paid"]
    assert len(rows) == 1
    return rows[0]["forText"]


async def _pay_card(api: httpx.AsyncClient, event_id: str, option_id: str, dave: dict, noah: dict) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    return made.json()["registrations"][0]["id"]


async def test_card_receipt_freezes_billed_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    await _pay_card(api, event_id, option_id, dave, noah)
    await _cancel_middle(teacher)
    days = await _days(event_id)
    assert await _paid_for_text(api, dave, teacher) == _want(days)
    assert await _paid_for_text(api, teacher, teacher) == _want(days)


async def test_card_cancel_before_pay_names_kept_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    await _cancel_middle(teacher)
    await _pay_card(api, event_id, option_id, dave, noah)
    days = await _days(event_id)
    want = f"For {event_days_label([days[0], days[2]])}"
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want


async def test_mark_paid_freezes_billed_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registrations"][0]["id"]
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(headers), json={"method": "cash"})
    assert marked.is_success, marked.text[:300]
    await _cancel_middle(teacher)
    days = await _days(event_id)
    assert await _paid_for_text(api, dave, teacher) == _want(days)
    assert await _paid_for_text(api, teacher, teacher) == _want(days)
    lines = await db.db.query("SELECT body FROM messages WHERE subject_id = $1 AND update_kind = 'payment_received'", [reg_id])
    assert lines and event_days_label([days[1]]) in (lines[0]["body"] or "")


async def test_late_fee_freezes_kept_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, late_pct=50)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registrations"][0]["id"]
    await _cancel_middle(teacher)
    preview = await api.post("/v1/registrations/cancel-preview", headers=keyed(await on_the_phone(dave)), json={"eventId": event_id, "playerIds": [noah["id"]]})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/cancel",
        headers=keyed(await on_the_phone(dave)),
        json={"eventId": event_id, "playerIds": [noah["id"]], "reasonKey": "sick", "version": preview.json()["version"]},
    )
    assert cancelled.is_success, cancelled.text[:300]
    opened = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(dave)))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    days = await _days(event_id)
    want = f"{event_days_label([days[0], days[2]])} late fees"
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want


async def test_late_fee_on_the_bill_stands_beside_the_paid_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, late_pct=50)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registrations"][0]["id"]
    [last] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at DESC LIMIT 1", [event_id])
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=await on_the_phone(dave), json={"dayId": last["id"], "playerIds": [noah["id"]]})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(await on_the_phone(dave)),
        json={"dayId": last["id"], "playerIds": [noah["id"]], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert cancelled.is_success, cancelled.text[:300]
    opened = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(dave)))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    days = await _days(event_id)
    assert len(days) == 3
    want = await _want_fee_text(reg_id, event_id)
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want


async def test_payment_details_keep_a_day_cancelled_after_paying(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": kid["id"], "optionId": option_id} for kid in (noah, leo)], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations WHERE event_id = $1", [event_id])

    async def billed() -> list[tuple[bool, bool]]:
        shown = await api.get(f"/v1/orders/{order['id']}/payment", headers=await on_the_phone(dave))
        assert shown.status_code == 200, shown.text[:300]
        return [(line["billed"], line["cancelled"]) for line in shown.json()["lines"]]

    assert await billed() == [(True, False)] * 6
    sent = await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(await on_the_phone(dave)), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _cancel_middle(teacher)
    assert await billed() == [(True, False), (True, True), (True, False)] * 2


async def test_payment_details_leave_out_a_day_cancelled_before_paying(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": kid["id"], "optionId": option_id} for kid in (noah, leo)], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    await _cancel_middle(teacher)
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations WHERE event_id = $1", [event_id])
    shown = await api.get(f"/v1/orders/{order['id']}/payment", headers=await on_the_phone(dave))
    assert [line["billed"] for line in shown.json()["lines"]] == [True, False, True] * 2, shown.text[:500]


async def test_payment_details_keep_the_days_of_the_report_when_one_moves(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": kid["id"], "optionId": option_id} for kid in (noah, leo)], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [order] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations WHERE event_id = $1", [event_id])

    async def shown() -> list[str]:
        read = await api.get(f"/v1/orders/{order['id']}/payment", headers=await on_the_phone(dave))
        return [line["whenText"] for line in read.json()["lines"]]

    before = await shown()
    sent = await api.post(f"/v1/orders/{order['id']}/mark-sent", headers=keyed(await on_the_phone(dave)), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    first = (await _days(event_id))[0]
    await db.db.query("UPDATE event_days SET starts_at = starts_at + interval '9 days', ends_at = ends_at + interval '9 days' WHERE id = $1", [first])
    assert await shown() == before
