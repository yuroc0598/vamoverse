import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, coach = await people.coach()
    await people.pay_methods(api, coach, cash=False)
    await _db.db.query("UPDATE providers SET cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]])
    late_made = await world.lesson(teacher, kind="private", title="Private", capacity=1, methods=["cash"], priceCents=9000, startDate=world.in_days(4))
    late = await people.session_id(late_made["offering"]["id"])
    await people.soon(late)
    early_made = await world.lesson(
        teacher,
        kind="private",
        title="Private",
        capacity=1,
        methods=["cash"],
        priceCents=9000,
        startDate=world.in_days(6),
        startTime="10:00",
    )
    early = await people.session_id(early_made["offering"]["id"])
    maya = await world.player("Maya Chen")
    late_made = await people.book(api, maya, late, method="cash")
    early_made = await people.book(api, maya, early, method="cash")
    await _db.db.query("UPDATE bookings SET status = 'confirmed' WHERE id = ANY($1)", [[late_made["booking"]["id"], early_made["booking"]["id"]]])
    return {"maya": maya, "late": late_made["booking"]["id"], "early": early_made["booking"]["id"]}


async def test_reschedule_shows_with_no_terms_outside_the_window(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    targets = await api.get(f"/v1/bookings/{w['early']}/move-targets", headers=await on_the_phone(w["maya"]))
    assert targets.status_code == 200, targets.text[:300]
    body = targets.json()
    assert body["allowed"] is True
    assert body["cancelTerms"] is None


async def test_reschedule_hides_inside_the_window_with_late_terms(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    targets = await api.get(f"/v1/bookings/{w['late']}/move-targets", headers=await on_the_phone(w["maya"]))
    assert targets.status_code == 200, targets.text[:300]
    body = targets.json()
    assert body["allowed"] is False
    assert body["times"] == []
    assert body["cancelTerms"] is not None
    assert body["cancelTerms"]["late"] is True
    assert isinstance(body["cancelTerms"]["summary"], str)
