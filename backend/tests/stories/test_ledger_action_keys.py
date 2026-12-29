import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people


async def test_standalone_venmo_lesson_actions_and_pages(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    await people.started(batch["session"]["id"])
    mine = (await money.read(api, parent))["pending"]
    assert len(mine) == 1
    assert mine[0]["kind"] == "booking" and mine[0]["ref"] == bid and mine[0]["side"] == "pay"
    assert mine[0]["destination"] == {"kind": "lesson", "path": f"/b/{bid}"}
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("pay", f"/v1/bookings/{bid}/pay-balance"),
        ("iPaid", f"/v1/bookings/{bid}/mark-sent"),
    ]
    assert mine[0]["actions"][0]["request"]["method"] == "POST"
    assert mine[0]["actions"][1]["methods"] == ["venmo"]
    theirs = (await money.read(api, teacher))["pending"]
    assert len(theirs) == 1
    assert theirs[0]["destination"] == {"kind": "lesson", "path": f"/sessions/{batch['session']['id']}"}
    assert [(a["key"], a["request"]["path"]) for a in theirs[0]["actions"]] == [
        ("gotIt", f"/v1/coach/bookings/{bid}/mark-paid"),
        ("remind", "/v1/coach/money/reminders"),
    ]
    assert theirs[0]["actions"][0]["methods"] == ["venmo"]
    assert theirs[0]["actions"][0]["defaultMethod"] == "venmo"
    assert "Noah" in (theirs[0]["actions"][0]["confirm"] or "")


async def test_after_i_paid_payer_has_nothing_coach_keeps_got_it_and_remind(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher)
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    bid = made["booking"]["id"]
    await people.started(batch["session"]["id"])
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=await on_the_phone(parent), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    mine = (await money.read(api, parent))["pending"]
    assert len(mine) == 1
    assert mine[0]["state"] == "sent" and mine[0]["actions"] == []
    assert mine[0]["destination"]["path"] == f"/b/{bid}"
    theirs = (await money.read(api, teacher))["pending"]
    assert money.action_keys(theirs[0]) == ["gotIt", "remind"]
    [session] = await _db.db.query("SELECT starts_at AS at FROM sessions WHERE id = $1", [batch["session"]["id"]])
    started = session["at"].astimezone(world.LA)
    assert theirs[0]["actions"][0]["confirm"] == f"Received $90 from Pat by Venmo for Noah’s Clinic, {started:%a, %b} {started.day}?"
    reminded = await api.post("/v1/coach/money/reminders", headers=await on_the_phone(teacher), json={"bookingId": bid})
    assert reminded.status_code == 200, reminded.text[:200]
    [claim] = await _db.db.query("SELECT sent_at, sent_method, not_received_at FROM bookings WHERE id = $1", [bid])
    assert claim["sent_at"] is not None and claim["sent_method"] == "venmo" and claim["not_received_at"] is None
    [notice] = await _db.db.query("SELECT body FROM notifications WHERE user_id = $1 AND kind = 'payment.reminder'", [parent["userId"]])
    assert "Please check your payment to" in notice["body"] and "Please pay" not in notice["body"]
    again = (await money.read(api, teacher))["pending"]
    assert money.action_keys(again[0]) == ["gotIt"]


async def test_cash_lesson_payer_gets_only_pay(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["cash"])
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="cash")
    bid = made["booking"]["id"]
    await people.started(batch["session"]["id"])
    assert [(a["key"], a["request"]["path"]) for a in (await money.read(api, parent))["pending"][0]["actions"]] == [("pay", f"/v1/bookings/{bid}/pay-balance")]
    theirs = (await money.read(api, teacher))["pending"]
    assert theirs[0]["actions"][0]["key"] == "gotIt"
    assert theirs[0]["actions"][0]["methods"] == ["cash"]
    assert theirs[0]["actions"][0]["defaultMethod"] == "cash"
    assert money.action_keys(theirs[0]) == ["gotIt", "remind"]


async def test_failed_card_with_venmo_offers_try_again_and_i_paid(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await people.connect_card(api, teacher)
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["card", "venmo"], cardTiming="at_booking")
    made = await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="card")
    bid = made["booking"]["id"]
    await _db.db.query(
        "UPDATE bookings SET status = 'confirmed', payment_status = 'failed', hold_expires_at = NULL, charge_failed_at = now() WHERE id = $1", [bid]
    )
    await people.started(batch["session"]["id"])
    mine = (await money.read(api, parent))["pending"]
    assert mine[0]["state"] == "failed"
    assert [(a["key"], a["request"]["path"]) for a in mine[0]["actions"]] == [
        ("tryAgain", f"/v1/bookings/{bid}/pay-balance"),
        ("iPaid", f"/v1/bookings/{bid}/mark-sent"),
    ]
    assert mine[0]["actions"][1]["methods"] == ["venmo"]
    theirs = (await money.read(api, teacher))["pending"]
    assert money.action_keys(theirs[0]) == ["gotIt", "remind"]
    assert theirs[0]["actions"][0]["methods"] == ["venmo"]


async def test_method_choices_follow_setup(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    parent = await world.player("Pat Parent")
    [kid] = await people.kids(parent, ("Noah Kim",))
    batch = await money.lesson(teacher, methods=["venmo", "zelle"])
    await people.book(api, parent, batch["session"]["id"], playerIds=[kid["id"]], method="venmo")
    await people.started(batch["session"]["id"])

    async def _i_paid() -> dict:
        [row] = (await money.read(api, parent))["pending"]
        return next(action for action in row["actions"] if action["key"] == "iPaid")

    assert (await _i_paid())["methods"] == ["venmo", "zelle"]
    await _db.db.query("UPDATE providers SET zelle_contact = NULL, zelle_qr = NULL WHERE id = $1", [teacher["providerId"]])
    assert (await _i_paid())["methods"] == ["venmo"]
