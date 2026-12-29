import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, on_this_page, refusal


async def _strip_level(user_id: str) -> None:
    await _db.db.query(
        "UPDATE players SET utr_singles = NULL, utr_doubles = NULL, ntrp = NULL, wtn = NULL, tier = NULL WHERE user_id = $1",
        [user_id],
    )


async def _session_for_booking() -> dict:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    return session


async def test_level_gate_stops_lists_but_not_account_or_options(api: httpx.AsyncClient) -> None:
    person = await world.player("Old Player")
    phone = await on_the_phone(person)
    await _strip_level(person["userId"])
    assert refusal(await api.get("/v1/players", headers=phone)) == (403, "forbidden", "level_required")
    assert (await api.get("/v1/me/account", headers=phone)).status_code == 200
    assert (await api.get("/v1/levels", headers=phone)).status_code == 200
    fixed = await api.put("/v1/me/level", headers=phone, json={"playsTennis": True, "level": {"tier": "beginner"}})
    assert fixed.status_code == 200, fixed.text[:200]
    assert fixed.json()["needsRatingOrTier"] is False
    assert (await api.get("/v1/players", headers=phone)).status_code == 200


async def test_never_booked_may_not_play_but_cannot_book_themselves(api: httpx.AsyncClient) -> None:
    session = await _session_for_booking()
    person = await world.player("Parent Pat")
    phone = await on_the_phone(person)
    await _strip_level(person["userId"])
    answered = await api.put("/v1/me/level", headers=phone, json={"playsTennis": False})
    assert answered.status_code == 200, answered.text[:200]
    assert answered.json()["needsRatingOrTier"] is False
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    denied = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [myself["id"]]})
    assert refusal(denied) == (403, "forbidden", "rating_or_tier_missing")


async def test_booked_before_must_enter_a_level(api: httpx.AsyncClient) -> None:
    session = await _session_for_booking()
    person = await world.player("Regular Rita")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    made = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [myself["id"]]})
    assert made.status_code == 201, made.text[:200]
    assert refusal(await api.put("/v1/me/level", headers=phone, json={"playsTennis": False})) == (
        400,
        "bad_request",
        "cannot_skip_level",
    )
    await _strip_level(person["userId"])
    assert refusal(await api.put("/v1/me/level", headers=phone, json={"playsTennis": True})) == (
        400,
        "bad_request",
        "rating_or_tier_missing",
    )


async def test_player_update_keeps_exactly_one_level(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    rated = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 3.5})
    assert rated.status_code == 200, rated.text[:200]
    assert (rated.json()["ntrp"], rated.json()["tier"]) == (3.5, None)
    assert refusal(await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"tier": "beginner"})) == (
        400,
        "bad_request",
        "tier_with_rating",
    )
    assert refusal(await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": None})) == (
        400,
        "bad_request",
        "rating_or_tier_required",
    )
    swapped = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": None, "tier": "advanced"})
    assert swapped.status_code == 200, swapped.text[:200]
    assert (swapped.json()["ntrp"], swapped.json()["tier"]) == (None, "advanced")


async def test_ratings_list_their_source(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    updated = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"utrSingles": 8.2, "utrProfileId": "123456", "ntrp": 4.0})
    assert updated.status_code == 200, updated.text[:200]
    [me] = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert me["ratings"] == [
        {"system": "utr_singles", "value": 8.2, "source": "utr_profile_linked"},
        {"system": "ntrp", "value": 4.0, "source": "self_reported"},
    ]
    assert me["needsRatingOrTier"] is False
    fuller = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"utrDoubles": 7.1, "wtn": 22.5})
    assert fuller.status_code == 200, fuller.text[:200]
    [rated] = (await api.get("/v1/players", headers=phone)).json()["items"]
    assert {"system": "utr_doubles", "value": 7.1, "source": "utr_profile_linked"} in rated["ratings"]
    assert {"system": "wtn", "value": 22.5, "source": "self_reported"} in rated["ratings"]
    renamed = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"displayName": "Maya Pro"})
    assert renamed.status_code == 200, renamed.text[:200]
    assert renamed.json()["displayName"] == "Maya Pro"
    assert (await api.get("/v1/me/account", headers=phone)).json()["displayName"] == "Maya Pro"


async def test_junior_with_rating_and_tier_is_refused(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    assert refusal(
        await api.post(
            "/v1/players",
            headers=phone,
            json={"displayName": "Kim", "birthYear": 2017, "guardianConsent": True, "level": {"ntrp": 4.0, "tier": "orange_ball"}},
        )
    ) == (400, "bad_request", "tier_with_rating")


async def test_tier_options_split_junior_and_adult(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    junior = await api.get("/v1/levels", headers=phone, params={"junior": "true"})
    assert junior.status_code == 200, junior.text[:200]
    assert [row["value"] for row in junior.json()["items"]] == [
        "red_ball",
        "orange_ball",
        "green_ball",
        "new",
        "beginner",
        "advanced_beginner",
        "intermediate",
        "advanced",
    ]
    adult = await api.get("/v1/levels", headers=phone)
    assert [row["value"] for row in adult.json()["items"]] == ["new", "beginner", "advanced_beginner", "intermediate", "advanced"]
    scoped = await api.get("/v1/levels", headers=phone, params={"playerId": myself["id"]})
    assert [row["value"] for row in scoped.json()["items"]] == ["new", "beginner", "advanced_beginner", "intermediate", "advanced"]


async def test_session_view_flags_a_level_missing_kid(api: httpx.AsyncClient) -> None:
    session = await _session_for_booking()
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Kai Kim", 2015)
    await _db.db.query("UPDATE players SET tier = NULL WHERE id = $1", [kid["id"]])
    view = await api.get(f"/v1/sessions/{session['id']}", headers=phone)
    assert view.status_code == 200, view.text[:200]
    [entry] = [row for row in view.json()["family"] if row["id"] == kid["id"]]
    assert entry["needsRatingOrTier"] is True
    assert entry["eligibility"]["eligible"] is True
    made = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert made.status_code == 201, made.text[:200]


async def test_qr_stays_neutral_for_a_scanner_missing_a_level(api: httpx.AsyncClient) -> None:
    target = await world.player("QR Adult")
    code = (await api.get("/v1/qr", headers=await on_this_page(target))).json()["code"]
    scanner = await world.player("Level Less")
    await _strip_level(scanner["userId"])
    page = await on_this_page(scanner)
    assert (await api.post("/v1/qr/resolve", headers=page, json={"code": code})).json() == {"available": False}
    sent = await api.post("/v1/qr/connect", headers=page, json={"code": code})
    assert sent.status_code in (200, 201), sent.text[:200]
    assert sent.json() == {"available": False}
    assert (await api.get("/v1/connection-requests", headers=await on_the_phone(target))).json()["incoming"] == []


async def test_tier_sessions_confirm_matching_levels_and_ask_the_rest(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    tier_session = await world.lesson(teacher, levelTiers=["beginner", "intermediate"], capacity=4)
    [tier_id] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [tier_session["offering"]["id"]])
    rating_session = await world.lesson(teacher, levelSystem="ntrp", levelMin=3.0, levelMax=4.0, capacity=4, startTime="08:00")
    [rating_id] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [rating_session["offering"]["id"]])
    both_session = await world.lesson(teacher, levelSystem="ntrp", levelMin=3.0, levelMax=4.0, levelTiers=["intermediate"], capacity=4, startTime="10:00")
    [both_id] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [both_session["offering"]["id"]])
    tia = await world.player("Tia Tier")
    tia_phone = await on_the_phone(tia)
    tia_self = (await api.get("/v1/players", headers=tia_phone)).json()["items"][0]
    assert (await api.patch(f"/v1/players/{tia_self['id']}", headers=tia_phone, json={"tier": "intermediate"})).status_code == 200
    assert (await api.post("/v1/bookings", headers=tia_phone, json={"sessionId": tier_id["id"]})).json()["booking"]["status"] == "confirmed"
    assert (await api.post("/v1/bookings", headers=tia_phone, json={"sessionId": rating_id["id"]})).json()["booking"]["status"] == "requested"
    assert (await api.post("/v1/bookings", headers=tia_phone, json={"sessionId": both_id["id"]})).json()["booking"]["status"] == "confirmed"
    ray = await world.player("Ray Rated")
    ray_phone = await on_the_phone(ray)
    ray_self = (await api.get("/v1/players", headers=ray_phone)).json()["items"][0]
    assert (await api.patch(f"/v1/players/{ray_self['id']}", headers=ray_phone, json={"ntrp": 3.5})).status_code == 200
    assert (await api.post("/v1/bookings", headers=ray_phone, json={"sessionId": tier_id["id"]})).json()["booking"]["status"] == "requested"
    assert (await api.post("/v1/bookings", headers=ray_phone, json={"sessionId": rating_id["id"]})).json()["booking"]["status"] == "confirmed"


async def test_tier_options_need_sign_in_for_a_player(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    myself = (await api.get("/v1/players", headers=await on_the_phone(person))).json()["items"][0]
    assert (await api.get("/v1/levels", params={"playerId": myself["id"]})).status_code == 401


async def test_junior_keeps_a_birth_date(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Leo Kim", 2014)
    cleared = await api.patch(f"/v1/players/{kid['id']}", headers=phone, json={"birthDate": None})
    assert cleared.status_code == 200, cleared.text[:200]
    assert (cleared.json()["birthDate"], cleared.json()["birthYear"]) == (None, 2014)
    assert refusal(await api.patch(f"/v1/players/{kid['id']}", headers=phone, json={"birthDate": None, "birthYear": None})) == (
        422,
        "invalid_input",
        None,
    )


async def test_guardian_renames_a_junior_and_removed_kids_cannot_book(api: httpx.AsyncClient) -> None:
    parent = await world.player("Dave Kim")
    phone = await on_the_phone(parent)
    kid = await world.junior(parent, "Leo Kim", 2014)
    renamed = await api.patch(f"/v1/players/{kid['id']}", headers=phone, json={"displayName": "Leo Pro"})
    assert renamed.status_code == 200, renamed.text[:200]
    assert renamed.json()["displayName"] == "Leo Pro"
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    teacher = await world.coach("Alex Rivera")
    await _db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    offering = await world.lesson(teacher, audience="all")
    [session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [offering["offering"]["id"]])
    assert (await api.delete(f"/v1/players/{kid['id']}", headers=phone)).status_code == 204
    denied = await api.post("/v1/bookings", headers=phone, json={"sessionId": session["id"], "playerIds": [kid["id"]]})
    assert denied.status_code == 404, denied.text[:200]
