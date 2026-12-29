from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service.owed import enqueue_payment_reminders, reminder_time
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _setup(api: httpx.AsyncClient) -> dict:
    teacher, _ = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    dave, _ = await people.player("Dave Kim")
    kids = await people.kids(dave, ("Mia Kim", "Leo Kim"))
    return {"teacher": teacher, "dave": dave, "kids": kids}


async def _owed(
    api: httpx.AsyncClient,
    database: db.Db,
    tribe: dict,
    methods: list[str] | None = None,
    played: list[int] | None = None,
    capacity: int = 1,
    kind: str = "private",
) -> dict:
    methods = methods or ["cash"]
    session_id = await people.series(tribe["teacher"], kind=kind, title="Private lesson", capacity=capacity, audience="all", methods=methods, priceCents=9000)
    booked = await api.post(
        "/v1/bookings",
        headers=await on_the_phone(tribe["dave"]),
        json={"sessionId": session_id, "playerIds": [tribe["kids"][i]["id"] for i in (played or [0])], "method": methods[0]},
        timeout=120.0,
    )
    assert booked.status_code == 201, booked.text[:300]
    await people.shift(session_id, -5, 1)
    return {"session": session_id, "booking": booked.json()["booking"]["id"]}


async def _remind(api: httpx.AsyncClient, teacher: dict, booking: str) -> httpx.Response:
    return await api.post(
        "/v1/coach/money/reminders",
        headers={**keyed(await on_the_phone(teacher)), "Idempotency-Key": uuid4().hex},
        json={"bookingId": booking},
        timeout=120.0,
    )


async def _reminders(database: db.Db, booking: str) -> list:
    return await database.query("SELECT id, kind, skipped FROM payment_reminders WHERE booking_id = $1 ORDER BY sent_at, id", [booking])


async def _notices(database: db.Db, user_id: str) -> list:
    return await database.query(
        "SELECT dedupe_key AS \"dedupeKey\", title FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder' ORDER BY created_at, id",
        [user_id],
    )


async def _todos(api: httpx.AsyncClient, who: dict) -> list:
    response = await api.get("/v1/todo", headers=keyed(await on_the_phone(who)), timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return sorted(c["id"] for c in response.json().get("cards", []))


async def test_one_row_one_notice_second_send_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _setup(api)
    owed = await _owed(api, database, tribe)
    first = await _remind(api, tribe["teacher"], owed["booking"])
    assert first.status_code == 200, first.text[:300]
    body = first.json()
    assert body["remindedAt"] and body["nextAllowedAt"] is None
    [row] = await _reminders(database, owed["booking"])
    assert (row["kind"], row["skipped"]) == ("manual", False)
    assert await _notices(database, tribe["dave"]["userId"]) == [
        {"dedupeKey": f"unpaid-manual:{row['id']}", "title": (await _notices(database, tribe["dave"]["userId"]))[0]["title"]}
    ]
    second = await _remind(api, tribe["teacher"], owed["booking"])
    assert second.status_code == 409, second.text[:300]
    assert second.json()["error"]["details"]["reason"] == "already_reminded"
    assert len(await _reminders(database, owed["booking"])) == 1
    assert len(await _notices(database, tribe["dave"]["userId"])) == 1


async def test_refused_before_window_and_when_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _setup(api)
    session_id = await people.series(tribe["teacher"], kind="private", title="Private lesson", capacity=1, audience="all", methods=["cash"], priceCents=9000)
    booked = await api.post(
        "/v1/bookings",
        headers=await on_the_phone(tribe["dave"]),
        json={"sessionId": session_id, "playerIds": [tribe["kids"][0]["id"]], "method": "cash"},
        timeout=120.0,
    )
    assert booked.status_code == 201, booked.text[:300]
    bid = booked.json()["booking"]["id"]
    early = await _remind(api, tribe["teacher"], bid)
    assert early.status_code in (400, 409, 422), early.text[:300]
    assert early.json()["error"]["details"] == {"reason": "not_started"}
    await people.started(session_id)
    paid = await api.post(
        f"/v1/coach/bookings/{bid}/mark-paid",
        headers={**keyed(await on_the_phone(tribe["teacher"])), "Idempotency-Key": uuid4().hex},
        json={"method": "cash"},
        timeout=120.0,
    )
    assert paid.status_code == 200, paid.text[:300]
    done = await _remind(api, tribe["teacher"], bid)
    assert done.status_code in (400, 409, 422), done.text[:300]
    assert done.json()["error"]["details"] == {"reason": "nothing_owed"}
    assert await _reminders(database, bid) == []
    assert await _notices(database, tribe["dave"]["userId"]) == []


async def test_no_todo_card_either_side(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _setup(api)
    owed = await _owed(api, database, tribe, methods=["venmo"])
    before = [await _todos(api, tribe["dave"]), await _todos(api, tribe["teacher"])]
    assert len(before[0]) > 0
    assert (await _remind(api, tribe["teacher"], owed["booking"])).status_code == 200
    assert [await _todos(api, tribe["dave"]), await _todos(api, tribe["teacher"])] == before


async def test_auto_inside_24h_of_manual_skipped(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _setup(api)
    session_id = await people.series(tribe["teacher"], kind="private", title="Private lesson", capacity=1, audience="all", methods=["cash"], priceCents=9000)
    booked = await api.post(
        "/v1/bookings",
        headers=await on_the_phone(tribe["dave"]),
        json={"sessionId": session_id, "playerIds": [tribe["kids"][0]["id"]], "method": "cash"},
        timeout=120.0,
    )
    assert booked.status_code == 201, booked.text[:300]
    owed = {"session": session_id, "booking": booked.json()["booking"]["id"]}
    await people.shift(session_id, -73, 1)
    assert (await _remind(api, tribe["teacher"], owed["booking"])).status_code == 200
    [session] = await database.query(
        'SELECT s.ends_at AS "endsAt", o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1', [owed["session"]]
    )
    now = datetime.fromtimestamp(reminder_time(session["endsAt"], session["timezone"], 0).timestamp() + 3600, tz=UTC)
    two_hours_back = now.astimezone(UTC) - timedelta(hours=2)
    await database.query("UPDATE payment_reminders SET sent_at = $2 WHERE booking_id = $1", [owed["booking"], two_hours_back])
    assert await enqueue_payment_reminders(database, now) == 0
    assert [(r["kind"], r["skipped"]) for r in await _reminders(database, owed["booking"])] == [("manual", False), ("auto", True)]
    assert len(await _notices(database, tribe["dave"]["userId"])) == 1


async def test_camp_signup_one_row_one_notice_no_todo(api: httpx.AsyncClient, database: db.Db) -> None:

    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    camp = await people.make_camp(
        api, thead, methods=["cash"], options=[{"label": "All three days", "priceCents": 24000}], title="Winter Junior Camp", audience="juniors", capacity=10
    )
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Mia Kim", 2016)
    made = await api.post(
        f"/v1/events/{camp['event_id']}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"optionId": camp["option_id"], "playerId": kid["id"], "photoConsent": True, "method": "cash"},
        timeout=120.0,
    )
    assert made.status_code in (200, 201), made.text[:300]
    rid = made.json()["registration"]["id"]
    before = [await _todos(api, dave), await _todos(api, teacher)]
    assert (
        await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"registrationId": rid}, timeout=120.0)
    ).status_code == 200
    [row] = await database.query("SELECT kind, skipped FROM payment_reminders WHERE registration_id = $1", [rid])
    assert (row["kind"], row["skipped"]) == ("manual", False)
    assert len(await _notices(database, dave["userId"])) == 1
    again = await api.post("/v1/coach/money/reminders", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"registrationId": rid}, timeout=120.0)
    assert again.json()["error"]["details"]["reason"] == "already_reminded"
    assert len(await _notices(database, dave["userId"])) == 1
    assert [await _todos(api, dave), await _todos(api, teacher)] == before


async def test_window_is_per_booking_not_per_order(api: httpx.AsyncClient, database: db.Db) -> None:
    tribe = await _setup(api)
    owed = await _owed(api, database, tribe, played=[0, 1], capacity=4, kind="group")
    bids = [b["id"] for b in await database.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY id", [owed["session"]])]
    assert len(bids) == 2
    assert (await _remind(api, tribe["teacher"], bids[0])).status_code == 200
    assert (await _remind(api, tribe["teacher"], bids[1])).status_code == 200
    assert len(await _notices(database, tribe["dave"]["userId"])) == 2
    assert len(await _reminders(database, bids[0])) == 1
    assert len(await _reminders(database, bids[1])) == 1
    again = await _remind(api, tribe["teacher"], bids[0])
    assert again.json()["error"]["details"]["reason"] == "already_reminded"
    assert len(await _notices(database, tribe["dave"]["userId"])) == 2
