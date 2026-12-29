from uuid import uuid4

import httpx

from app.core import db
from app.domains.bookings.service import booking_updates as updates
from app.domains.bookings.service import booking_updates_waitlist as waitlist_updates
from app.domains.chat.service.threads import direct_thread
from tests import world
from tests.api.people import on_the_phone

PROVIDER_ONLY = ("/crew", "/manage", "/provider", "/setup", "/admin")


async def _world() -> dict:
    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    offering = await world.lesson(coach, kind="private", title="Private lesson", capacity=1, audience="juniors", startDate=world.in_days(2), startTime="17:00")
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [offering["offering"]["id"]])
    booked = await world.booked(dave, rows[0]["id"], playerIds=[kid["id"]])
    thread_id = await direct_thread(db.db, coach["providerId"], dave["userId"])
    [sess] = await db.db.query(
        "SELECT s.starts_at AS s, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [rows[0]["id"]]
    )
    lite = {
        "id": booked["booking"]["id"],
        "providerId": coach["providerId"],
        "playerId": kid["id"],
        "playerName": "Noah Kim",
        "bookedByUserId": dave["userId"],
    }
    session = {
        "providerId": coach["providerId"],
        "providerName": "Coach Rivera",
        "kind": "private",
        "title": "Private lesson",
        "startsAt": sess["s"],
        "timezone": sess["tz"],
    }
    return {"coach": coach, "dave": dave, "thread_id": thread_id, "lite": lite, "session": session}


async def _post_all(w: dict) -> None:
    lite, session = w["lite"], w["session"]
    await updates.post_booking_confirmed_update(db.db, lite, session, "family")
    await updates.post_booking_cancelled_update(db.db, lite, session)
    await updates.post_invite_update(db.db, lite, session)
    await waitlist_updates.post_waitlist_update(db.db, lite, session, 2)
    await updates.post_payment_remind_update(db.db, lite, session, 9000, "t1", "Dave Kim")
    await updates.post_payment_sent_update(db.db, lite, session, 9000, "venmo", 1700000000000)
    received_session = {
        "providerId": w["coach"]["providerId"],
        "providerName": "Coach Rivera",
        "title": "Private lesson",
        "startsAt": session["startsAt"],
        "timezone": session["timezone"],
    }
    await updates.post_payment_received_update(db.db, lite, received_session, 9000, "receipt-1")
    await updates.post_dispute_update(db.db, lite, session, 9000, "t1", "Dave Kim")
    await updates.post_refund_update(db.db, lite, session, 9000, "t1")


async def _cards(api: httpx.AsyncClient, viewer: dict, thread_id: str) -> list:
    seen = await api.get(f"/v1/threads/{thread_id}/messages", headers=await on_the_phone(viewer))
    assert seen.status_code == 200, seen.text[:200]
    return [m["update"] for m in seen.json()["messages"] if m.get("update")]


async def test_every_kind_resolves_viewer_correct_buttons(api: httpx.AsyncClient) -> None:
    w = await _world()
    await _post_all(w)
    for viewer in (w["coach"], w["dave"]):
        cards = await _cards(api, viewer, w["thread_id"])
        by_kind = {c["kind"]: c for c in cards}
        assert by_kind["booking_confirmed"]["action"]["label"] == "View booking"
        if viewer == w["coach"]:
            assert by_kind["booking_confirmed"]["action"]["path"].startswith("/sessions/")
        else:
            assert by_kind["booking_confirmed"]["action"]["path"] == f"/b/{w['lite']['id']}"
        assert by_kind["booking_confirmed"]["bookingId"] == w["lite"]["id"]
        for card in cards:
            for button in (card["action"], card["secondAction"]):
                if button is not None and button["path"] is not None:
                    assert not button["path"].startswith(PROVIDER_ONLY), (card["kind"], button)


async def test_recap_covers_today_labels_and_rows(api: httpx.AsyncClient) -> None:
    w = await _world()
    await _post_all(w)
    seen = await api.get(f"/v1/threads/{w['thread_id']}/events", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    body = seen.json()
    assert body["todayCount"] >= 1
    assert body["labels"]
    assert {row["kind"] for row in body["recap"]} >= {"booking_confirmed"}


async def test_single_update_still_yields_one_card(api: httpx.AsyncClient) -> None:
    w = await _world()
    await updates.post_booking_confirmed_update(db.db, w["lite"], w["session"], "family")
    cards = await _cards(api, w["dave"], w["thread_id"])
    assert [c["kind"] for c in cards] == ["booking_confirmed"]
    seen = await api.get(f"/v1/threads/{w['thread_id']}/events", headers=await on_the_phone(w["dave"]))
    assert seen.json()["todayCount"] == 1


async def test_waitlist_refund_dispute_received_buttons(api: httpx.AsyncClient) -> None:
    w = await _world()
    await _post_all(w)
    dave_cards = {c["kind"]: c for c in await _cards(api, w["dave"], w["thread_id"])}
    assert dave_cards["refund"]["action"]["label"] == "View refund"
    assert "dispute" not in dave_cards
    assert dave_cards["payment_received"]["action"]["label"] == "View payment"
    coach_cards = {c["kind"]: c for c in await _cards(api, w["coach"], w["thread_id"])}
    assert coach_cards["payment_received"]["action"]["label"] == "View payment"
    assert coach_cards["dispute"]["action"] is None


async def test_a_pending_invite_offers_decline_to_the_family_only(api: httpx.AsyncClient) -> None:
    w = await _world()
    await db.db.query("UPDATE bookings SET status = 'invited' WHERE id = $1", [w["lite"]["id"]])
    await updates.post_invite_update(db.db, w["lite"], w["session"])
    dave_cards = {c["kind"]: c for c in await _cards(api, w["dave"], w["thread_id"])}
    assert dave_cards["invite"]["action"]["label"] == "View booking"
    assert dave_cards["invite"]["secondAction"]["label"] == "Decline"
    coach_cards = {c["kind"]: c for c in await _cards(api, w["coach"], w["thread_id"])}
    assert coach_cards["invite"]["action"]["label"] == "View booking"
    assert coach_cards["invite"]["secondAction"] is None


async def test_hitting_viewer_gets_same_buttons(api: httpx.AsyncClient) -> None:

    hitter = await world.hitter("Holly Hitter")
    await db.db.query("UPDATE providers SET safety_status = 'verified', pay_setup_at = now(), takes_cash = true WHERE id = $1", [hitter["providerId"]])
    dave = await world.player("Dave Kim")
    offering = await world.lesson(hitter, kind="hitting", title="Hitting", capacity=1, priceCents=9000, methods=["cash"], startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offering["offering"]["id"]])
    booked = await world.booked(dave, session["id"])
    thread_id = await direct_thread(db.db, hitter["providerId"], dave["userId"])
    lite = {
        "id": booked["booking"]["id"],
        "providerId": hitter["providerId"],
        "playerId": dave.get("playerId"),
        "playerName": "Dave Kim",
        "bookedByUserId": dave["userId"],
    }
    [sess] = await db.db.query(
        "SELECT s.starts_at AS s, o.timezone AS tz FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session["id"]]
    )
    session_view = {
        "providerId": hitter["providerId"],
        "providerName": "Holly Hitter",
        "kind": "hitting",
        "title": "Hitting",
        "startsAt": sess["s"],
        "timezone": sess["tz"],
    }
    await updates.post_booking_confirmed_update(db.db, lite, session_view, "family")
    cards = {c["kind"]: c for c in await _cards(api, hitter, thread_id)}
    assert cards["booking_confirmed"]["action"]["label"] == "View booking"
    family_cards = {c["kind"]: c for c in await _cards(api, dave, thread_id)}
    assert family_cards["booking_confirmed"]["action"]["label"] == "View booking"


async def test_camp_update_buttons(api: httpx.AsyncClient) -> None:

    coach = await world.coach("Coach Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    dave = await world.player("Dave Kim")
    kid = await world.junior(dave, "Noah Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    sibling = await world.junior(dave, "Ava Kim", 2018)
    camp = await world.camp(coach, audience="juniors")
    await world.registered(dave, camp, playerId=kid["id"])
    event_id = camp["event"]["id"]
    [option] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY id LIMIT 1", [event_id])
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [event_id])
    direct = await api.post("/v1/threads", headers=await on_the_phone(dave), json={"providerId": coach["providerId"]})
    assert direct.status_code in (200, 201), direct.text[:200]
    invited = await api.post(
        f"/v1/host/events/{event_id}/options/{option['id']}/invites",
        headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"playerId": sibling["id"]},
    )
    assert invited.status_code == 201, invited.text[:200]
    cards = {c["kind"]: c for c in await _cards(api, dave, direct.json()["threadId"])}
    assert cards["invite"]["action"]["label"] == "View invite"
    event_thread = await api.post("/v1/threads", headers=await on_the_phone(coach), json={"eventId": event_id})
    assert event_thread.status_code in (200, 201), event_thread.text[:200]
    thread_id = event_thread.json()["threadId"]
    posted = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/plan/post",
        headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"skills": ["forehand"]},
    )
    assert posted.status_code in (200, 201), posted.text[:200]
    cards = {c["kind"]: c for c in await _cards(api, dave, thread_id)}
    assert cards["camp_day_plan"]["action"]["label"] == "Day plan"
    cancelled = await api.post(
        f"/v1/host/events/{event_id}/days/{day['id']}/cancel",
        headers={**(await on_the_phone(coach)), "Idempotency-Key": uuid4().hex},
        json={"reasonKey": "weather"},
    )
    assert cancelled.status_code == 200, cancelled.text[:200]
    cards = {c["kind"]: c for c in await _cards(api, dave, thread_id)}
    assert cards["camp_day_cancelled"]["action"]["label"] == "View day"


async def test_payment_sent_recap_card(api: httpx.AsyncClient) -> None:
    w = await _world()
    await _post_all(w)
    seen = await api.get(f"/v1/threads/{w['thread_id']}/events", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    by_kind = {row["kind"]: row for row in seen.json()["recap"]}
    assert by_kind["payment_sent"]["action"]["label"] == "View payment"
    assert seen.json()["todayCount"] == len(seen.json()["recap"])
    assert seen.json()["labels"]


async def test_invite_and_remind_recap_pair(api: httpx.AsyncClient) -> None:
    w = await _world()
    await updates.post_invite_update(db.db, w["lite"], w["session"])
    await updates.post_payment_remind_update(db.db, w["lite"], w["session"], 9000, "t1", "Dave Kim")
    seen = await api.get(f"/v1/threads/{w['thread_id']}/events", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    by_kind = {row["kind"]: row for row in seen.json()["recap"]}
    assert by_kind["invite"]["action"]["label"] == "View booking"
    assert by_kind["payment_remind"]["action"]["label"] == "View payment"


async def test_aged_out_recap_is_empty(api: httpx.AsyncClient) -> None:
    w = await _world()
    await _post_all(w)
    await db.db.query("UPDATE messages SET created_at = now() - interval '2 days' WHERE conversation_id = $1", [w["thread_id"]])
    seen = await api.get(f"/v1/threads/{w['thread_id']}/events", headers=await on_the_phone(w["dave"]))
    assert seen.status_code == 200, seen.text[:200]
    assert seen.json()["todayCount"] == 0
    assert seen.json()["recap"] == []
