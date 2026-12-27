import asyncio
from uuid import uuid4

import httpx

from app.core import db
from app.domains.connections.service.connections import block_request, request_connection
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages as packages_svc
from tests import world
from tests.api.people import on_the_phone, refusal


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _book_cash(api: httpx.AsyncClient, mine: dict[str, str], sid: str) -> dict:
    made = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": sid, "method": "cash"})
    assert made.status_code == 201, made.text[:200]
    return made.json()["booking"]


async def _player_id(user_id: str) -> str:
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [user_id])
    return player["id"]


async def test_coach_admits_into_full_lesson(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher, kind="group", capacity=2, priceCents=500, methods=["cash"])
    sid = await _session_id(lesson["offering"]["id"])
    coach = await on_the_phone(teacher)
    first = await _book_cash(api, await on_the_phone(await world.player("Abe One")), sid)
    second = await _book_cash(api, await on_the_phone(await world.player("Bea Two")), sid)
    assert (first["status"], second["status"]) == ("confirmed", "confirmed")
    third = await _book_cash(api, await on_the_phone(await world.player("Cid Three")), sid)
    fourth = await _book_cash(api, await on_the_phone(await world.player("Dee Four")), sid)
    assert (third["status"], fourth["status"]) == ("waitlisted", "waitlisted")
    admitted = await api.post(f"/v1/coach/bookings/{third['id']}/admit", headers=_new(coach), json={})
    assert admitted.status_code == 200
    [row] = await db.db.query("SELECT status, balance_due_cents, price_cents, payment_status FROM bookings WHERE id = $1", [third["id"]])
    assert (row["status"], row["balance_due_cents"], row["price_cents"], row["payment_status"]) == ("confirmed", None, 500, "due")
    repeat = await asyncio.gather(
        api.post(f"/v1/coach/bookings/{fourth['id']}/admit", headers=_new(coach), json={}),
        api.post(f"/v1/coach/bookings/{fourth['id']}/admit", headers=_new(coach), json={}),
    )
    assert sorted(r.status_code for r in repeat) == [200, 409]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [fourth["id"]])
    assert row["status"] == "confirmed"


async def test_coach_marks_refund_sent(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    lesson = await world.lesson(teacher, kind="group", capacity=40, priceCents=500, methods=["cash"])
    sid = await _session_id(lesson["offering"]["id"])
    coach = await on_the_phone(teacher)
    made = await _book_cash(api, await on_the_phone(await world.player("Ruth Hall")), sid)
    paid = await api.post(f"/v1/coach/bookings/{made['id']}/mark-paid", headers=_new(coach), json={"method": "cash"})
    assert paid.json()["paymentStatus"] == "paid_external"
    cancelled = await api.post(f"/v1/coach/sessions/{sid}/cancel", headers=_new(coach), json={"reasonKey": "weather"})
    assert cancelled.status_code == 200
    [due] = await db.db.query("SELECT amount_cents, method FROM refunds_due WHERE booking_id = $1 AND sent_at IS NULL", [made["id"]])
    assert (due["amount_cents"], due["method"]) == (500, "cash")
    sent = await api.post(f"/v1/coach/bookings/{made['id']}/refund-sent", headers=_new(coach), json={})
    assert sent.json() == {"sent": True}
    [row] = await db.db.query("SELECT sent_at FROM refunds_due WHERE booking_id = $1", [made["id"]])
    assert row["sent_at"] is not None
    again = await api.post(f"/v1/coach/bookings/{made['id']}/refund-sent", headers=_new(coach), json={})
    assert again.json() == {"sent": False}


async def _junior_of(teacher: dict, parent: dict, name: str, year: int) -> str:
    junior = await world.junior(parent, name, year)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [junior["id"]])
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return junior["id"]


async def test_coach_adds_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.lesson(teacher, kind="group", capacity=40, audience="all")
    second = await world.lesson(teacher, kind="group", capacity=40, audience="all")
    target = await _session_id(second["offering"]["id"])
    coach = await on_the_phone(teacher)
    grown = await world.player("Gus Adult")
    grown_phone = await on_the_phone(grown)
    await _book_cash(api, grown_phone, await _session_id(first["offering"]["id"]))
    added = await api.post(f"/v1/coach/sessions/{target}/players", headers=_new(coach), json={"playerId": await _player_id(grown["userId"])})
    assert added.status_code == 201, added.text[:200]
    [row] = await db.db.query("SELECT id, status FROM bookings WHERE session_id = $1 AND player_id = $2", [target, await _player_id(grown["userId"])])
    assert row["status"] == "invited"
    accepted = await api.post(f"/v1/bookings/{row['id']}/accept-invite", headers=_new(grown_phone), json={})
    assert accepted.status_code == 200
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [row["id"]])
    assert row["status"] == "confirmed"
    parent = await world.player("Pam Parent")
    junior_id = await _junior_of(teacher, parent, "Kid Client", 2015)
    junior_booking = await api.post(
        "/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": await _session_id(first["offering"]["id"]), "playerIds": [junior_id]}
    )
    assert junior_booking.status_code == 201, junior_booking.text[:200]
    kid = await api.post(f"/v1/coach/sessions/{target}/players", headers=_new(coach), json={"playerId": junior_id})
    assert kid.status_code == 201, kid.text[:200]
    [row] = await db.db.query("SELECT player_id, booked_by_user_id FROM bookings WHERE session_id = $1 AND player_id = $2", [target, junior_id])
    assert row["booked_by_user_id"] == parent["userId"]
    blocked = await world.player("Blake Blocked")
    asked = await request_connection(db.db, blocked, teacher["userId"], None)
    await block_request(db.db, teacher, asked["requestId"], None)
    shut = await api.post("/v1/bookings", headers=_new(await on_the_phone(blocked)), json={"sessionId": await _session_id(first["offering"]["id"])})
    assert refusal(shut) == (403, "forbidden", "blocked_pair"), shut.text[:200]
    refused = await api.post(f"/v1/coach/sessions/{target}/players", headers=_new(coach), json={"playerId": await _player_id(blocked["userId"])})
    assert refusal(refused) == (404, "not_found", None), refused.text[:200]


async def test_coach_invites_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    first = await world.lesson(teacher, kind="group", capacity=40, audience="all")
    second = await world.lesson(teacher, kind="group", capacity=40, audience="all")
    target = await _session_id(second["offering"]["id"])
    coach = await on_the_phone(teacher)
    grown = await world.player("Ivy Adult")
    grown_phone = await on_the_phone(grown)
    await _book_cash(api, grown_phone, await _session_id(first["offering"]["id"]))
    player_id = await _player_id(grown["userId"])
    invited = await api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": player_id})
    assert invited.status_code == 201, invited.text[:200]
    invite_id = invited.json()["bookingId"]
    [row] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [invite_id])
    assert row["status"] == "invited"
    twice = await asyncio.gather(
        api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": player_id}),
        api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": player_id}),
    )
    assert {r.status_code for r in twice} == {201}
    assert {r.json()["bookingId"] for r in twice} == {invite_id}
    [count] = await db.db.query("SELECT count(*)::int n FROM bookings WHERE session_id = $1 AND player_id = $2", [target, player_id])
    assert count["n"] == 1
    parent = await world.player("Pam Parent")
    junior_id = await _junior_of(teacher, parent, "Kid Invited", 2016)
    junior_booking = await api.post(
        "/v1/bookings", headers=_new(await on_the_phone(parent)), json={"sessionId": await _session_id(first["offering"]["id"]), "playerIds": [junior_id]}
    )
    assert junior_booking.status_code == 201, junior_booking.text[:200]
    kid = await api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": junior_id})
    assert kid.status_code == 201, kid.text[:200]
    blocked = await world.player("Blake Blocked")
    asked = await request_connection(db.db, blocked, teacher["userId"], None)
    await block_request(db.db, teacher, asked["requestId"], None)
    shut = await api.post("/v1/bookings", headers=_new(await on_the_phone(blocked)), json={"sessionId": await _session_id(first["offering"]["id"])})
    assert refusal(shut) == (403, "forbidden", "blocked_pair"), shut.text[:200]
    refused = await api.post(f"/v1/coach/sessions/{target}/invites", headers=_new(coach), json={"playerId": await _player_id(blocked["userId"])})
    assert refusal(refused) == (404, "not_found", None), refused.text[:200]


async def test_player_marks_sent(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    setup = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert setup.status_code == 200, setup.text[:200]
    lesson = await world.lesson(teacher, kind="group", capacity=40, priceCents=500, methods=["cash", "venmo"])
    sid = await _session_id(lesson["offering"]["id"])
    payer = await world.player("Ven Moll")
    mine = await on_the_phone(payer)
    made = await _book_cash(api, mine, sid)
    sent = await api.post(f"/v1/bookings/{made['id']}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    [row] = await db.db.query("SELECT sent_method, sent_cents, payment_status FROM bookings WHERE id = $1", [made["id"]])
    assert (row["sent_method"], row["sent_cents"], row["payment_status"]) == ("venmo", 500, "due")
    [note] = await db.db.query("SELECT kind FROM notifications WHERE dedupe_key LIKE $1", [f"payment.sent:{made['id']}%"])
    assert note["kind"] == "payment.sent"
    same = await api.post(f"/v1/bookings/{made['id']}/mark-sent", headers=_new(mine), json={"method": "venmo"})
    assert same.status_code == 200


async def test_player_releases_checkout_and_books_again(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    parent = await world.player("Carl Cash")
    mine = await on_the_phone(parent)
    junior_id = await _junior_of(teacher, parent, "Kid Card", 2015)
    junior = {"id": junior_id}
    await db.db.query(
        "UPDATE providers SET charges_enabled = true, stripe_account_id = 'acct_test', safety_status = 'verified' WHERE id = $1",
        [teacher["providerId"]],
    )
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=4000, methods=["card"], startTime="18:00", audience="all")
    sid = await _session_id(lesson["offering"]["id"])
    made = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": sid, "playerIds": [junior["id"]], "method": "card"})
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    [held] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    assert held["status"] == "held"
    _ = refusal
    released = await api.post(f"/v1/bookings/{booking_id}/release-checkout", headers=_new(mine), json={})
    assert released.json()["released"] is True
    again = await api.post("/v1/bookings", headers=_new(mine), json={"sessionId": sid, "playerIds": [junior["id"]], "method": "card"})
    assert again.status_code == 201, again.text[:200]
    rows = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [sid, junior["id"]])
    assert [r["status"] for r in rows].count("held") == 1


async def test_coach_marks_purchase_not_received(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    assert teacher["providerId"] is not None
    pack = await packages_svc.add_package(
        db.db,
        teacher["providerId"],
        NewPackage.model_validate({"name": "Ten pack", "credits": 10, "priceCents": 8000, "kinds": ["group"], "durationMinutes": 60}),
    )
    package_id = pack["id"]
    buyer = await world.player("Pam Buyer")
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=_new(await on_the_phone(buyer)), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:200]
    purchase_id = bought.json()["purchase"]["id"]
    [pending] = await db.db.query(
        "SELECT pp.status, p.price_cents FROM package_purchases pp JOIN packages p ON p.id = pp.package_id WHERE pp.id = $1", [purchase_id]
    )
    assert (pending["status"], pending["price_cents"]) == ("pending", 8000)
    dropped = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-not-received", headers=_new(coach), json={})
    assert dropped.status_code == 200
    [row] = await db.db.query("SELECT status FROM package_purchases WHERE id = $1", [purchase_id])
    assert row["status"] == "canceled"
    [note] = await db.db.query("SELECT kind FROM notifications WHERE dedupe_key = $1", [f"pack.not:{purchase_id}"])
    assert note["kind"] == "payment.canceled"


async def _cards(api: httpx.AsyncClient, coach: dict[str, str]) -> list[dict]:
    listed = await api.get("/v1/todo", headers=coach)
    assert listed.status_code == 200, listed.text[:200]
    return listed.json()["cards"]


async def _open_ids(api: httpx.AsyncClient, coach: dict[str, str]) -> set[str]:
    thread = await api.get("/v1/todo/thread", headers=coach)
    assert thread.status_code == 200, thread.text[:200]
    return {i["id"] for i in thread.json()["open"]}


async def _finish_card(api: httpx.AsyncClient, coach: dict[str, str], card: dict) -> None:
    item = await api.get(f"/v1/todo/items/{card['id']}", headers=coach)
    assert (item.status_code, item.json()["state"]) == (200, "open")
    primary = next(a for a in card["actions"] if a["style"] == "primary")
    ask = primary["request"]
    done = await api.request(ask["method"], ask["path"], headers=_new(coach), json=ask["body"])
    assert done.status_code in (200, 201), done.text[:200]


async def test_todo_cards_finish_from_their_buttons(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    setup = await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis"})
    assert setup.status_code == 200
    asking = await world.lesson(teacher, levelTiers=["advanced"])
    full = await world.lesson(teacher, kind="group", capacity=1, priceCents=500, methods=["cash"])
    full_sid = await _session_id(full["offering"]["id"])
    ended = await world.lesson(teacher, kind="group", capacity=40)
    ended_sid = await _session_id(ended["offering"]["id"])
    owed = await world.lesson(teacher, kind="group", capacity=40, priceCents=500, methods=["cash", "venmo"])
    owed_sid = await _session_id(owed["offering"]["id"])
    kept = await world.lesson(teacher, kind="group", capacity=40, priceCents=500, methods=["cash", "venmo"])
    kept_sid = await _session_id(kept["offering"]["id"])
    asker = await world.player("Ann Ask")
    asker_booking = await api.post("/v1/bookings", headers=_new(await on_the_phone(asker)), json={"sessionId": await _session_id(asking["offering"]["id"])})
    assert asker_booking.status_code == 201, asker_booking.text[:200]
    await _book_cash(api, await on_the_phone(await world.player("Bill Full")), full_sid)
    linger = await _book_cash(api, await on_the_phone(await world.player("Wendy Wait")), full_sid)
    assert linger["status"] == "waitlisted"
    over = await _book_cash(api, await on_the_phone(await world.player("Ed Ended")), ended_sid)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [ended_sid])
    owen = await on_the_phone(await world.player("Owen Owe"))
    owe = await _book_cash(api, owen, owed_sid)
    owe_sent = await api.post(f"/v1/bookings/{owe['id']}/mark-sent", headers=_new(owen), json={"method": "venmo"})
    assert owe_sent.status_code == 200
    nina = await on_the_phone(await world.player("Nina Noshow"))
    due = await _book_cash(api, nina, kept_sid)
    due_sent = await api.post(f"/v1/bookings/{due['id']}/mark-sent", headers=_new(nina), json={"method": "venmo"})
    assert due_sent.status_code == 200
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [kept_sid])
    missed = await api.put(f"/v1/coach/bookings/{due['id']}/attendance", headers=_new(coach), json={"outcome": "no_show"})
    assert missed.status_code == 200, missed.text[:200]
    cards = {c["kind"]: c for c in await _cards(api, coach)}
    assert {"claim_check", "claim", "join_request", "waiting", "attendance"} <= set(cards)
    assert cards["waiting"]["id"] == f"waiting:{linger['id']}"
    assert {cards[k]["id"] for k in ("claim_check", "claim", "join_request", "waiting", "attendance")} <= await _open_ids(api, coach)
    for kind in ("join_request", "waiting", "attendance", "claim", "claim_check"):
        await _finish_card(api, coach, cards[kind])
    left = await _open_ids(api, coach)
    assert {cards[k]["id"] for k in ("claim_check", "claim", "join_request", "waiting", "attendance")} - left == {
        cards[k]["id"] for k in ("claim_check", "claim", "join_request", "waiting", "attendance")
    }
    for kind, card in cards.items():
        if kind not in ("claim_check", "claim", "join_request", "waiting", "attendance"):
            continue
        item = await api.get(f"/v1/todo/items/{card['id']}", headers=coach)
        assert (item.status_code, item.json()["state"]) == (200, "done")
    [row] = await db.db.query("SELECT payment_status FROM bookings WHERE id = $1", [owe["id"]])
    assert row["payment_status"] == "paid_external"
    [row] = await db.db.query("SELECT status, attended_at FROM bookings WHERE id = $1", [over["id"]])
    assert (row["status"], row["attended_at"] is not None) == ("attended", True)
