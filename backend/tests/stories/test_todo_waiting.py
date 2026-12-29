from zoneinfo import ZoneInfo

import httpx

from app.core import db as _db
from app.domains.payments.service.paid_fix import outside_methods
from app.shared.format_groups import AdmitConfirm, admit_confirm_text
from app.shared.format_lessons import coach_seats_label
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories import people as help


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def _cards(api: httpx.AsyncClient, teacher: dict) -> list[dict]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(teacher))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["cards"]


async def _status(booking_id: str) -> str:
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [booking_id])
    return row["status"]


async def _full_clinic(api: httpx.AsyncClient) -> tuple[dict, str, dict, str]:
    teacher, _ = await _coach(api)
    session = await help.series(teacher, title="Clinic", capacity=1, priceCents=3500, methods=["cash"], startDate=world.in_days(3))
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, session, method="cash")
    ava, _ = await help.player("Ava Patel")
    waiting = await help.book(api, ava, session, method="cash")
    return teacher, session, ava, waiting["booking"]["id"]


async def test_waiting_card_lets_in_and_lesson_reads_full(api: httpx.AsyncClient) -> None:
    teacher, session, _, booking_id = await _full_clinic(api)
    assert await _status(booking_id) == "waitlisted"
    card = next(c for c in await _cards(api, teacher) if c["kind"] == "waiting")
    assert card["id"] == f"waiting:{booking_id}" and card["badge"] is True and card["path"] == f"/sessions/{session}"
    assert card["text"].startswith("Ava Patel is waiting for a spot in Clinic on ") and card["text"].endswith(".")
    [admit] = card["actions"]
    assert admit["key"] == "admit" and admit["label"] == "Let in" and admit["command"] == "bookings.admit"
    assert admit["input"] == {"bookingId": booking_id} and admit["path"] is None
    assert "Clinic is full (1 of 1). That makes 2 players, and Ava will be asked to pay $35." in admit["confirm"]["text"]
    assert admit["confirm"]["confirmLabel"] == "Let in"
    ask = admit.get("request") or {"method": "POST", "path": f"/v1/coach/bookings/{booking_id}/admit", "body": {"bookingId": booking_id}}
    done = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert done.status_code in (200, 201), done.text[:200]
    assert [c for c in await _cards(api, teacher) if c["kind"] == "waiting"] == []
    detail = await api.get(f"/v1/coach/sessions/{session}", headers=await on_the_phone(teacher))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["seatsText"] == "2 booked · limit 1"


async def test_seats_label_names_overbooked_limit(api: httpx.AsyncClient) -> None:
    assert coach_seats_label(3, 2) == "3 booked · limit 2"
    assert coach_seats_label(3, 2, 1) == "3 booked · limit 2 · 1 waiting"
    assert coach_seats_label(2, 2) == "2 of 2 booked"


async def test_admit_confirm_lists_every_way(api: httpx.AsyncClient) -> None:
    text = admit_confirm_text(
        AdmitConfirm(
            group="Match Play",
            capacity=2,
            taken=2,
            name="Sam",
            count=3,
            kids=False,
            daily=False,
            payer="Sam Okafor",
            amount_cents=3000,
            method="cash",
            methods=["venmo", "cash"],
        )
    )
    assert "Sam Okafor will be asked to pay $30 (Venmo or cash)" in text


async def test_admit_confirm_card_amount_includes_fee(api: httpx.AsyncClient) -> None:
    text = admit_confirm_text(
        AdmitConfirm(
            group="Match Play",
            capacity=2,
            taken=2,
            name="Sam",
            count=3,
            kids=False,
            daily=False,
            payer="Sam Okafor",
            amount_cents=6000,
            method="venmo",
            methods=["venmo", "card"],
        )
    )
    assert "Sam Okafor will be asked to pay $60 (Venmo) or $62." in text


async def test_mark_paid_offers_only_outside_ways(api: httpx.AsyncClient) -> None:
    assert outside_methods(["card", "venmo"]) == ["venmo"]
    assert outside_methods(["venmo", "zelle", "cash", "card"]) == ["venmo", "zelle", "cash"]
    assert outside_methods(["card"]) == []


async def test_everyone_came_twice_marks_once(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    session = await help.series(teacher, title="Clinic", capacity=2, priceCents=0, methods=[], startDate=world.in_days(2))
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, session)
    await help.started(session)
    coach = await on_the_phone(teacher)
    first = await api.post(f"/v1/coach/sessions/{session}/everyone-came", headers=coach, json={})
    assert first.status_code == 200, first.text[:200]
    assert first.json()["message"] == "Saved attendance · Everyone came. Open it in Done to change it."
    second = await api.post(f"/v1/coach/sessions/{session}/everyone-came", headers=coach, json={})
    assert second.json()["message"] == "Everyone was already marked."


async def test_admit_runs_once_and_refuses_strangers(api: httpx.AsyncClient) -> None:
    teacher, _, _, booking_id = await _full_clinic(api)
    other, _ = await help.coach("Sam Other")
    assert refusal(await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers=await on_the_phone(other), json={}))[0:2] == (404, "not_found")
    assert await _status(booking_id) == "waitlisted"
    done = await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers=await on_the_phone(teacher), json={})
    assert done.status_code == 200, done.text[:200]
    assert isinstance(done.json()["message"], str)
    assert await _status(booking_id) != "waitlisted"
    assert [c for c in await _cards(api, teacher) if c["kind"] == "waiting"] == []
    assert refusal(await api.post(f"/v1/coach/bookings/{booking_id}/admit", headers=await on_the_phone(teacher), json={}))[2] == "not_waiting"


async def test_kind_maximum_refuses_let_in(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    session = await help.series(teacher, kind="semi_private", title="Small group", capacity=4, priceCents=5000, methods=["cash"], startDate=world.in_days(3))
    for name in ("Maya Chen", "Olive Quinn", "Dana Cruz", "Rae Park"):
        person, _ = await help.player(name)
        await help.book(api, person, session, method="cash")
    ava, _ = await help.player("Ava Patel")
    waiting = await help.book(api, ava, session, method="cash")
    assert await _status(waiting["booking"]["id"]) == "waitlisted"
    card = next(c for c in await _cards(api, teacher) if c["kind"] == "waiting")
    assert len(card["actions"]) == 1
    assert card["actions"][0]["label"] == "Let in" and card["actions"][0]["command"] == "bookings.admit"
    assert refusal(await api.post(f"/v1/coach/bookings/{waiting['booking']['id']}/admit", headers=await on_the_phone(teacher), json={}))[2] == "capacity_max"
    assert await _status(waiting["booking"]["id"]) == "waitlisted"


async def test_waitlisted_booking_has_no_decline(api: httpx.AsyncClient) -> None:
    teacher, _, _, booking_id = await _full_clinic(api)
    assert refusal(await api.post(f"/v1/coach/bookings/{booking_id}/decline", headers=await on_the_phone(teacher), json={}))[0] == 409
    assert await _status(booking_id) == "waitlisted"
    card = next(c for c in await _cards(api, teacher) if c["kind"] == "waiting")
    assert [a["command"] for a in card["actions"]] == ["bookings.admit"]


async def _gated_room(api: httpx.AsyncClient, price: int = 4000, methods: list | None = None, capacity: int = 1) -> tuple[dict, str, str]:
    teacher, _ = await _coach(api)
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    session = await help.series(
        teacher,
        kind="hitting",
        title="Winter hitting",
        capacity=capacity,
        priceCents=price,
        methods=methods or ["cash"],
        startDate=world.in_days(9),
        levelTiers=["advanced"],
    )
    [row] = await _db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [session])
    return teacher, session, row["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).date().isoformat()


async def test_join_request_card_accepts_and_declines(api: httpx.AsyncClient) -> None:
    teacher, session, _ = await _gated_room(api)
    maya, _ = await help.player("Maya Chen")
    asked = await help.book(api, maya, session)
    assert asked["booking"]["status"] == "requested"
    cards = await _cards(api, teacher)
    assert [c for c in cards if c["kind"] == "waiting"] == []
    request = next(c for c in cards if c["kind"] == "join_request")
    assert request["text"].startswith("Maya Chen asked to join Winter hitting on ") and request["text"].endswith(".")
    assert [(a["key"], a["label"], a["command"], a["style"]) for a in request["actions"][:2]] == [
        ("accept", "Accept", "join.accept", "primary"),
        ("add_to_waitlist", "Add to waitlist", "join.waitlisted", "secondary"),
    ]
    decline = next(a for a in request["actions"] if a["key"] == "decline")
    assert decline["confirm"] == {"text": "Turn down Maya?", "confirmLabel": "Decline"}
    declined = await api.post(f"/v1/coach/bookings/{asked['booking']['id']}/decline", headers=await on_the_phone(teacher), json={})
    assert declined.status_code == 200, declined.text[:200]
    assert await _status(asked["booking"]["id"]) == "declined"


async def test_approve_confirms_and_calendars_both_sides(api: httpx.AsyncClient) -> None:
    teacher, session, day = await _gated_room(api, price=6000)
    kai, _ = await help.player("Kai Ito")
    placed = await help.book(api, kai, session, method="cash")
    assert placed["booking"]["status"] == "requested"
    res = await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(teacher), json={})
    assert res.status_code == 200, res.text[:200]
    body = res.json()
    assert body["status"] == "confirmed" and body["outcome"] == "confirmed"
    assert body["confirmedLine"] == f"Kai is in · {body['whenText']}"
    assert body["message"] == "Kai is in. Kai Ito was told."
    assert await _status(placed["booking"]["id"]) == "confirmed"
    coach_days = await api.get("/v1/coach/calendar/days", headers=await on_the_phone(teacher), params={"from": day, "to": day})
    assert coach_days.status_code == 200, coach_days.text[:200]
    assert [[i["who"], i["alerts"]] for d in coach_days.json()["days"] for i in d["items"]] == [["Kai Ito", []]]
    mine = await api.get("/v1/calendar", headers=await on_the_phone(kai), params={"from": day, "to": day})
    assert mine.status_code == 200, mine.text[:200]
    assert [(i["link"]["bookingId"], i["date"]) for i in mine.json()["items"]] == [(placed["booking"]["id"], day)]


async def test_full_session_waitlists_at_book_and_refuses_approve(api: httpx.AsyncClient) -> None:
    teacher, session, day = await _gated_room(api, capacity=1)
    holder, _ = await help.player("Holder One")
    await _db.db.query("UPDATE players SET tier = 'advanced' WHERE user_id = $1", [holder["userId"]])
    assert (await help.book(api, holder, session, method="cash"))["booking"]["status"] == "confirmed"
    kai, _ = await help.player("Kai Ito")
    placed = await help.book(api, kai, session, method="cash")
    assert placed["booking"]["status"] == "waitlisted"
    res = await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(teacher), json={})
    assert res.status_code == 409, res.text[:200]
    assert await _status(placed["booking"]["id"]) == "waitlisted"
    coach_days = await api.get("/v1/coach/calendar/days", headers=await on_the_phone(teacher), params={"from": day, "to": day})
    assert [i["who"] for d in coach_days.json()["days"] for i in d["items"]] == ["Holder One"]
    mine = await api.get("/v1/calendar", headers=await on_the_phone(kai), params={"from": day, "to": day})
    assert [i["status"]["key"] for i in mine.json()["items"]] == ["waitlisted"]


async def test_approve_confirms_for_card_payment(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    await help.connect_card(api, teacher)
    session = await help.series(teacher, kind="private", capacity=1, priceCents=6000, methods=["card"], startDate=world.in_days(9), levelTiers=["advanced"])
    lee, _ = await help.player("Lee Park")
    placed = await help.book(api, lee, session, method="card")
    assert placed["booking"]["status"] == "requested"
    res = await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(teacher), json={})
    assert res.status_code == 200, res.text[:200]
    assert res.json()["outcome"] == "confirmed" and res.json()["confirmedLine"] is not None
    assert res.json()["message"] == "Lee is in. Lee Park was told."
    assert res.json()["offerExpiresAt"] is None
    assert await _status(placed["booking"]["id"]) == "confirmed"


async def test_repeat_and_stranger_approve_refused_unchanged(api: httpx.AsyncClient) -> None:
    teacher, session, _ = await _gated_room(api, price=6000)
    kai, _ = await help.player("Kai Ito")
    placed = await help.book(api, kai, session, method="cash")
    other, _ = await help.coach("Zed Coach")
    assert refusal(await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(other), json={}))[0:2] == (
        404,
        "not_found",
    )
    assert await _status(placed["booking"]["id"]) == "requested"
    first = await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(teacher), json={})
    assert first.status_code == 200, first.text[:200]
    [row] = await _db.db.query("SELECT status, updated_at FROM bookings WHERE id = $1", [placed["booking"]["id"]])
    before = (row["status"], row["updated_at"])
    assert refusal(await api.post(f"/v1/coach/bookings/{placed['booking']['id']}/approve", headers=await on_the_phone(teacher), json={}))[0] == 409
    [again] = await _db.db.query("SELECT status, updated_at FROM bookings WHERE id = $1", [placed["booking"]["id"]])
    assert (again["status"], again["updated_at"]) == before


async def test_let_in_through_the_card_action(api: httpx.AsyncClient) -> None:
    teacher, session, day = await _gated_room(api, price=6000)
    kai, _ = await help.player("Kai Ito")
    placed = await help.book(api, kai, session, method="cash")
    card = next(
        c for c in await _cards(api, teacher) if c["kind"] == "join_request" and c["actions"][0].get("input", {}).get("bookingId") == placed["booking"]["id"]
    )
    assert "Accept" in [a["label"] for a in card["actions"]]
    action = next(a for a in card["actions"] if a["key"] == "accept")
    ask = action["request"]
    result = await api.request(ask["method"], ask["path"], headers=await on_the_phone(teacher), json=ask["body"])
    assert result.status_code == 200, result.text[:200]
    assert result.json()["state"] == "accepted"
    assert await _status(placed["booking"]["id"]) == "confirmed"
    assert [c["id"] for c in await _cards(api, teacher) if c["id"] == card["id"]] == []
    coach_days = await api.get("/v1/coach/calendar/days", headers=await on_the_phone(teacher), params={"from": day, "to": day})
    assert [[i["who"], i["alerts"]] for d in coach_days.json()["days"] for i in d["items"]] == [["Kai Ito", []]]
