import httpx
import pytest

from app.core import db as _db
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.bookings.service.invites import remind_unconfirmed_invites
from tests import world
from tests.stories import people


async def _invited(api: httpx.AsyncClient, starts_in_hours: float) -> dict:
    teacher, parent = await people.connected_coach_and_player()
    return await people.coach_invites(api, teacher, parent, starts_in_hours=starts_in_hours, startDate=world.in_days(5))


async def test_invite_must_confirm_24_hours_before(api: httpx.AsyncClient) -> None:
    found = await _invited(api, 72)
    gap = (found["booking"]["startsAt"] - found["booking"]["expiresAt"]).total_seconds()
    assert gap == 24 * 3600


@pytest.mark.parametrize("starts_in_hours,expected_gap", [(10, 2 * 3600)])
async def test_invite_inside_a_day_keeps_two_hours(api: httpx.AsyncClient, starts_in_hours: float, expected_gap: float) -> None:
    found = await _invited(api, starts_in_hours)
    gap = (found["booking"]["startsAt"] - found["booking"]["expiresAt"]).total_seconds()
    assert gap == expected_gap


async def test_invite_two_hours_out_keeps_thirty_minutes_from_now(api: httpx.AsyncClient) -> None:
    found = await _invited(api, 2)
    [now] = await _db.db.query("SELECT now() AS at")
    assert (found["booking"]["expiresAt"] - now["at"]).total_seconds() > 29 * 60


async def test_unconfirmed_invites_remind_once_48_hours_before(api: httpx.AsyncClient) -> None:
    found = await _invited(api, 72)
    bid = found["booking"]["id"]
    assert await remind_unconfirmed_invites(_db.db) == 0
    await _db.db.query(
        "UPDATE sessions s SET starts_at = now() + interval '47 hours', ends_at = now() + interval '48 hours'"
        " FROM bookings b WHERE b.id = $1 AND s.id = b.session_id",
        [bid],
    )
    await _db.db.query("UPDATE bookings SET offer_expires_at = now() + interval '23 hours', created_at = now() - interval '25 hours' WHERE id = $1", [bid])
    assert await remind_unconfirmed_invites(_db.db) == 1
    assert await remind_unconfirmed_invites(_db.db) == 0
    notes = await _db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'booking.confirm_reminder'", [found["parent"]["userId"]])
    assert notes[0]["n"] == 1


async def test_unconfirmed_invites_skip_young_invites(api: httpx.AsyncClient) -> None:
    found = await _invited(api, 30)
    await _db.db.query("UPDATE bookings SET created_at = now() WHERE id = $1", [found["booking"]["id"]])
    assert await remind_unconfirmed_invites(_db.db) == 0


async def test_expired_invite_opens_the_spot_and_tells_the_coach(api: httpx.AsyncClient) -> None:
    found = await _invited(api, 72)
    bid = found["booking"]["id"]
    await _db.db.query("UPDATE bookings SET offer_expires_at = now() - interval '1 minute' WHERE id = $1", [bid])
    await expire_holds(_db.db)
    [row] = await _db.db.query("SELECT status FROM bookings WHERE id = $1", [bid])
    assert row["status"] == "expired"
    notes = await _db.db.query("SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND kind = 'booking.unconfirmed'", [found["teacher"]["userId"]])
    assert notes[0]["n"] == 1
