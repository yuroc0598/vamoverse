from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx
import pytest

from app.core import clock, db
from app.core.ids import new_id
from app.domains.bookings.repo import lesson_requests as lesson_repo
from tests import world
from tests.api.people import on_the_phone, refusal

PLAYERS = "/v1/players"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _session_id(offering_id: str) -> str:
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    return row["id"]


async def _child(items: list[dict], junior_id: str) -> dict:
    return next(player for player in items if player["id"] == junior_id)


async def test_adding_a_child_appends_the_parents_last_name(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Dave Kim"))
    made = await api.post(PLAYERS, headers=_new(phone), json={"displayName": "Taylor", "birthYear": 2016, "guardianConsent": True})
    assert made.status_code == 201, made.text[:200]
    assert made.json()["displayName"] == "Taylor Kim"
    full = await api.post(PLAYERS, headers=_new(phone), json={"displayName": "Noah Kim", "birthYear": 2015, "guardianConsent": True})
    assert full.json()["displayName"] == "Noah Kim"


async def test_two_children_cannot_share_a_first_name(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Dave Kim"))
    first = await api.post(PLAYERS, headers=_new(phone), json={"displayName": "Noah Kim", "birthYear": 2015, "guardianConsent": True})
    assert first.status_code == 201, first.text[:200]
    again = await api.post(PLAYERS, headers=_new(phone), json={"displayName": "Noah Ray", "birthYear": 2016, "guardianConsent": True})
    status, code, reason = refusal(again)
    assert (status, code, reason) == (409, "conflict", "junior_duplicate_name")
    assert again.json()["error"]["details"]["field"] == "displayName"
    assert "Noah" in again.json()["error"]["message"]


async def test_renaming_a_child_to_a_siblings_name_is_refused(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    taken = await api.patch(f"{PLAYERS}/{leo['id']}", headers=phone, json={"displayName": "Noah Ray"})
    assert refusal(taken) == (409, "conflict", "junior_duplicate_name")
    renamed = await api.patch(f"{PLAYERS}/{noah['id']}", headers=phone, json={"displayName": "Owen Kim"})
    assert renamed.status_code == 200, renamed.text[:200]
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    names = [player["displayName"] for player in listed]
    assert "Owen Kim" in names and "Noah Kim" not in names and "Leo Kim" in names


async def test_renaming_a_child_follows_the_same_rules_as_adding(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    bare = await api.patch(f"{PLAYERS}/{leo['id']}", headers=phone, json={"displayName": "Max"})
    assert bare.status_code == 200, bare.text[:200]
    assert bare.json()["displayName"] == "Max Kim"
    kept = await api.patch(f"{PLAYERS}/{noah['id']}", headers=phone, json={"displayName": "Noah Ray"})
    assert kept.status_code == 200, kept.text[:200]
    taken = await api.patch(f"{PLAYERS}/{noah['id']}", headers=phone, json={"displayName": "Max Ray"})
    assert refusal(taken) == (409, "conflict", "junior_duplicate_name")


async def test_an_older_child_can_still_be_edited(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET birth_year = 2008 WHERE id = $1", [junior["id"]])
    renamed = await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"displayName": "Noah Ray"})
    assert renamed.status_code == 200, renamed.text[:200]
    leveled = await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"ntrp": 3.0})
    assert leveled.status_code == 200, leveled.text[:200]
    fixed = await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"birthYear": 2016})
    assert (fixed.status_code, fixed.json()["birthYear"]) == (200, 2016)


@pytest.mark.parametrize(
    ("moment", "too_young", "too_old"),
    [
        (timedelta(days=-30), 422, 422),
        (timedelta(hours=-13, minutes=-55), 400, 422),
        (timedelta(hours=8, minutes=5), 422, 400),
        (timedelta(hours=12, minutes=5), 422, 422),
    ],
    ids=["an ordinary day", "the new year has begun in Kiribati only", "it has begun in California but not everywhere", "it has begun everywhere"],
)
async def test_a_child_is_1_to_17(api: httpx.AsyncClient, moment: timedelta, too_young: int, too_old: int) -> None:
    phone = await on_the_phone(await world.player("Dave Kim"))
    clock.pin(datetime(clock.now().year + 1, 1, 1, tzinfo=UTC) + moment)
    year = world.current_year()
    for birth_year in (year - 1, year - 17):
        made = await api.post(PLAYERS, headers=_new(phone), json={"displayName": f"Kid{birth_year}", "birthYear": birth_year, "guardianConsent": True})
        assert made.status_code == 201, (birth_year, made.text[:200])
    for birth_year, status, reason in ((year, too_young, "birth_year_too_young"), (year - 18, too_old, "birth_date_adult")):
        made = await api.post(PLAYERS, headers=_new(phone), json={"displayName": f"Kid{birth_year}", "birthYear": birth_year, "guardianConsent": True})
        assert made.status_code == status, (birth_year, made.text[:200])
        assert status == 422 or made.json()["error"]["details"]["reason"] == reason
    assert len((await api.get(PLAYERS, headers=phone)).json()["items"]) == 3


async def test_a_parent_can_change_the_birth_year(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    changed = await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"birthYear": 2016})
    assert changed.status_code == 200, changed.text[:200]
    assert (changed.json()["birthYear"], changed.json()["birthDate"]) == (2016, None)
    exact = await api.post(PLAYERS, headers=_new(phone), json={"displayName": "Leo Kim", "birthDate": "2016-05-06", "guardianConsent": True})
    assert exact.status_code == 201, exact.text[:200]
    kept = await api.patch(f"{PLAYERS}/{exact.json()['id']}", headers=phone, json={"ntrp": 2.5})
    assert kept.json()["birthDate"] == "2016-05-06"


async def test_removing_a_child_ends_its_open_requests(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Priya Shah")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Lily Shah", 2023)
    assert (await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"tier": "beginner"})).status_code == 200
    booking_ids = []
    for day, kind in ((3, "group"), (5, "private")):
        lesson = await world.lesson(teacher, kind=kind, capacity=1 if kind == "private" else 6, startDate=world.in_days(day), audience="all")
        placed = await world.booked(parent, await _session_id(lesson["offering"]["id"]), playerIds=[junior["id"]], method="cash")
        booking_ids.append(placed["booking"]["id"])
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = ANY($1)", [booking_ids])
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    child = await _child(listed, junior["id"])
    assert child["upcomingCount"] == 0
    assert len(child["openRequests"]) == 2
    assert {request["coachName"] for request in child["openRequests"]} == {"Alex Rivera"}
    assert {request["providerId"] for request in child["openRequests"]} == {teacher["providerId"]}
    removed = await api.delete(f"{PLAYERS}/{junior['id']}", headers=phone)
    assert removed.status_code == 204, removed.text[:200]
    rows = await db.db.query("SELECT status, request_end_reason AS reason FROM bookings WHERE id = ANY($1)", [booking_ids])
    assert {(row["status"], row["reason"]) for row in rows} == {("withdrawn", "taken_back")}
    lines = await db.db.query("SELECT body FROM messages WHERE body LIKE '%took the request%'")
    assert len(lines) == 4
    cards = (await api.get("/v1/todo", headers=await on_the_phone(teacher))).json()
    cards = cards.get("cards", cards.get("items", []))
    assert not [c for c in cards if any(bid in str(c) for bid in booking_ids)]
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert junior["id"] not in [player["id"] for player in listed]


async def test_removing_a_child_ends_its_lesson_request(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Priya Shah")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Lily Shah", 2023)
    rid = new_id("lrq")
    await db.db.query(lesson_repo.INSERT, [rid, teacher["providerId"], junior["id"], parent["userId"], "private"])
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert (await _child(listed, junior["id"]))["openRequests"] == [{"coachName": "Alex Rivera", "providerId": teacher["providerId"]}]
    removed = await api.delete(f"{PLAYERS}/{junior['id']}", headers=phone)
    assert removed.status_code == 204, removed.text[:200]
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [rid])
    assert row["status"] == "withdrawn"
    coach_thread = (await api.get("/v1/todo/thread?includeDone=true", headers=await on_the_phone(teacher))).json()
    assert not [i for i in coach_thread["open"] if i["id"] == f"lesson:{rid}"]
    assert next(i for i in coach_thread["done"] if i["id"] == f"lesson:{rid}")["outcome"] == "Priya took the request back"
    family_done = (await api.get("/v1/todo/thread?includeDone=true", headers=phone)).json()["done"]
    assert next(i for i in family_done if i["id"] == f"lesson:{rid}")["outcome"] == "You took the request back"
    cards = (await api.get("/v1/todo", headers=await on_the_phone(teacher))).json()
    cards = cards.get("cards", cards.get("items", []))
    assert not [c for c in cards if rid in str(c)]


async def test_removing_a_child_names_one_coach_once_for_both_requests(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Priya Shah")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Lily Shah", 2023)
    lesson = await world.lesson(teacher, kind="group", capacity=6, startDate=world.in_days(3), audience="all")
    placed = await world.booked(parent, await _session_id(lesson["offering"]["id"]), playerIds=[junior["id"]], method="cash")
    await db.db.query("UPDATE bookings SET status = 'requested' WHERE id = $1", [placed["booking"]["id"]])
    rid = new_id("lrq")
    await db.db.query(lesson_repo.INSERT, [rid, teacher["providerId"], junior["id"], parent["userId"], "private"])
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert (await _child(listed, junior["id"]))["openRequests"] == [{"coachName": "Alex Rivera", "providerId": teacher["providerId"]}]
    removed = await api.delete(f"{PLAYERS}/{junior['id']}", headers=phone)
    assert removed.status_code == 204, removed.text[:200]
    [booking] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [placed["booking"]["id"]])
    [request] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [rid])
    assert (booking["status"], request["status"]) == ("withdrawn", "withdrawn")


async def test_removing_a_child_keeps_an_answered_lesson_request(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Priya Shah")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Lily Shah", 2023)
    rid = new_id("lrq")
    await db.db.query(lesson_repo.INSERT, [rid, teacher["providerId"], junior["id"], parent["userId"], "private"])
    await db.db.query("UPDATE lesson_requests SET status = 'declined' WHERE id = $1", [rid])
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert (await _child(listed, junior["id"]))["openRequests"] == []
    removed = await api.delete(f"{PLAYERS}/{junior['id']}", headers=phone)
    assert removed.status_code == 204, removed.text[:200]
    [row] = await db.db.query("SELECT status FROM lesson_requests WHERE id = $1", [rid])
    assert row["status"] == "declined"


async def test_removing_a_child_with_a_booking_is_refused_and_names_it(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    assert (await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"tier": "beginner"})).status_code == 200
    lesson = await world.lesson(teacher, audience="all")
    placed = await world.booked(parent, await _session_id(lesson["offering"]["id"]), playerIds=[junior["id"]], method="cash")
    refused = await api.delete(f"{PLAYERS}/{junior['id']}", headers=phone)
    status, code, reason = refusal(refused)
    assert (status, code, reason) == (409, "conflict", "kid_has_upcoming")
    assert placed["booking"]["id"] in refused.json()["error"]["details"]["bookingIds"]


async def test_family_lists_a_childs_coaches(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    junior = await world.junior(parent, "Noah Kim", 2015)
    assert (await api.patch(f"{PLAYERS}/{junior['id']}", headers=phone, json={"tier": "beginner"})).status_code == 200
    lesson = await world.lesson(teacher, audience="all")
    await world.booked(parent, await _session_id(lesson["offering"]["id"]), playerIds=[junior["id"]], method="cash")
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    child = await _child(listed, junior["id"])
    assert {"providerId": teacher["providerId"], "name": "Alex Rivera"} in child["coaches"]
    await db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [teacher["providerId"], junior["id"]])
    listed = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert (await _child(listed, junior["id"]))["coaches"] == []


async def test_display_age_counts_years_without_a_date() -> None:
    from app.domains.accounts.service.players import display_age

    assert display_age({"birthDate": None, "birthYear": 2016}, "2026-11-30") == 10
    assert display_age({"birthDate": "2016-05-06", "birthYear": None}, "2026-11-30") == 10
    assert display_age({"birthDate": "2016-12-30", "birthYear": None}, "2026-11-30") == 10
    assert display_age({"birthDate": None, "birthYear": 2016}, "2027-01-05") == 11
    assert display_age({"birthDate": None, "birthYear": None}, "2026-11-30") is None


async def test_adult_boundary_still_counts_from_december_31() -> None:
    from app.domains.accounts.service.players import age_on, effective_birth_date

    assert effective_birth_date({"birthDate": None, "birthYear": 2008}) == "2008-12-31"
    assert age_on("2008-12-31", "2026-12-24") == 17


async def test_same_key_twice_adds_one_child(api: httpx.AsyncClient) -> None:
    phone = await on_the_phone(await world.player("Dana Dup"))
    headers = {**phone, "Idempotency-Key": uuid4().hex}
    kid = {"displayName": "Emma Dup", "birthYear": 2016, "guardianConsent": True}
    first = await api.post(PLAYERS, headers=headers, json=kid)
    second = await api.post(PLAYERS, headers=headers, json=kid)
    assert (first.status_code, second.status_code, second.headers.get("idempotency-replayed")) == (201, 201, "true")
    items = (await api.get(PLAYERS, headers=phone)).json()["items"]
    assert [m["displayName"] for m in items if m["displayName"].startswith("Emma")] == ["Emma Dup"]
