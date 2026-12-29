import httpx

from app.core import db as _db
from app.core import ids
from app.core.db import tx
from app.domains.bookings.service.prepaid import take_prepaid_lesson
from app.domains.schedule.service.sessions import require_session
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient, name: str = "Alex") -> dict:
    teacher = await world.coach(name)
    await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    await api.patch("/v1/coach/pay-methods", headers=keyed(await on_the_phone(teacher)), json={"venmoHandle": f"{name.lower()}-tennis"})
    await api.patch("/v1/coach/settings", headers=keyed(await on_the_phone(teacher)), json={"cancelWindowHours": 24})
    return teacher


async def _lesson(teacher: dict, kind: str, start: str = "10:00", **over) -> str:
    group = await world.lesson(
        teacher,
        kind=kind,
        capacity=1 if kind in ("private", "hitting") else 4,
        priceCents=4000,
        methods=["venmo"],
        acceptsCredits=True,
        startDate=world.in_days(4),
        startTime=start,
        **over,
    )
    return (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]["id"]


async def _pack(teacher: dict, holder: dict, kinds: list, duration) -> str:
    pkg_id, pur_id = ids.new_id("pkg"), ids.new_id("pkp")
    await _db.db.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes) VALUES ($1, $2, 'Fixture pack', 1, 4000, $3, $4)",
        [pkg_id, teacher["providerId"], kinds, duration],
    )
    await _db.db.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status) "
        "VALUES ($1, $2, $3, $4, $5, 1, $6, 0, 'active')",
        [pur_id, pkg_id, teacher["providerId"], holder["userId"], kinds, duration],
    )
    return pur_id


async def _credits(api: httpx.AsyncClient, who: dict, session_id: str):
    seen = await api.get(f"/v1/sessions/{session_id}", headers=await on_the_phone(who))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["credits"]


async def _used(purchase_id: str) -> int:
    return (await _db.db.query("SELECT credits_used FROM package_purchases WHERE id = $1", [purchase_id]))[0]["credits_used"]


async def test_junior_spends_parent_credit_and_reuse(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    holder = await world.player("Dave Kim")
    stranger = await world.player("Maya Stranger")
    year = world.now_utc().year - 10
    child = await world.junior(holder, "Leo Kim", year)
    other_child = await world.junior(holder, "Noah Kim", year)
    for kid in (child, other_child):
        await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    purchase = await _pack(teacher, holder, ["semi_private", "group"], None)
    mine = await on_the_phone(holder)
    family_group = await _lesson(teacher, "group", "08:00", audience="juniors")
    grouped = await api.post("/v1/bookings", headers=mine, json={"sessionId": family_group, "playerIds": [child["id"], other_child["id"]], "method": "venmo"})
    assert grouped.status_code == 201, grouped.text[:200]
    assert len(grouped.json()["bookings"]) == 2
    assert all(b["orderId"] is not None for b in grouped.json()["bookings"])
    for booking in grouped.json()["bookings"]:
        detail = await api.get(f"/v1/bookings/{booking['id']}", headers=mine)
        assert detail.json()["prepaidLessonsLeft"] == 1
        denied = await api.post(f"/v1/bookings/{booking['id']}/use-prepaid", headers=mine, json={})
        assert refusal(denied)[2] == "prepaid_not_eligible"
    group = await _lesson(teacher, "group", "10:00", audience="juniors")
    semi = await _lesson(teacher, "semi_private", "12:00", audience="juniors", durationMinutes=75)
    child_booking = {"sessionId": group, "playerIds": [child["id"]], "useCredit": True}
    denied = await api.post("/v1/bookings", headers=keyed(await on_the_phone(stranger)), json=child_booking)
    assert denied.status_code == 403
    denied = await api.post("/v1/bookings", headers=mine, json={**child_booking, "playerIds": [child["id"], other_child["id"]]})
    assert refusal(denied)[2] == "prepaid_not_eligible"
    booked = await api.post("/v1/bookings", headers=mine, json=child_booking)
    assert booked.status_code == 201, booked.text[:200]
    assert (booked.json()["booking"]["bookedByUserId"], booked.json()["booking"]["playerId"], booked.json()["booking"]["packagePurchaseId"]) == (
        holder["userId"],
        child["id"],
        purchase,
    )
    assert await _credits(api, holder, semi) == 0
    cancelled = await api.post(f"/v1/bookings/{booked.json()['booking']['id']}/cancel", headers=mine, json={})
    assert cancelled.status_code == 200, cancelled.text[:200]
    assert await _used(purchase) == 0
    assert await _credits(api, holder, semi) == 1
    reused = await api.post("/v1/bookings", headers=mine, json={**child_booking, "sessionId": semi, "playerIds": [other_child["id"]]})
    assert reused.status_code == 201, reused.text[:200]
    assert (reused.json()["booking"]["playerId"], reused.json()["booking"]["paymentStatus"], reused.json()["booking"]["packagePurchaseId"]) == (
        other_child["id"],
        "credit",
        purchase,
    )
    assert await _used(purchase) == 1


async def test_credit_pays_existing_unpaid_booking(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    holder = await world.player("Maya Chen")
    stranger = await world.player("Dave Stranger")
    purchase = await _pack(teacher, holder, ["group"], None)
    mine = await on_the_phone(holder)
    session = await _lesson(teacher, "group")
    made = await api.post("/v1/bookings", headers=mine, json={"sessionId": session, "method": "venmo"})
    assert made.status_code == 201, made.text[:200]
    booking_id = made.json()["booking"]["id"]
    claimed_session = await _lesson(teacher, "group", "12:00")
    claimed = await api.post("/v1/bookings", headers=mine, json={"sessionId": claimed_session, "method": "venmo"})
    claimed_id = claimed.json()["booking"]["id"]
    sent = await api.post(f"/v1/bookings/{claimed_id}/mark-sent", headers=mine, json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    detail = await api.get(f"/v1/bookings/{claimed_id}", headers=mine)
    assert detail.json()["prepaidLessonsLeft"] == 1
    denied = await api.post(f"/v1/bookings/{claimed_id}/use-prepaid", headers=mine, json={})
    assert refusal(denied)[2] == "claim_pending"
    coach_view = await api.get(f"/v1/bookings/{booking_id}", headers=keyed(await on_the_phone(teacher)))
    assert coach_view.json()["prepaidLessonsLeft"] == 0
    denied = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers=keyed(await on_the_phone(teacher)), json={})
    assert denied.status_code == 403
    denied = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers=keyed(await on_the_phone(stranger)), json={})
    assert denied.status_code == 404
    assert (await api.get(f"/v1/bookings/{booking_id}", headers=mine)).json()["prepaidLessonsLeft"] == 1
    applied = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers=mine, json={})
    assert applied.status_code == 200, applied.text[:200]
    assert (applied.json()["booking"]["paymentStatus"], applied.json()["booking"]["packagePurchaseId"], applied.json()["booking"]["payMethod"]) == (
        "credit",
        purchase,
        None,
    )
    assert (applied.json()["prepaidLessonsLeft"], applied.json()["balanceDueCents"]) == (0, 0)
    again = await api.post(f"/v1/bookings/{booking_id}/use-prepaid", headers=mine, json={})
    assert again.status_code == 200, again.text[:200]
    assert await _used(purchase) == 1
    assert await _db.db.query("SELECT id FROM payments") == []


async def test_rolled_back_spend_spends_nothing(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    holder = await world.player("Maya Chen")
    purchase = await _pack(teacher, holder, ["group"], None)
    session = await _lesson(teacher, "group")

    class Aborted(Exception):
        pass

    try:
        async with tx() as t:
            assert await take_prepaid_lesson(t, holder["userId"], await require_session(t, session)) == purchase
            raise Aborted()
    except Aborted:
        pass
    assert await _used(purchase) == 0
    assert await _credits(api, holder, session) == 1
    booked = await api.post("/v1/bookings", headers=keyed(await on_the_phone(holder)), json={"sessionId": session, "useCredit": True})
    assert booked.status_code == 201, booked.text[:200]
    assert booked.json()["booking"]["packagePurchaseId"] == purchase


async def test_legacy_undated_purchase_never_matches(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    holder = await world.player("Maya Chen")
    for kind in ("private", "hitting"):
        purchase = await _pack(teacher, holder, [kind], None)
        session = await _lesson(teacher, kind)
        assert await _credits(api, holder, session) == 0
        denied = await api.post("/v1/bookings", headers=keyed(await on_the_phone(holder)), json={"sessionId": session, "useCredit": True})
        assert refusal(denied)[2] == "prepaid_unavailable"
        assert await _used(purchase) == 0


async def test_capacity_two_private_takes_no_credit(api: httpx.AsyncClient) -> None:
    teacher = await _coach(api)
    holder = await world.player("Maya Chen")
    purchase = await _pack(teacher, holder, ["private"], 60)
    session = await _lesson(teacher, "private")
    await _db.db.query("UPDATE sessions SET capacity = 2 WHERE id = $1", [session])
    assert await _credits(api, holder, session) == 0
    denied = await api.post("/v1/bookings", headers=keyed(await on_the_phone(holder)), json={"sessionId": session, "useCredit": True})
    assert refusal(denied)[2] == "prepaid_not_eligible"
    assert await _used(purchase) == 0
