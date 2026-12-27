from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _verified_coach():
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering_id])
    return row["id"]


async def test_remove_junior_counts_business_upcoming(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = $1", [junior["id"]])
    pinned = datetime.now(UTC).replace(microsecond=0) - timedelta(days=60)
    clock.pin(pinned)
    try:
        bids = []
        for back in (30, 25, 20):
            lesson = await world.lesson(
                teacher, kind="group", capacity=6, audience="all", startDate=(datetime.now(UTC).date() - timedelta(days=back)).isoformat()
            )
            made = await api.post(
                "/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "playerIds": [junior["id"]]}
            )
            assert made.status_code == 201, made.text[:300]
            bids.append(made.json()["booking"]["id"])
        family = await api.get("/v1/players", headers=phone)
        assert family.status_code == 200, family.text[:300]
        [noah] = [p for p in family.json()["items"] if p["id"] == junior["id"]]
        assert noah["upcomingCount"] == 3 and noah["settling"] is False
        gone = await api.delete(f"/v1/players/{junior['id']}", headers=_new(phone))
        assert gone.status_code == 409, gone.text[:300]
        body = gone.json()["error"]
        assert (body["details"]["reason"], body["details"]["upcomingCount"]) == ("kid_has_upcoming", 3)
        assert sorted(body["details"]["bookingIds"]) == sorted(bids)
    finally:
        clock.pin(None)


async def test_add_junior_without_level_saves_beginner(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Priya Shah")
    phone = await on_the_phone(parent)
    added = await api.post("/v1/players", headers=_new(phone), json={"displayName": "Lily Shah", "birthYear": 2023, "guardianConsent": True})
    assert added.status_code == 201, added.text[:300]
    assert added.json()["tier"] == "beginner"
    family = await api.get("/v1/players", headers=phone)
    assert family.status_code == 200, family.text[:300]
    [lily] = [p for p in family.json()["items"] if p["id"] == added.json()["id"]]
    assert (lily["tier"], lily["needsRatingOrTier"]) == ("beginner", False)
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "playerIds": [lily["id"]]})
    assert made.status_code == 201, made.text[:300]


async def test_clear_junior_level_saves_beginner(api: httpx.AsyncClient, database: db.Db) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate', utr_singles = 5.0 WHERE id = $1", [junior["id"]])
    cleared = await api.patch(f"/v1/players/{junior['id']}", headers=_new(phone), json={"tier": None, "utrSingles": None})
    assert cleared.status_code == 200, cleared.text[:300]
    body = cleared.json()
    assert body["tier"] == "beginner" and body["utrSingles"] is None and body["utrDoubles"] is None and body["ntrp"] is None and body["wtn"] is None


async def test_clear_adult_level_still_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    parent = await world.player("Maya Chen")
    phone = await on_the_phone(parent)
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [me["id"]])
    cleared = await api.patch(f"/v1/players/{me['id']}", headers=_new(phone), json={"tier": None})
    assert cleared.status_code == 400, cleared.text[:300]
    assert cleared.json()["error"]["details"]["reason"] == "rating_or_tier_required"


@pytest.mark.parametrize(
    ("day", "older"), [((12, 29), 0), ((12, 31), 0), ((1, 1), 1)], ids=["before the birthday", "the last day of the year", "New Year's Day"]
)
async def test_age_counts_by_year_on_both_pages(api: httpx.AsyncClient, database: db.Db, day: tuple[int, int], older: int) -> None:
    teacher = await _verified_coach()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    this_year = clock.now().year
    year_only = await world.junior(parent, "Leo Kim", this_year - 10)
    exact = await world.junior(parent, "Noah Kim", this_year - 11)
    await db.db.query("UPDATE players SET birth_date = $2::date, birth_year = NULL WHERE id = $1", [exact["id"], f"{this_year - 11}-12-30"])
    await db.db.query("UPDATE players SET tier = 'beginner' WHERE id = ANY($1)", [[year_only["id"], exact["id"]]])
    lesson = await world.lesson(teacher, kind="group", capacity=6, audience="all")
    made = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": await _session_id(lesson["offering"]["id"]), "playerIds": [exact["id"]]})
    assert made.status_code == 201, made.text[:300]
    coach = await on_the_phone(teacher)
    clock.pin(datetime(this_year + older, *day, 20, 0, tzinfo=UTC))
    family = await api.get("/v1/players", headers=phone)
    assert family.status_code == 200, family.text[:300]
    by_id = {p["id"]: p for p in family.json()["items"]}
    assert (by_id[year_only["id"]]["age"], by_id[exact["id"]]["age"]) == (10 + older, 11 + older)
    person = await api.get(f"/v1/coach/players/{exact['id']}", headers=coach)
    assert person.status_code == 200, person.text[:300]
    assert person.json()["age"] == 11 + older
