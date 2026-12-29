import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import book, coach, player


async def test_picker_numbers_on_clients_contacts_group_people(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Coach Alex")
    await db.db.query("UPDATE providers SET home_area = 'Fremont' WHERE id = $1", [teacher["providerId"]])
    maya, maya_headers = await player("Maya Chen")
    await db.db.query("UPDATE users SET city = 'Palo Alto' WHERE id = $1", [maya["userId"]])
    dave, dave_headers = await player("Dave Kim")
    await db.db.query("UPDATE users SET city = 'Mountain View' WHERE id = $1", [dave["userId"]])
    kid = await api.post(
        "/v1/players",
        headers=keyed(dave_headers),
        json={
            "displayName": "Noah Kim",
            "birthDate": f"{int(world.today()[:4]) - 11}-04-01",
            "guardianConsent": True,
            "level": {"tier": "green_ball"},
        },
    )
    assert kid.status_code == 201, kid.text[:300]
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, maya, row["id"])
    juniors = await world.lesson(teacher, title="Junior Clinic", audience="juniors", startDate=world.in_days(3))
    [junior_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [juniors["offering"]["id"]])
    await book(api, dave, junior_row["id"], playerIds=[kid.json()["id"]])
    await db.db.query("UPDATE players SET ntrp = 3.5 WHERE user_id = $1", [maya["userId"]])
    await db.db.query("UPDATE players SET ntrp = 2.5 WHERE id = $1", [kid.json()["id"]])
    clients = await api.get("/v1/coach/clients", headers=teacher_headers)
    by_name = {c["playerName"]: c for c in clients.json()["items"]}
    assert by_name["Maya Chen"]["area"] == "Palo Alto"
    assert by_name["Maya Chen"]["ntrp"] == 3.5
    assert by_name["Maya Chen"]["utr"] is None
    assert by_name["Maya Chen"]["roleLabel"] == "Player"
    assert by_name["Noah Kim"]["area"] == "Mountain View"
    assert by_name["Noah Kim"]["ntrp"] == 2.5
    assert by_name["Noah Kim"]["utr"] is None
    assert by_name["Noah Kim"]["roleLabel"] == "Student"
    contacts = await api.get("/v1/threads/contacts", headers=maya_headers)
    [alex] = [c for c in contacts.json()["coaches"] if c["label"] == "Coach Alex"]
    assert alex["area"] == "Fremont" and alex["ntrp"] is None and alex["utr"] is None and alex["roleLabel"] == "Coach"
    dana, dana_headers = await player("Dana Cruz")
    await db.db.query("UPDATE users SET city = 'Oakland' WHERE id = $1", [dana["userId"]])
    asked = await api.post("/v1/connection-requests", headers=keyed(maya_headers), json={"userId": dana["userId"]})
    accepted = await api.post(f"/v1/connection-requests/{asked.json()['requestId']}/accept", headers=keyed(dana_headers))
    assert accepted.status_code == 201, accepted.text[:300]
    contacts = await api.get("/v1/threads/contacts", headers=maya_headers)
    [dana_row] = [c for c in contacts.json()["others"] if c["label"] == "Dana Cruz"]
    assert dana_row["area"] == "Oakland" and dana_row["ntrp"] is None and dana_row["utr"] is None and dana_row["roleLabel"] == "Player"
    people = await api.get("/v1/threads/groups/people", headers=maya_headers)
    [dana_person] = [p for p in people.json()["people"] if p["name"] == "Dana Cruz"]
    assert dana_person["area"] == "Oakland" and dana_person["roleLabel"] == "Player"


async def test_picker_numeric_utr(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Coach Alex")
    pro, _ = await player("Uta Pro")
    await db.db.query("UPDATE players SET utr_singles = 10.1, ntrp = NULL WHERE user_id = $1", [pro["userId"]])
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    await book(api, pro, row["id"])
    clients = await api.get("/v1/coach/clients", headers=teacher_headers)
    [uta] = [c for c in clients.json()["items"] if c["playerName"] == "Uta Pro"]
    assert uta["ntrp"] is None and uta["utr"] == 10.1


async def test_search_keeps_city_rating_role_picker_numbers(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Coach Alex")
    await db.db.query("UPDATE providers SET home_area = 'Fremont' WHERE id = $1", [teacher["providerId"]])
    court = await api.post("/v1/coach/courts", headers=keyed(teacher_headers), json={"name": "Fremont"})
    assert court.status_code == 201, court.text[:300]
    _, maya_headers = await player("Maya Chen")
    found = await api.post("/v1/people/search", headers=maya_headers, json={"query": "Alex"})
    [alex] = [r for r in found.json()["results"] if r["name"] == "Coach Alex"]
    assert alex["city"] == "Fremont" and alex["area"] == "Fremont"
    assert alex["roleLabel"] == "Coach" and alex["pickerRole"] is None
    assert "ratingText" in alex
