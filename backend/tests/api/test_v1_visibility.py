from uuid import uuid4

import httpx

from app.core import db
from app.domains.students.service.joining import add_client
from tests import world
from tests.api.people import on_the_phone


def _keyed(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _hide(api: httpx.AsyncClient, headers: dict[str, str], key: str) -> None:
    answer = await api.patch("/v1/me/profile-visibility", headers=headers, json={key: False})
    assert answer.status_code == 200, answer.text[:200]


async def _connect(api: httpx.AsyncClient, a: dict[str, str], b_id: str, c: dict[str, str], d_id: str) -> None:
    assert (await api.post("/v1/follows", headers=_keyed(a), json={"userId": b_id})).status_code in (200, 201)
    assert (await api.post("/v1/follows", headers=_keyed(c), json={"userId": d_id})).status_code in (200, 201)


async def _person(api: httpx.AsyncClient, headers: dict[str, str], user_id: str) -> dict:
    answer = await api.get(f"/v1/people/{user_id}", headers=headers)
    assert answer.status_code == 200, answer.text[:200]
    return answer.json()


async def _coach_page(api: httpx.AsyncClient, headers: dict[str, str] | None, slug: str) -> dict:
    answer = await api.get(f"/v1/coaches/{slug}", headers=headers)
    assert answer.status_code == 200, answer.text[:200]
    return answer.json()


async def test_switches_round_trip(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Vis Vicky")
    await world.junior(coach, "Kid Vicky", 2016)
    headers = await on_the_phone(coach)
    first = (await api.get("/v1/me/profile-visibility", headers=headers)).json()["switches"]
    assert [s["key"] for s in first] == ["aboutMe", "city", "rating", "followCounts", "prices", "homeCourts", "credentials", "openClasses", "family"]
    assert [s["visible"] for s in first] == [True, True, True, True, True, True, True, True, False]
    updated = (await api.patch("/v1/me/profile-visibility", headers=headers, json={"city": False, "family": True})).json()["switches"]
    by_key = {s["key"]: s["visible"] for s in updated}
    assert (by_key["city"], by_key["family"]) == (False, True)
    again = (await api.get("/v1/me/profile-visibility", headers=headers)).json()["switches"]
    assert {s["key"]: s["visible"] for s in again}["city"] is False


async def test_players_see_no_coaching_lines(api: httpx.AsyncClient) -> None:
    player = await world.player("Paul Plain")
    headers = await on_the_phone(player)
    keys = [s["key"] for s in (await api.get("/v1/me/profile-visibility", headers=headers)).json()["switches"]]
    assert keys == ["aboutMe", "city", "rating", "followCounts"]
    answer = await api.patch("/v1/me/profile-visibility", headers=headers, json={"prices": False})
    assert (answer.status_code, answer.json()["error"]["details"]["reason"]) == (400, "not_applicable")
    assert (await api.patch("/v1/me/profile-visibility", headers=headers, json={"nope": True})).status_code == 422


async def test_coach_switch_writes_both_places(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Wendy Writes")
    headers = await on_the_phone(coach)
    await api.patch("/v1/me/profile-visibility", headers=headers, json={"credentials": False})
    [row] = await db.db.query("SELECT show_credentials FROM providers WHERE id = $1", [coach["providerId"]])
    assert row["show_credentials"] is False


async def test_open_class_visibility(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Clara Class")
    lesson = await world.lesson(coach)
    headers = await on_the_phone(coach)
    offering = lesson["offering"]["id"]
    assert (await api.put(f"/v1/coach/open-classes/{offering}/visibility", headers=headers, json={"visible": False})).json() == {
        "offeringId": offering,
        "visible": False,
    }
    assert (await api.put(f"/v1/coach/open-classes/{offering}/visibility", headers=headers, json={"visible": True})).json()["visible"] is True
    assert (await api.put("/v1/coach/open-classes/off_nope/visibility", headers=headers, json={"visible": False})).status_code == 404


async def test_intro_is_one_text(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Ina Intro")
    headers = await on_the_phone(coach)
    await api.patch("/v1/me/account", headers=headers, json={"aboutMe": "From edit profile"})
    [row] = await db.db.query(
        "SELECT u.about_me AS about_me, p.bio AS bio FROM users u JOIN providers p ON p.user_id = u.id WHERE u.id = $1", [coach["userId"]]
    )
    assert (row["about_me"], row["bio"]) == ("From edit profile", "From edit profile")
    await api.patch("/v1/coach/settings", headers=headers, json={"bio": "From the coach page"})
    [row] = await db.db.query(
        "SELECT u.about_me AS about_me, p.bio AS bio FROM users u JOIN providers p ON p.user_id = u.id WHERE u.id = $1", [coach["userId"]]
    )
    assert (row["about_me"], row["bio"]) == ("From the coach page", "From the coach page")


async def test_my_page_switch_writes_the_line_table(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Mira Mirror")
    headers = await on_the_phone(coach)
    await api.patch("/v1/coach/page", headers=headers, json={"showUpcoming": False})
    [row] = await db.db.query("SELECT visible FROM profile_line_visibility WHERE owner_user_id = $1 AND line = 'openClasses'", [coach["userId"]])
    assert row["visible"] is False


async def _player_owner(api: httpx.AsyncClient, name: str) -> tuple[dict, dict[str, str]]:
    owner = await world.player(name)
    headers = await on_the_phone(owner)
    await api.patch("/v1/me/account", headers=headers, json={"city": "Reno", "aboutMe": "Tennis parent."})
    return owner, headers


async def _readers(api: httpx.AsyncClient, owner: dict, headers: dict[str, str]) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    friend = await world.player("Fay Friend")
    await _connect(api, headers, friend["userId"], await on_the_phone(friend), owner["userId"])
    return headers, stranger, await on_the_phone(friend)


async def test_about_me_switch(api: httpx.AsyncClient) -> None:
    owner, headers = await _player_owner(api, "Amy Intro")
    me, stranger, friend = await _readers(api, owner, headers)
    assert [(await _person(api, h, owner["userId"]))["aboutMe"] for h in (me, stranger, friend)] == ["Tennis parent."] * 3
    await _hide(api, headers, "aboutMe")
    assert [(await _person(api, h, owner["userId"]))["aboutMe"] for h in (me, stranger, friend)] == ["Tennis parent.", None, None]


async def test_city_switch(api: httpx.AsyncClient) -> None:
    owner, headers = await _player_owner(api, "Cid City")
    me, stranger, friend = await _readers(api, owner, headers)
    assert [(await _person(api, h, owner["userId"]))["city"] for h in (me, stranger, friend)] == ["Reno"] * 3
    await _hide(api, headers, "city")
    assert [(await _person(api, h, owner["userId"]))["city"] for h in (me, stranger, friend)] == ["Reno", None, None]
    found = (await api.post("/v1/people/search", headers=stranger, json={"query": "Cid City"})).json()["results"]
    assert [(p["city"], p["area"]) for p in found if p["userId"] == owner["userId"]] == [(None, None)]


async def test_rating_switch(api: httpx.AsyncClient) -> None:
    owner, headers = await _player_owner(api, "Rita Rated")
    me, stranger, friend = await _readers(api, owner, headers)
    coach = await world.coach("Carl Coach")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(owner, session["id"])
    coach_headers = await on_the_phone(coach)
    assert (await _person(api, me, owner["userId"]))["ratingText"] == "Intermediate"
    await _hide(api, headers, "rating")
    seen = [(await _person(api, h, owner["userId"]))["ratingText"] for h in (me, stranger, friend, coach_headers)]
    assert seen == ["Intermediate", None, None, "Intermediate"]
    found = (await api.post("/v1/people/search", headers=stranger, json={"query": "Rita Rated"})).json()["results"]
    assert [(p["ratingText"], p["ntrp"]) for p in found if p["userId"] == owner["userId"]] == [(None, None)]


async def test_follow_counts_switch(api: httpx.AsyncClient) -> None:
    owner, headers = await _player_owner(api, "Fay Counts")
    me, stranger, friend = await _readers(api, owner, headers)
    assert (await _person(api, stranger, owner["userId"]))["followCounts"] == {"following": 1, "followers": 1}
    await _hide(api, headers, "followCounts")
    assert [(await _person(api, h, owner["userId"]))["followCounts"] for h in (me, stranger, friend)] == [
        {"following": 1, "followers": 1},
        None,
        None,
    ]


async def _coach_owner(api: httpx.AsyncClient, name: str) -> tuple[dict, dict[str, str], str]:
    owner = await world.coach(name)
    headers = await on_the_phone(owner)
    await db.db.query("UPDATE providers SET home_area = 'Reno', rate_private_cents = 5000 WHERE id = $1", [owner["providerId"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [owner["providerId"]])
    return owner, headers, row["slug"]


async def test_prices_switch(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Pam Prices")
    me, stranger, friend = await _readers(api, owner, headers)
    assert [(await _coach_page(api, h, slug))["provider"]["ratePrivateCents"] for h in (me, stranger, friend)] == [5000] * 3
    await _hide(api, headers, "prices")
    assert [(await _coach_page(api, h, slug))["provider"]["ratePrivateCents"] for h in (me, stranger, friend)] == [5000, None, None]
    assert [[p["label"] for p in (await _coach_page(api, h, slug))["prices"]] for h in (me, stranger, friend)] == [["Private"], [], []]


async def test_home_courts_switch(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Hal Courts")
    me, stranger, friend = await _readers(api, owner, headers)
    assert (await api.post("/v1/coach/courts", headers=_keyed(headers), json={"name": "Center"})).status_code == 201
    assert [c["name"] for c in (await _coach_page(api, stranger, slug))["courts"]] == ["Center"]
    await _hide(api, headers, "homeCourts")
    assert [(await _coach_page(api, h, slug))["courts"] for h in (stranger, friend)] == [[], []]
    assert [c["name"] for c in (await _coach_page(api, me, slug))["courts"]] == ["Center"]


async def test_credentials_switch(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Cid Creds")
    me, stranger, friend = await _readers(api, owner, headers)
    assert (await api.post("/v1/coach/certifications", headers=_keyed(headers), json={"name": "USPTA", "yearEarned": 2020})).status_code in (200, 201)
    assert [c["name"] for c in (await _coach_page(api, stranger, slug))["provider"]["certifications"]] == ["USPTA"]
    await _hide(api, headers, "credentials")
    assert [(await _coach_page(api, h, slug))["provider"]["certifications"] for h in (stranger, friend)] == [[], []]
    assert [c["name"] for c in (await _coach_page(api, me, slug))["provider"]["certifications"]] == ["USPTA"]


async def test_open_classes_switch(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Ollie Open")
    me, stranger, friend = await _readers(api, owner, headers)
    lesson = await world.lesson(owner)
    await db.db.query("UPDATE offerings SET repeat_weekdays = '{6}', visibility = 'public', status = 'active' WHERE id = $1", [lesson["offering"]["id"]])
    assert [g["offeringId"] for g in (await _coach_page(api, stranger, slug))["groups"]] == [lesson["offering"]["id"]]
    hidden = await api.put(f"/v1/coach/open-classes/{lesson['offering']['id']}/visibility", headers=_keyed(headers), json={"visible": False})
    assert hidden.status_code == 200, hidden.text[:200]
    assert [(await _coach_page(api, h, slug))["groups"] for h in (stranger, friend)] == [[], []]
    assert [g["offeringId"] for g in (await _coach_page(api, me, slug))["groups"]] == [lesson["offering"]["id"]]
    shown = await api.put(f"/v1/coach/open-classes/{lesson['offering']['id']}/visibility", headers=_keyed(headers), json={"visible": True})
    assert shown.status_code == 200
    await _hide(api, headers, "openClasses")
    assert [(await _coach_page(api, h, slug))["groups"] for h in (stranger, friend)] == [[], []]
    assert [g["offeringId"] for g in (await _coach_page(api, me, slug))["groups"]] == [lesson["offering"]["id"]]


async def test_family_switch(api: httpx.AsyncClient) -> None:
    parent = await world.player("Pam Parent")
    headers = await on_the_phone(parent)
    kid = await world.junior(parent, "Kid Parent", 2016)
    teacher = await world.coach("Carl Cards")
    await add_client(db.db, teacher["providerId"], kid["id"], "booking")
    coach = await on_the_phone(teacher)

    async def _kids(h: dict[str, str]) -> list:
        found = (await api.post("/v1/people/search", headers=h, json={"query": "Pam Parent"})).json()["results"]
        return [p["kids"] for p in found if p["userId"] == parent["userId"]]

    assert [k["name"] for k in (await _kids(coach))[0]] == ["Kid Parent"]
    assert (await _person(api, coach, parent["userId"]))["childCount"] is None
    assert (await api.patch("/v1/me/profile-visibility", headers=headers, json={"family": True})).status_code == 200
    assert (await _person(api, coach, parent["userId"]))["childCount"] == 1
    assert [k["name"] for k in (await _kids(coach))[0]] == ["Kid Parent"]


async def test_coach_card_lines(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Cara Cards")
    await db.db.query("UPDATE players SET ntrp = 4.5 WHERE user_id = $1", [owner["userId"]])
    await world.lesson(owner)
    assert (await api.patch("/v1/coach/settings", headers=headers, json={"listed": True})).status_code == 200
    stranger = await on_the_phone(await world.player("Sam Stranger"))

    async def _card(h: dict[str, str] | None) -> dict:
        found = (await api.get("/v1/search", headers=h, params={"q": "Cara Cards"})).json()
        return next(c for c in found["people"] if c["slug"] == slug)

    shown = await _card(stranger)
    assert [shown["rating"], shown["area"]] == ["NTRP 4.5", "Reno"]
    await _hide(api, headers, "rating")
    await _hide(api, headers, "city")
    hidden = await _card(stranger)
    assert [hidden["rating"], hidden["area"]] == [None, None]
    signed_out = await _card(None)
    assert [signed_out["rating"], signed_out["area"]] == [None, None]


async def test_coach_page_carries_follow_state(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Fay Follow")
    _, stranger, friend = await _readers(api, owner, headers)
    page = await _coach_page(api, stranger, slug)
    assert page["userId"] == owner["userId"]
    assert page["follow"] == {"following": False, "followedBy": False, "connected": False}
    assert (await _coach_page(api, friend, slug))["follow"] == {"following": True, "followedBy": True, "connected": True}
    assert (await _coach_page(api, None, slug))["follow"] is None


async def test_person_page_child_count(api: httpx.AsyncClient) -> None:
    parent = await world.player("Pam Counter")
    headers = await on_the_phone(parent)
    await world.junior(parent, "Kid Counter", 2016)
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    assert (await _person(api, headers, parent["userId"]))["childCount"] == 1
    assert (await _person(api, stranger, parent["userId"]))["childCount"] is None
    assert (await api.patch("/v1/me/profile-visibility", headers=headers, json={"family": True})).status_code == 200
    assert (await _person(api, stranger, parent["userId"]))["childCount"] == 1


async def test_person_page_invite_for_teaching_coach(api: httpx.AsyncClient) -> None:
    student = await world.player("Ivy Invite")
    coach = await world.coach("Carl Invite")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(student, session["id"])
    [me_player] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [student["userId"]])
    coach_headers = await on_the_phone(coach)
    assert (await _person(api, coach_headers, student["userId"]))["invite"] == {"players": [{"playerId": me_player["id"], "name": "Ivy"}]}
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    assert (await _person(api, stranger, student["userId"]))["invite"] is None
    assert (await _person(api, await on_the_phone(student), student["userId"]))["invite"] is None


async def test_person_page_invite_lists_coached_kids(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Parent")
    noah = await world.junior(parent, "Noah Parent", 2016)
    leo = await world.junior(parent, "Leo Parent", 2018)
    parent_headers = await on_the_phone(parent)
    assert (await api.patch(f"/v1/players/{noah['id']}", headers=parent_headers, json={"tier": "beginner"})).status_code == 200
    assert (await api.patch(f"/v1/players/{leo['id']}", headers=parent_headers, json={"tier": "beginner"})).status_code == 200
    coach = await world.coach("Alex Coach")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    lesson2 = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="all", startDate=world.in_days(3))
    [session2] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson2["offering"]["id"]])
    await world.booked(parent, session2["id"], playerIds=[leo["id"]], method="cash")
    coach_headers = await on_the_phone(coach)
    assert (await _person(api, coach_headers, parent["userId"]))["invite"] == {
        "players": [{"playerId": noah["id"], "name": "Noah"}, {"playerId": leo["id"], "name": "Leo"}]
    }
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    assert (await _person(api, stranger, parent["userId"]))["invite"] is None


async def test_person_page_children_for_teaching_coach(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dan Dad")
    noah = await world.junior(parent, "Noah Dad", 2016)
    parent_headers = await on_the_phone(parent)
    assert (await api.patch(f"/v1/players/{noah['id']}", headers=parent_headers, json={"tier": "beginner"})).status_code == 200
    await db.db.query("UPDATE players SET utr_singles = 4.5 WHERE id = $1", [noah["id"]])
    coach = await world.coach("Al Coach")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [coach["providerId"]])
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="all")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"]], method="cash")
    kids = (await _person(api, await on_the_phone(coach), parent["userId"]))["children"]
    assert [(k["playerId"], k["name"], k["photoUrl"]) for k in kids] == [(noah["id"], "Noah", None)]
    assert kids[0]["line"].endswith(" · UTR 4.5") and kids[0]["line"][0].isdigit()
    stranger = await on_the_phone(await world.player("Sam Stranger"))
    assert (await _person(api, stranger, parent["userId"]))["children"] is None


async def test_coach_page_packs_follow_prices_switch(api: httpx.AsyncClient) -> None:
    owner, headers, slug = await _coach_owner(api, "Pam Packs")
    me, stranger, _ = await _readers(api, owner, headers)
    pack = await api.post(
        "/v1/coach/packages",
        headers=_keyed(headers),
        json={"name": "Ten privates", "credits": 10, "priceCents": 80000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:200]
    assert [p["name"] for p in (await _coach_page(api, stranger, slug))["packs"]] == ["Ten privates"]
    await _hide(api, headers, "prices")
    assert (await _coach_page(api, stranger, slug))["packs"] == []
    assert [p["name"] for p in (await _coach_page(api, me, slug))["packs"]] == ["Ten privates"]
