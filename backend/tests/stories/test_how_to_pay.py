import httpx

from app.core import db as _db
from app.domains.bookings.service.owed import enqueue_payment_reminders, reminder_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed

VENMO_QR = "https://venmo.com/code?user_id=3141592653589793238"
ZELLE_QR = "https://enroll.zellepay.com/qr-codes?data=eyJuYW1lIjoiQWxleCJ9"


async def _coach_everything(api: httpx.AsyncClient) -> dict:
    teacher = await money.coach(api, card=True)
    got = await api.patch(
        "/v1/coach/pay-methods",
        headers=keyed(await on_the_phone(teacher)),
        json={"venmoHandle": "alex-rivera-tennis", "zelleContact": "alex@example.com"},
    )
    assert got.status_code == 200, got.text[:200]
    await _db.db.query("UPDATE providers SET venmo_qr = $2, zelle_qr = $3 WHERE id = $1", [teacher["providerId"], VENMO_QR, ZELLE_QR])
    return teacher


async def _venmo_booking(api: httpx.AsyncClient, methods: list[str] | None = None) -> tuple[dict, dict, str, str]:
    teacher = await _coach_everything(api)
    group = await world.lesson(
        teacher, title="Private lesson", kind="private", capacity=1, priceCents=6000, methods=methods or ["card", "venmo", "zelle", "cash"], audience="all"
    )
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    ravi = await world.player("Ravi Patel")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [ravi["userId"]])
    method = "venmo" if "venmo" in (methods or ["venmo"]) else (methods or ["cash"])[0]
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(ravi)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": method}
    )
    assert made.status_code == 201, made.text[:300]
    await money.open_pay_window(session["id"])
    return teacher, ravi, session["id"], made.json()["booking"]["id"]


async def _detail(api: httpx.AsyncClient, viewer: dict, bid: str) -> dict:
    got = await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(viewer)))
    assert got.status_code == 200, got.text[:200]
    return got.json()


async def test_how_to_pay_names_every_way(api: httpx.AsyncClient) -> None:
    teacher, ravi, _sid, bid = await _venmo_booking(api)
    pay = (await _detail(api, ravi, bid))["howToPay"]
    assert pay["method"] == "venmo" and pay["amountCents"] == 6000 and pay["amountText"] == "$60"
    assert pay["venmo"]["handle"] == "alex-rivera-tennis" and pay["venmo"]["qr"] == VENMO_QR
    assert "amount=60.00" in pay["venmo"]["appUrl"] and "amount=60.00" in pay["venmo"]["webUrl"]
    assert pay["zelle"] == {"qr": ZELLE_QR, "contact": "alex@example.com"}
    assert pay["cash"] is True
    assert pay["sent"] is None and pay["notReceivedAt"] is None and pay["canMarkSent"] is True
    assert (await _detail(api, teacher, bid))["howToPay"] is None


async def test_cash_only_has_nothing_to_send(api: httpx.AsyncClient) -> None:
    _teacher, ravi, _sid, bid = await _venmo_booking(api, ["cash"])
    pay = (await _detail(api, ravi, bid))["howToPay"]
    assert pay["method"] == "cash" and pay["venmo"] is None and pay["zelle"] is None and pay["cash"] is True and pay["canMarkSent"] is False
    denied = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(ravi)), json={"method": "venmo"})
    assert denied.status_code != 200


async def test_sent_tells_coach_and_round_trips(api: httpx.AsyncClient) -> None:
    teacher, ravi, sid, bid = await _venmo_booking(api)
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(ravi)), json={"method": "zelle"})
    assert sent.status_code == 200, sent.text[:200]
    assert sent.json()["howToPay"]["sent"]["method"] == "zelle" and sent.json()["howToPay"]["canMarkSent"] is False
    [note] = await money.notes(teacher["userId"], "payment.sent")
    [link] = await _db.db.query("SELECT link FROM notifications WHERE user_id = $1 AND kind = 'payment.sent'", [teacher["userId"]])
    assert note["title"] == "Ravi Patel says they paid $60 by Zelle" and link["link"] == f"/sessions/{sid}"
    roster = (await api.get(f"/v1/coach/sessions/{sid}/roster", headers=keyed(await on_the_phone(teacher)))).json()
    [entry] = [r for r in roster["items"] if r["bookingId"] == bid]
    assert entry["sentClaim"]["method"] == "zelle" and entry["actions"]["markPaid"] is True
    await _db.db.query(
        "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1", [bid]
    )
    after = (await _detail(api, ravi, bid))["howToPay"]
    assert after["sent"] is None and after["canMarkSent"] is True and after["notReceivedAt"] is not None
    again = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(ravi)), json={"method": "venmo"})
    assert again.status_code == 200, again.text[:200]
    assert len(await money.notes(teacher["userId"], "payment.sent")) == 2
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    assert (await _detail(api, ravi, bid))["howToPay"] is None


async def test_claim_pauses_auto_reminders(api: httpx.AsyncClient) -> None:

    _teacher, ravi, sid, bid = await _venmo_booking(api)
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '40 minutes', ends_at = now() - interval '30 minutes' WHERE id = $1", [sid])
    [ends] = await _db.db.query("SELECT ends_at FROM sessions WHERE id = $1", [sid])
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(ravi)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    assert await enqueue_payment_reminders(_db.db, reminder_time(ends["ends_at"], "America/Los_Angeles", 0)) == 0
    assert await _db.db.query("SELECT 1 FROM payment_reminders WHERE booking_id = $1", [bid]) == []
    await _db.db.query(
        "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1", [bid]
    )
    assert await enqueue_payment_reminders(_db.db, reminder_time(ends["ends_at"], "America/Los_Angeles", 0)) == 1
