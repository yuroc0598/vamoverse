from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _world(api: httpx.AsyncClient, database: db.Db) -> dict:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    camp = await people.make_camp(api, thead, methods=["venmo"], options=[{"label": "Mon-Wed", "priceCents": 24000}], title="Junior Camp")
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Mia Kim", 2016)
    made = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"optionId": camp["option_id"], "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        timeout=120.0,
    )
    assert made.status_code in (200, 201), made.text[:300]
    return {"teacher": teacher, "thead": thead, "dave": dave, "registration": made.json()["registration"]["id"]}


async def _thread(api: httpx.AsyncClient, tribe: dict) -> str:
    opened = await api.post(
        "/v1/threads",
        headers={**keyed(await on_the_phone(tribe["dave"])), "Idempotency-Key": uuid4().hex},
        json={"providerId": tribe["teacher"]["providerId"]},
        timeout=120.0,
    )
    assert opened.status_code == 201, opened.text[:300]
    return opened.json()["threadId"]


async def _lines(database: db.Db, thread: str) -> list:
    return await database.query(
        'SELECT audience, body, recipient_user_id AS recipient, subject_type AS "subjectType", subject_id AS "subjectId"'
        " FROM messages WHERE conversation_id = $1 AND kind = 'update' ORDER BY audience",
        [thread],
    )


async def _counts(database: db.Db) -> dict:
    async def one(sql: str) -> int:
        [row] = await database.query(sql)
        return int(row["n"])

    return {
        "reminders": await one("SELECT count(*) AS n FROM payment_reminders"),
        "notices": await one("SELECT count(*) AS n FROM notifications WHERE kind = 'payment.reminder'"),
        "updates": await one("SELECT count(*) AS n FROM messages WHERE kind = 'update'"),
        "threads": await one("SELECT count(*) AS n FROM conversations WHERE kind = 'direct'"),
    }


async def _pending(api: httpx.AsyncClient, who: dict) -> dict:
    ledger = await api.get("/v1/money/ledger", headers=keyed(await on_the_phone(who)), params={"timezone": "America/Los_Angeles"}, timeout=120.0)
    assert ledger.status_code == 200, ledger.text[:300]
    return ledger.json()["pending"][0]


async def _remind(api: httpx.AsyncClient, teacher_headers: dict, registration: str) -> httpx.Response:
    return await api.post(
        "/v1/coach/money/reminders",
        headers={**teacher_headers, "Idempotency-Key": uuid4().hex},
        json={"registrationId": registration},
        timeout=120.0,
    )


async def _seen(api: httpx.AsyncClient, who: dict, thread: str) -> list:
    read = await api.get(f"/v1/threads/{thread}/messages", headers=keyed(await on_the_phone(who)), timeout=120.0)
    assert read.status_code == 200, read.text[:300]
    return [m for m in read.json()["messages"] if m.get("update")]


async def test_accepted_reminder_writes_notice_and_a_line_per_side(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    assert (await _pending(api, tribe["teacher"]))["remindedText"] is None
    assert [a["key"] for a in (await _pending(api, tribe["teacher"]))["actions"]] == ["gotIt", "remind"]
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    assert await _counts(database) == {"reminders": 1, "notices": 1, "updates": 4, "threads": 1}
    lines = await _lines(database, thread)
    assert [(line["recipient"], line["subjectType"], line["subjectId"]) for line in lines] == [
        (tribe["teacher"]["userId"], "registration", tribe["registration"]),
        (tribe["teacher"]["userId"], "registration", tribe["registration"]),
        (tribe["dave"]["userId"], "registration", tribe["registration"]),
        (tribe["dave"]["userId"], "registration", tribe["registration"]),
    ]
    coach_bodies = [line["body"] for line in lines if line["audience"] == "coach"]
    others_bodies = [line["body"] for line in lines if line["audience"] == "others"]
    assert len(coach_bodies) == 2 and len(others_bodies) == 2
    assert sum(body.startswith("Mia signed up for Junior Camp · ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("Reminder: $240 for Junior Camp (Mia), ") for body in coach_bodies) == 1
    assert sum(body.startswith("Mia signed up for Junior Camp · ") and body.endswith(".") for body in others_bodies) == 1
    assert sum(body.startswith("Reminder: $240 for Junior Camp (Mia), ") for body in others_bodies) == 1
    assert [body for body in others_bodies if body.startswith("Mia signed up")] == [body for body in coach_bodies if body.startswith("Mia signed up")]
    assert [body for body in others_bodies if body.startswith("Reminder:")] == [body for body in coach_bodies if body.startswith("Reminder:")]
    coach_sees = await _seen(api, tribe["teacher"], thread)
    dave_sees = await _seen(api, tribe["dave"], thread)
    assert len(coach_sees) == 2 and len(dave_sees) == 2
    assert coach_sees[-1]["update"]["kind"] == "payment_remind"
    assert coach_sees[-1]["update"]["action"] == {"label": "View payment", "path": "/money"}
    assert dave_sees[-1]["update"]["kind"] == "payment_remind"
    row = await _pending(api, tribe["teacher"])
    assert row["remindedText"].startswith("Reminded ")
    assert [a["key"] for a in row["actions"]] == ["gotIt"]
    assert (await _pending(api, tribe["dave"]))["remindedText"] is None


async def test_retry_refused_one_reminder_per_payment(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    before = await _counts(database)
    retry = await _remind(api, tribe["thead"], tribe["registration"])
    assert retry.json()["error"]["details"]["reason"] == "already_reminded"
    assert await _counts(database) == before
    await database.query("UPDATE payment_reminders SET sent_at = sent_at - interval '25 hours'")
    again = await _remind(api, tribe["thead"], tribe["registration"])
    assert again.json()["error"]["details"]["reason"] == "already_reminded"
    assert await _counts(database) == before
    assert len(await _lines(database, thread)) == 4


async def test_signup_opened_chat_gets_the_reminder_lines(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    assert await _counts(database) == {"reminders": 1, "notices": 1, "updates": 4, "threads": 1}
    assert (await _pending(api, tribe["teacher"]))["remindedText"].startswith("Reminded ")


async def test_blocked_family_reminder_is_refused_and_records_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    await database.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [tribe["teacher"]["providerId"], tribe["dave"]["userId"]])
    refused = await _remind(api, tribe["thead"], tribe["registration"])
    assert refused.status_code == 403, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "blocked"
    assert refused.json()["error"]["message"] == "You can't send Dave a reminder. Nothing was sent."
    assert await _counts(database) == {"reminders": 0, "notices": 0, "updates": 2, "threads": 1}
    assert len(await _lines(database, thread)) == 2


async def test_unshowable_line_or_failing_chat_never_rolls_back(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    await database.query("UPDATE users SET display_name = ' ' WHERE id = $1", [tribe["dave"]["userId"]])
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    assert await _counts(database) == {"reminders": 1, "notices": 1, "updates": 2, "threads": 1}
    assert len(await _lines(database, thread)) == 2
    other = await _world(api, database)
    await database.query("DELETE FROM messages WHERE kind = 'update'")
    await database.query("ALTER TABLE messages ADD CONSTRAINT no_updates_for_test CHECK (kind <> 'update')")
    try:
        assert (await _remind(api, other["thead"], other["registration"])).status_code == 200
    finally:
        await database.query("ALTER TABLE messages DROP CONSTRAINT no_updates_for_test")
    assert await _counts(database) == {"reminders": 2, "notices": 2, "updates": 0, "threads": 2}
    assert await _lines(database, thread) == []


async def test_control_character_title_cleaned_for_line(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    await database.query("UPDATE events SET title = $1", ["Junior\a Camp"])
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    lines = await _lines(database, thread)
    assert [(line["audience"], line["recipient"]) for line in lines] == [
        ("coach", tribe["teacher"]["userId"]),
        ("coach", tribe["teacher"]["userId"]),
        ("others", tribe["dave"]["userId"]),
        ("others", tribe["dave"]["userId"]),
    ]
    coach_bodies = [line["body"] for line in lines if line["audience"] == "coach"]
    others_bodies = [line["body"] for line in lines if line["audience"] == "others"]
    assert sum(body.startswith("Mia signed up for Junior Camp · ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("Reminder: $240 for Junior Camp (Mia), ") for body in coach_bodies) == 1
    assert sum(body.startswith("Mia signed up for Junior Camp · ") and body.endswith(".") for body in others_bodies) == 1
    assert sum(body.startswith("Reminder: $240 for Junior Camp (Mia), ") for body in others_bodies) == 1
    assert all("\a" not in line["body"] for line in lines)
    assert (await _counts(database))["reminders"] == 1


async def test_foreign_people_refused_and_cannot_read(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    other, _ = await people.coach("Sam Okafor")
    stranger, _ = await people.player("Olive Out")
    before = await _counts(database)
    foreign_coach = await _remind(api, keyed(await on_the_phone(other)), tribe["registration"])
    assert foreign_coach.status_code == 404, foreign_coach.text[:200]
    foreign_payer = await _remind(api, keyed(await on_the_phone(tribe["dave"])), tribe["registration"])
    assert foreign_payer.status_code != 200
    assert await _counts(database) == before
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    stranger_read = await api.get(f"/v1/threads/{thread}/messages", headers=keyed(await on_the_phone(stranger)), timeout=120.0)
    assert stranger_read.status_code != 200
    stranger_ledger = await api.get("/v1/money/ledger", headers=keyed(await on_the_phone(stranger)), params={"timezone": "America/Los_Angeles"}, timeout=120.0)
    assert stranger_ledger.json()["pending"] == []
    other_ledger = await api.get("/v1/money/ledger", headers=keyed(await on_the_phone(other)), params={"timezone": "America/Los_Angeles"}, timeout=120.0)
    assert other_ledger.json()["pending"] == []


async def test_order_remind_one_notice_with_lines_and_indicator(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    camp = await people.make_camp(
        api, thead, methods=["venmo"], options=[{"label": "Mon-Wed", "priceCents": 24000}], title="Junior Camp", audience="juniors", capacity=10
    )
    dave, _ = await people.player("Dave Kim")
    mia = await junior(dave, "Mia Kim", 2016)
    leo = await junior(dave, "Leo Kim", 2015)
    made = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={
            "photoConsent": True,
            "method": "venmo",
            "entries": [{"playerId": mia["id"], "optionId": camp["option_id"]}, {"playerId": leo["id"], "optionId": camp["option_id"]}],
        },
        timeout=120.0,
    )
    assert made.status_code == 201, made.text[:300]
    order_id = made.json()["order"]["id"]
    opened = await api.post(
        "/v1/threads",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"providerId": teacher["providerId"]},
        timeout=120.0,
    )
    assert opened.status_code == 201, opened.text[:300]
    thread = opened.json()["threadId"]
    reminded = await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"orderId": order_id}, timeout=120.0)
    assert reminded.status_code == 200, reminded.text[:300]
    assert await _counts(database) == {"reminders": 2, "notices": 1, "updates": 4, "threads": 1}
    rows = await _lines(database, thread)
    assert [row["audience"] for row in rows] == ["coach", "coach", "others", "others"]
    coach_bodies = [row["body"] for row in rows if row["audience"] == "coach"]
    others_bodies = [row["body"] for row in rows if row["audience"] == "others"]
    assert sum(body.startswith("Mia and Leo signed up for Junior Camp · ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("Reminder: $480 for Junior Camp (Mia and Leo), ") for body in coach_bodies) == 1
    assert sum(body.startswith("Mia and Leo signed up for Junior Camp · ") and body.endswith(".") for body in others_bodies) == 1
    assert sum(body.startswith("Reminder: $480 for Junior Camp (Mia and Leo), ") for body in others_bodies) == 1
    assert all(row["subjectType"] == "registration" for row in rows)
    assert len({row["subjectId"] for row in rows}) == 1
    assert {row["subjectId"] for row in rows} <= {r["id"] for r in made.json()["registrations"]}
    assert (await _pending(api, teacher))["remindedText"].startswith("Reminded ")


async def test_pending_refund_never_shows_earlier_reminded(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    paid = await api.post(
        f"/v1/host/registrations/{tribe['registration']}/mark-paid",
        headers={**tribe["thead"], "Idempotency-Key": uuid4().hex},
        json={},
        timeout=120.0,
    )
    assert paid.status_code == 200, paid.text[:300]
    await database.query(
        "INSERT INTO refunds_due (id, provider_id, registration_id, amount_cents, method, reason) VALUES ('rfd_remind_1', $1, $2, 24000, 'venmo', 'cancelled')",
        [tribe["teacher"]["providerId"], tribe["registration"]],
    )
    [count] = await database.query("SELECT count(*)::int AS n FROM payment_reminders WHERE registration_id = $1 AND kind = 'manual'", [tribe["registration"]])
    assert count["n"] == 1
    ledger = await api.get("/v1/money/ledger", headers=tribe["thead"], params={"timezone": "America/Los_Angeles"}, timeout=120.0)
    [row] = ledger.json()["pending"]
    assert {k: row[k] for k in ("kind", "ref", "side", "state", "remindedText")} == {
        "kind": "registration",
        "ref": tribe["registration"],
        "side": "receive",
        "state": "due",
        "remindedText": None,
    }


async def test_indicator_follows_manual_only(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    await database.query("INSERT INTO payment_reminders (id, registration_id, kind, step) VALUES ('prm_auto_1', $1, 'auto', 1)", [tribe["registration"]])
    assert (await _pending(api, tribe["teacher"]))["remindedText"] is None


async def test_booking_reminders_post_lines_with_indicator(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    session_id = await people.series(teacher, kind="private", title="Private lesson", capacity=1, audience="all", methods=["venmo"], priceCents=9000)
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Noah Kim", 2016)
    await database.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    booked = await api.post(
        "/v1/bookings", headers=await on_the_phone(dave), json={"sessionId": session_id, "playerIds": [kid["id"]], "method": "venmo"}, timeout=120.0
    )
    assert booked.status_code == 201, booked.text[:300]
    await people.started(session_id)
    opened = await api.post(
        "/v1/threads",
        headers={**keyed(await on_the_phone(dave)), "Idempotency-Key": uuid4().hex},
        json={"providerId": teacher["providerId"]},
        timeout=120.0,
    )
    assert opened.status_code == 201, opened.text[:300]
    thread = opened.json()["threadId"]
    reminded = await api.post(
        "/v1/coach/money/reminders",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"bookingId": booked.json()["booking"]["id"]},
        timeout=120.0,
    )
    assert reminded.status_code == 200, reminded.text[:300]
    assert await _counts(database) == {"reminders": 1, "notices": 1, "updates": 5, "threads": 1}
    rows = await _lines(database, thread)
    assert [(r["audience"], r["recipient"], r["subjectType"], r["subjectId"]) for r in rows] == [
        ("coach", teacher["userId"], "booking", booked.json()["booking"]["id"]),
        ("coach", teacher["userId"], "booking", booked.json()["booking"]["id"]),
        ("coach", teacher["userId"], "booking", booked.json()["booking"]["id"]),
        ("others", dave["userId"], "booking", booked.json()["booking"]["id"]),
        ("others", dave["userId"], "booking", booked.json()["booking"]["id"]),
    ]
    coach_bodies = [r["body"] for r in rows if r["audience"] == "coach"]
    others_bodies = [r["body"] for r in rows if r["audience"] == "others"]
    assert sum(body.startswith("Dave booked Noah\u2019s private lesson for ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("You haven\u2019t received $90 for ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("Reminder: $90 for ") for body in coach_bodies) == 1
    assert sum(body.startswith("You booked Noah\u2019s private lesson with Alex for ") and body.endswith(".") for body in others_bodies) == 1
    assert sum(body.startswith("Reminder: $90 for ") for body in others_bodies) == 1
    assert [body for body in others_bodies if body.startswith("Reminder:")] == [body for body in coach_bodies if body.startswith("Reminder:")]
    assert (await _pending(api, teacher))["remindedText"].startswith("Reminded ")


async def test_update_lines_carry_payment_id(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _world(api, database)
    thread = await _thread(api, tribe)
    assert (await _remind(api, tribe["thead"], tribe["registration"])).status_code == 200
    [prm] = await database.query("SELECT id FROM payment_reminders WHERE registration_id = $1 ORDER BY sent_at DESC LIMIT 1", [tribe["registration"]])
    assert prm["id"].startswith("prm_")
    read = await api.get(f"/v1/threads/{thread}/messages", headers=tribe["thead"], timeout=120.0)
    assert read.status_code == 200, read.text[:300]
    updates = [m for m in read.json()["messages"] if (m.get("update") or {}).get("kind") == "payment_remind"]
    assert len(updates) > 0
    assert all((m["update"] or {}).get("paymentId") == prm["id"] for m in updates)


async def test_match_signup_reminder_writes_lines(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    made = await world.camp(
        teacher,
        kind="match",
        title="Fall Open",
        audience="adults",
        methods=["venmo"],
        capacity=300,
        schedule={"startDate": world.in_days(14), "endDate": world.in_days(15), "startTime": "08:00", "endTime": "18:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[
            {
                "label": "Open singles",
                "priceCents": 5000,
                "capacity": 16,
                "division": {"format": "singles", "gender": "open", "ageMin": None, "ageMax": None, "level": None},
            }
        ],
    )
    event_id = made["event"]["id"]
    [option] = await database.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    sam, _ = await people.player("Sam Okafor")
    player_id = await people.player_id(sam["userId"])
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(sam)),
        json={"optionId": option["id"], "playerId": player_id, "photoConsent": True, "method": "venmo"},
        timeout=120.0,
    )
    assert signed.status_code in (200, 201), signed.text[:300]
    [reg] = signed.json()["registrations"]
    opened = await api.post(
        "/v1/threads",
        headers={**keyed(await on_the_phone(sam)), "Idempotency-Key": uuid4().hex},
        json={"providerId": teacher["providerId"]},
        timeout=120.0,
    )
    assert opened.status_code == 201, opened.text[:300]
    thread = opened.json()["threadId"]
    assert "remind" in [a["key"] for a in (await _pending(api, teacher))["actions"]]
    assert (await _remind(api, thead, reg["id"])).status_code == 200
    assert await _counts(database) == {"reminders": 1, "notices": 1, "updates": 4, "threads": 1}
    rows = await _lines(database, thread)
    assert [(r["audience"], r["recipient"], r["subjectType"], r["subjectId"]) for r in rows] == [
        ("coach", teacher["userId"], "registration", reg["id"]),
        ("coach", teacher["userId"], "registration", reg["id"]),
        ("others", sam["userId"], "registration", reg["id"]),
        ("others", sam["userId"], "registration", reg["id"]),
    ]
    coach_bodies = [r["body"] for r in rows if r["audience"] == "coach"]
    others_bodies = [r["body"] for r in rows if r["audience"] == "others"]
    assert sum(body.startswith("Sam signed up for Fall Open · ") and body.endswith(".") for body in coach_bodies) == 1
    assert sum(body.startswith("Reminder: $50 for Fall Open (Sam), ") for body in coach_bodies) == 1
    assert sum(body.startswith("Sam signed up for Fall Open · ") and body.endswith(".") for body in others_bodies) == 1
    assert sum(body.startswith("Reminder: $50 for Fall Open (Sam), ") for body in others_bodies) == 1
