import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone, refusal


async def test_same_name_coaches_get_unique_links(api: httpx.AsyncClient) -> None:
    first = await world.coach("Sam Lee")
    second = await world.coach("Sam Lee")
    one = await api.get("/v1/coach/invite-page", headers=await on_the_phone(first))
    two = await api.get("/v1/coach/invite-page", headers=await on_the_phone(second))
    assert one.status_code == 200 and two.status_code == 200, (one.text[:200], two.text[:200])
    assert "/p/sam-lee?" in one.json()["inviteUrl"]
    assert "/p/sam-lee-2?" in two.json()["inviteUrl"]


async def test_coach_settings_update_and_guard(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    phone = await on_the_phone(coach)
    updated = await api.patch(
        "/v1/coach/settings",
        headers=phone,
        json={"ratePrivateCents": 9000, "cancelWindowHours": 12, "lateCancelFeePct": 0, "headline": "USPTA pro"},
    )
    assert updated.status_code == 200, updated.text[:200]
    assert updated.json()["ratePrivateCents"] == 9000
    assert updated.json()["headline"] == "USPTA pro"
    other = await world.coach("Jordan Blake")
    taken = await api.patch("/v1/coach/settings", headers=await on_the_phone(other), json={"slug": "alex-rivera"})
    assert taken.status_code == 409, taken.text[:200]
    player = await world.player("Maya Chen")
    denied = await api.get("/v1/coach/settings", headers=await on_the_phone(player))
    assert denied.status_code == 403, denied.text[:200]


async def test_courts_stay_with_their_owner(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Alex Rivera")
    other = await world.coach("Other Coach")
    phone = await on_the_phone(coach)
    made = await api.post(
        "/v1/coach/courts",
        headers=phone,
        json={"name": "Mitchell Park", "bookingUrl": "https://example.com/book", "bookingNote": "Opens 7 days ahead at 8am"},
    )
    assert made.status_code == 201, made.text[:200]
    assert refusal(await api.patch(f"/v1/coach/courts/{made.json()['id']}", headers=await on_the_phone(other), json={"name": "Hijack"})) == (
        404,
        "not_found",
        None,
    )
    bad = await api.post("/v1/coach/courts", headers=phone, json={"name": "Bad", "bookingUrl": "http://insecure.example.com"})
    assert bad.status_code == 422, bad.text[:200]
    listed = await api.get("/v1/coach/courts", headers=phone)
    assert listed.status_code == 200, listed.text[:200]
    assert [court["name"] for court in listed.json()["items"]] == ["Mitchell Park"]
    assert (await api.get("/v1/coach/courts", headers=await on_the_phone(other))).json()["items"] == []
    minimal = await api.post(
        "/v1/coach/courts",
        headers=phone,
        json={"name": "Central Park", "address": "", "notes": "", "bookingUrl": "", "bookingNote": ""},
    )
    assert minimal.status_code == 201, minimal.text[:200]
    assert minimal.json()["address"] is None and minimal.json()["bookingUrl"] is None


async def test_account_email_round_trip(api: httpx.AsyncClient) -> None:
    person = await world.player("Sam Park")
    phone = await on_the_phone(person)
    assert (await api.patch("/v1/me/account", headers=phone, json={"email": "sam@example.com", "notifyEmail": True})).status_code == 200
    assert (await api.get("/v1/me/account", headers=phone)).json()["emailNotifications"] == {"available": True, "on": True, "hint": None}
    assert (await api.patch("/v1/me/account", headers=phone, json={"displayName": "Sam Park", "email": None})).status_code == 200
    mail = (await api.get("/v1/me/account", headers=phone)).json()["emailNotifications"]
    assert mail == {"available": False, "on": False, "hint": "Add an email to get emails."}
    assert (await api.patch("/v1/me/account", headers=phone, json={"displayName": "Sam Park", "email": "sam@example.com"})).status_code == 200
    assert (await api.get("/v1/me/account", headers=phone)).json()["emailNotifications"] == {"available": True, "on": False, "hint": None}


async def test_adults_edit_their_own_player_profile(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Reyes")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    updated = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 3.5, "gender": "female"})
    assert updated.status_code == 200, updated.text[:200]
    assert (updated.json()["ntrp"], updated.json()["utrSingles"], updated.json()["gender"]) == (3.5, None, "female")
    assert refusal(await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 3.7})) == (422, "invalid_input", None)


async def test_player_partial_patches_leave_untouched_fields_alone(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    [myself] = (await api.get("/v1/players", headers=phone)).json()["items"]
    setup = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 3.5, "wtn": 20, "gender": "female"})
    assert setup.status_code == 200, setup.text[:200]
    assert (setup.json()["gender"], setup.json()["ntrp"], setup.json()["wtn"]) == ("female", 3.5, 20)
    gender_only = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"gender": "male"})
    assert gender_only.status_code == 200, gender_only.text[:200]
    assert (gender_only.json()["gender"], gender_only.json()["ntrp"], gender_only.json()["wtn"], gender_only.json()["tier"]) == ("male", 3.5, 20, None)
    rating_only = await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 4.0})
    assert rating_only.status_code == 200, rating_only.text[:200]
    assert (rating_only.json()["gender"], rating_only.json()["ntrp"], rating_only.json()["wtn"]) == ("male", 4.0, 20)


async def test_player_id_is_yours(api: httpx.AsyncClient) -> None:
    player = await world.player("Pete Player")
    coach = await world.coach("Coach Kim")
    mine = (await api.get("/v1/players", headers=await on_the_phone(player))).json()["items"]
    assert [row["id"] for row in mine] == [player["playerId"]]
    coached = (await api.get("/v1/players", headers=await on_the_phone(coach))).json()["items"]
    assert [row["id"] for row in coached] == [coach["playerId"]]


async def test_me_page_shows_level_and_cancel_texts(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Reyes")
    phone = await on_the_phone(person)
    myself = (await api.get("/v1/players", headers=phone)).json()["items"][0]
    assert (await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": 4.0, "tier": None})).status_code == 200
    me = (await api.get("/v1/me", headers=phone)).json()
    you = next(group for group in me["groups"] if group["key"] == "you")
    assert you["rows"][0]["detail"] == "NTRP 4.0"
    assert (await api.patch(f"/v1/players/{myself['id']}", headers=phone, json={"ntrp": None, "tier": "advanced"})).status_code == 200
    me = (await api.get("/v1/me", headers=phone)).json()
    assert next(group for group in me["groups"] if group["key"] == "you")["rows"][0]["detail"] == "Advanced"
    kid = await world.junior(person, "Leo Reyes", 2014)
    me = (await api.get("/v1/me", headers=phone)).json()
    family = next(group for group in me["groups"] if group["key"] == "family")
    leo_row = next(row for row in family["rows"] if row["key"] == f"kid:{kid['id']}")
    assert leo_row["detail"] == "Beginner"
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    me = (await api.get("/v1/me", headers=phone)).json()
    family = next(group for group in me["groups"] if group["key"] == "family")
    assert next(row for row in family["rows"] if row["key"] == f"kid:{kid['id']}")["detail"] == "Green ball"


@pytest.mark.parametrize(
    ("fee", "text"),
    [
        (100, "Free up to 12 hours before · Full late fee"),
        (50, "Free up to 12 hours before · Half late fee"),
        (0, "Free up to 12 hours before · Nothing late fee"),
        (25, "Free up to 12 hours before · 25% late fee"),
    ],
)
async def test_me_page_cancel_rules_text(api: httpx.AsyncClient, fee: int, text: str) -> None:
    coach = await world.coach("Alex Rivera")
    phone = await on_the_phone(coach)
    assert (await api.patch("/v1/coach/settings", headers=phone, json={"cancelWindowHours": 12, "lateCancelFeePct": fee})).status_code == 200
    me = (await api.get("/v1/me", headers=phone)).json()
    settings = next(group for group in me["groups"] if group["key"] == "settings")
    rules = next(row for row in settings["rows"] if row["key"] == "cancelRules")
    assert rules["detail"] == text


async def test_usernames_reserved_taken_and_suggested(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Chen")
    phone = await on_the_phone(person)
    assert refusal(await api.patch("/v1/me/account", headers=phone, json={"username": "help"})) == (422, "invalid_input", "username_reserved")
    other = await world.player("Sam Okafor")
    assert (await api.patch("/v1/me/account", headers=await on_the_phone(other), json={"username": "samokafor"})).status_code == 200
    assert refusal(await api.patch("/v1/me/account", headers=phone, json={"username": "samokafor"})) == (409, "conflict", "username_taken")
    suggested = await api.post("/v1/me/username-suggestions", headers=phone, json={"name": "Maya Chen"})
    assert suggested.status_code == 200, suggested.text[:200]
    assert suggested.json()["username"].startswith("maya")


async def test_signed_in_account_and_junior_me_page(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Reyes")
    phone = await on_the_phone(person)
    session = await api.get("/v1/auth/session", headers=phone)
    assert session.status_code == 200, session.text[:200]
    assert session.json()["userId"] == person["userId"]
    assert (await api.get("/v1/auth/session")).status_code == 200
    junior = await world.player("Young Player")
    await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [junior["userId"]])
    me = await api.get("/v1/me", headers=await on_the_phone(junior))
    assert me.status_code == 200, me.text[:200]
    you = next(group for group in me.json()["groups"] if group["key"] == "you")
    assert you["rows"][0]["detail"] is not None
