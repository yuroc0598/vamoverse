import re

import httpx

from app.core import db
from app.domains.events.service import event_public as public_svc
from app.domains.events.service import events as events_svc
from app.domains.payments.service.camp_day_text import camp_days_text
from app.shared.events_format import event_days_label
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_camp_billed_freeze import _camp, _coach, _family, _paid_for_text


async def _move_day(day_id: str, days_delta: int) -> None:
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at + ($2 || ' days')::interval, ends_at = ends_at + ($2 || ' days')::interval,"
        " date = date + $2 WHERE id = $1",
        [day_id, days_delta],
    )


async def _days(event_id: str) -> list[dict]:
    return await db.db.query("SELECT id, date::text AS day FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])


async def _want_for(reg_id: str, event_id: str) -> str:
    [reg] = await db.db.query('SELECT billed_day_starts AS "starts", billed_day_ids AS ids FROM event_registrations WHERE id = $1', [reg_id])
    [ev] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [event_id])
    if reg["starts"]:
        starts = reg["starts"]
    else:
        ids = reg["ids"] or [d["id"] for d in await db.db.query("SELECT id FROM event_days WHERE event_id = $1", [event_id])]
        rows = await db.db.query('SELECT starts_at AS "startsAt" FROM event_days WHERE id = ANY($1)', [ids])
        starts = [r["startsAt"] for r in rows]
    return f"For {camp_days_text(sorted(starts), ev['timezone'])}"


async def _report(api: httpx.AsyncClient, dave: dict, reg_id: str) -> None:
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(dave)), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]


async def _got_it(api: httpx.AsyncClient, headers: dict, reg_id: str) -> None:
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(headers), json={"method": "venmo"})
    assert paid.status_code == 200, paid.text[:300]


async def _bodies(reg_id: str, kind: str) -> list[str]:
    rows = await db.db.query("SELECT body FROM messages WHERE subject_id = $1 AND update_kind = $2 ORDER BY audience", [reg_id, kind])
    return [r["body"] or "" for r in rows]


async def _no_family(db_: db.Db, actor: object) -> list:
    return []


async def _signup(api: httpx.AsyncClient, dave: dict, noah: dict, event_id: str, option_id: str, method: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["registrations"][0]["id"]


async def test_report_move_keeps_old_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    reg_id = await _signup(api, dave, noah, event_id, option_id, "venmo")
    old = await _days(event_id)
    old_labels = [event_days_label([d["day"]]) for d in old]
    await _report(api, dave, reg_id)
    await _move_day(old[0]["id"], -1)
    moved = await _days(event_id)
    new_label = event_days_label([moved[0]["day"]])
    assert new_label != old_labels[0]
    pending = await api.get("/v1/money/ledger", headers=await on_the_phone(dave))
    rows = [r for r in pending.json()["pending"] if r["kind"] == "registration"]
    assert rows and old_labels[0] in (rows[0]["dateText"] or "") and new_label not in (rows[0]["dateText"] or "")
    coach_pending = await api.get("/v1/money/ledger", headers=await on_the_phone(teacher))
    coach_rows = [r for r in coach_pending.json()["pending"] if r["kind"] == "registration"]
    got_it = [a for a in coach_rows[0]["actions"] if a["key"] == "gotIt"]
    assert got_it and old_labels[0] in (got_it[0]["confirm"] or "") and new_label not in (got_it[0]["confirm"] or "")
    await _got_it(api, headers, reg_id)
    want = await _want_for(reg_id, event_id)
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want
    for body in await _bodies(reg_id, "payment_sent"):
        assert old_labels[0] in body and new_label not in body
    for body in await _bodies(reg_id, "payment_received"):
        assert old_labels[0] in body and new_label not in body
    event = await events_svc.get_event_row(db.db, event_id)
    assert event is not None
    page = await public_svc.event_public(db.db, event_id, None, _no_family)  # type: ignore[arg-type]
    day_labels = " ".join(d["date"] for d in page["days"])
    assert moved[0]["day"] in day_labels and old[0]["day"] not in day_labels
    option_text = " ".join(o["daysText"] or "" for o in page["options"])
    assert new_label in option_text and old_labels[0] not in option_text


async def test_second_move_and_cancel_keep_freeze(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    reg_id = await _signup(api, dave, noah, event_id, option_id, "venmo")
    old = await _days(event_id)
    await _report(api, dave, reg_id)
    await _move_day(old[0]["id"], -1)
    await _move_day(old[0]["id"], 5)
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [old[1]["id"]])
    await _got_it(api, headers, reg_id)
    want = await _want_for(reg_id, event_id)
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want


async def test_card_move_keeps_old_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    old = await _days(event_id)
    await _move_day(old[0]["id"], -1)
    [reg] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, noah["id"]])
    want = await _want_for(reg["id"], event_id)
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want


async def test_old_rows_without_frozen_times_read_live(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await _coach(api)
    camp = await _camp(teacher)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    reg_id = await _signup(api, dave, noah, event_id, option_id, "venmo")
    old = await _days(event_id)
    await db.db.query("UPDATE event_registrations SET billed_day_ids = $1 WHERE id = $2", [[d["id"] for d in old], reg_id])
    await _move_day(old[0]["id"], -1)
    await _got_it(api, headers, reg_id)
    want = await _want_for(reg_id, event_id)
    assert await _paid_for_text(api, dave, teacher) == want


async def test_late_fee_move_keeps_old_fee_day(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await world.camp(
        teacher,
        methods=["card", "cash", "venmo"],
        audience="juniors",
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave, noah = await _family()
    reg_id = await _signup(api, dave, noah, event_id, option_id, "venmo")
    old = await _days(event_id)
    assert len(old) == 2
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=keyed(await on_the_phone(dave)), json={"dayId": old[1]["id"]})
    assert preview.is_success, preview.text[:300]
    cancelled = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(await on_the_phone(dave)),
        json={"dayId": old[1]["id"], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert cancelled.is_success, cancelled.text[:300]
    opened = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(await on_the_phone(dave)))
    assert opened.is_success, opened.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", opened.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    await _move_day(old[1]["id"], -2)
    old_labels = [event_days_label([d["day"]]) for d in old]
    want = f"{old_labels[0]} + {old_labels[1]} late fee"
    assert await _paid_for_text(api, dave, teacher) == want
    assert await _paid_for_text(api, teacher, teacher) == want
