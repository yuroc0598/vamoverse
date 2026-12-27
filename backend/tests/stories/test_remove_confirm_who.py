import httpx

from app.core import db
from app.domains.bookings.schemas import NewBooking
from app.domains.bookings.service import booking as booking_svc
from app.domains.bookings.service import checkout as checkout_svc
from app.domains.settlement.service.settlement import apply_processor_event
from tests import world
from tests.api.people import on_the_phone


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test', venmo_handle = 'alex-tennis' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher


async def _paid(teacher: dict, booker: dict, junior: dict, session_id: str, tag: str) -> str:
    done = await booking_svc.book(
        db.db, booker, NewBooking.model_validate({"sessionId": session_id, "playerIds": [junior["id"]], "method": "card"}), f"ord_{tag}"
    )
    booking_id = done["booking"]["id"]
    await checkout_svc.booking_checkout_url(db.db, booking_id)
    [payment] = await db.db.query("SELECT id, checkout_session_id FROM payments WHERE booking_id = $1", [booking_id])
    await apply_processor_event(
        db.db,
        f"evt_{tag}",
        {
            "type": "checkout.completed",
            "paymentId": payment["id"],
            "paymentIntentId": f"pi_{tag}",
            "card": {"id": "pm_x"},
            "sessionId": payment["checkout_session_id"],
        },
        "dev",
    )
    return booking_id


async def _remove_confirms(api: httpx.AsyncClient, coach_headers: dict[str, str], session_id: str) -> dict[str, str]:
    roster = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert roster.status_code == 200, roster.text[:300]
    return {r["playerName"]: r["removeConfirm"] for r in roster.json()["items"]}


async def test_remove_confirm_names_the_payer(api: httpx.AsyncClient) -> None:
    teacher = await _coach()
    coach_headers = await on_the_phone(teacher)
    group = await world.lesson(teacher, audience="all", kind="group", capacity=6, priceCents=5500, methods=["card"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    session_id = session["id"]
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2013)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await _paid(teacher, dave, noah, session_id, "rw_noah")
    maya = await world.player("Maya Chen")
    [maya_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    await _paid(teacher, maya, {"id": maya_player["id"]}, session_id, "rw_maya")
    sam = await world.player("Sam Rivera")
    glo = await world.junior(dave, "Glo Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [glo["id"]])
    await _paid(teacher, dave, glo, session_id, "rw_glo")
    await db.db.query("UPDATE players SET guardian_user_id = $1 WHERE id = $2", [sam["userId"], glo["id"]])
    confirms = await _remove_confirms(api, coach_headers, session_id)
    assert confirms["Noah Kim"].startswith("Dave is told and gets $") and "back on their card" in confirms["Noah Kim"]
    assert confirms["Maya Chen"].startswith("Maya is told and gets $") and "back on their card" in confirms["Maya Chen"]
    assert confirms["Glo Kim"].startswith("Dave is told and gets $") and "back on their card" in confirms["Glo Kim"]
