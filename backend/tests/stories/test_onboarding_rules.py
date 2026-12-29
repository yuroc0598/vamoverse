import asyncio
from uuid import uuid4

import httpx

from app.core import db as _db
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from tests import world
from tests.api.people import delete_account, on_the_phone, refusal


async def _fresh(api: httpx.AsyncClient, name: str) -> tuple[dict, dict]:
    del api
    made = await ensure_actor(_db.db, {"id": f"usr_{uuid4().hex[:12]}", "email": f"{uuid4().hex[:8]}@example.com", "name": name})
    await _db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [made["userId"], world.new_phone()])
    fresh = await load_actor(_db.db, made["userId"])
    assert fresh is not None
    return fresh, await on_the_phone(fresh)


async def _complete(api: httpx.AsyncClient, headers: dict, body: dict) -> httpx.Response:
    return await api.post("/v1/me/onboarding", headers=headers, json=body)


async def test_coaching_needs_an_adult_and_creates_the_provider_at_once(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "Alex Coach")
    assert refusal(await _complete(api, phone, {"displayName": "Alex", "adult": False, "playsTennis": False, "offersCoaching": True})) == (
        400,
        "bad_request",
        "not_adult",
    )
    done = await _complete(api, phone, {"displayName": "Alex Rivera", "adult": True, "offersCoaching": True, "playsTennis": False})
    assert done.status_code == 200, done.text[:200]
    actor = done.json()["actor"]
    assert actor["onboarded"] is True
    assert actor["adultConfirmed"] is True
    assert actor["displayName"] == "Alex Rivera"
    assert actor["providerId"]
    [provider] = await _db.db.query("SELECT slug FROM providers WHERE id = $1", [actor["providerId"]])
    assert provider["slug"] == "alex-rivera"


async def test_playing_without_a_level_and_goals_need_playing(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "Nico")
    started = await _complete(api, phone, {"displayName": "Nico", "adult": True, "playsTennis": True})
    assert started.status_code == 200, started.text[:200]
    assert started.json()["actor"]["needsRatingOrTier"] is True
    _, tier_phone = await _fresh(api, "Nico Tier")
    assert refusal(await _complete(api, tier_phone, {"displayName": "Nico Tier", "adult": True, "playsTennis": True, "level": {"tier": "orange_ball"}})) == (
        400,
        "bad_request",
        "tier_juniors_only",
    )
    _, goals_phone = await _fresh(api, "Nico Goals")
    assert refusal(
        await _complete(api, goals_phone, {"displayName": "Nico Goals", "adult": True, "playsTennis": False, "goals": ["Get fit"], "booksForKids": True})
    ) == (
        400,
        "bad_request",
        "goals_require_plays",
    )
    _, rated_phone = await _fresh(api, "Nico Rated")
    done = await _complete(api, rated_phone, {"displayName": "Nico Rated", "adult": True, "playsTennis": True, "level": {"ntrp": 4.0}})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["actor"]["needsRatingOrTier"] is False


async def test_goals_city_and_kid_interests_are_stored(api: httpx.AsyncClient) -> None:
    made, phone = await _fresh(api, "Priya Shah")
    done = await _complete(
        api,
        phone,
        {
            "displayName": "Priya Shah",
            "adult": True,
            "playsTennis": True,
            "level": {"ntrp": 3.5},
            "goals": ["Get fit", "Meet people to play with"],
            "city": "Fremont",
            "booksForKids": True,
            "kids": [{"displayName": "Avery Shah", "birthYear": 2016, "guardianConsent": True, "interests": ["lessons", "camps"]}],
        },
    )
    assert done.status_code == 200, done.text[:200]
    assert done.json()["next"] == "return"
    [me] = await _db.db.query("SELECT goals, city FROM users WHERE id = $1", [made["userId"]])
    assert me == {"goals": ["Get fit", "Meet people to play with"], "city": "Fremont"}
    [kid] = await _db.db.query("SELECT interests FROM players WHERE id = $1", [done.json()["kids"][0]["id"]])
    assert kid == {"interests": ["lessons", "camps"]}


async def test_onboarding_needs_a_pick_kids_and_consent(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "Picky Pat")
    assert refusal(await _complete(api, phone, {"displayName": "Picky Pat", "adult": True, "playsTennis": False})) == (
        400,
        "bad_request",
        "nothing_picked",
    )
    assert refusal(await _complete(api, phone, {"displayName": "Picky Pat", "adult": True, "playsTennis": False, "booksForKids": True})) == (
        400,
        "bad_request",
        "kids_required",
    )
    assert refusal(
        await _complete(
            api,
            phone,
            {
                "displayName": "Picky Pat",
                "adult": True,
                "playsTennis": False,
                "booksForKids": True,
                "kids": [{"displayName": "Noah Pat", "birthYear": 2016, "guardianConsent": False}],
            },
        )
    ) == (400, "bad_request", "guardian_consent_required")
    done = await _complete(
        api,
        phone,
        {
            "displayName": "Picky Pat",
            "adult": True,
            "playsTennis": False,
            "booksForKids": True,
            "kids": [{"displayName": "Noah Pat", "birthYear": 2016, "guardianConsent": True}],
        },
    )
    assert done.status_code == 200, done.text[:200]
    assert len(done.json()["kids"]) == 1


async def test_onboarding_kid_level_errors_name_the_kid_field(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "Picky Pat")
    denied = await _complete(
        api,
        phone,
        {
            "displayName": "Picky Pat",
            "adult": True,
            "playsTennis": False,
            "booksForKids": True,
            "kids": [{"displayName": "Noah Pat", "birthYear": 2016, "guardianConsent": True, "level": {"ntrp": 4.0, "tier": "orange_ball"}}],
        },
    )
    assert denied.status_code == 400, denied.text[:200]
    assert denied.json()["error"]["details"]["reason"] == "tier_with_rating"
    assert denied.json()["error"]["details"]["field"] == "kids.0.level"


async def test_onboarding_twice_is_refused_and_usernames_stick(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "Maya Chen")
    done = await _complete(api, phone, {"displayName": "Maya Chen", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}, "username": "mayachen"})
    assert done.status_code == 200, done.text[:200]
    assert done.json()["actor"]["username"] == "mayachen"
    again = await _complete(api, phone, {"displayName": "Maya Chen", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}})
    assert refusal(again) == (409, "conflict", "already_onboarded")


async def test_concurrent_onboarding_commits_once(api: httpx.AsyncClient) -> None:

    _, phone = await _fresh(api, "Racy Rita")
    first, second = await asyncio.gather(
        _complete(api, phone, {"displayName": "Racy Rita", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}}),
        _complete(api, phone, {"displayName": "Racy Rita", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}}),
    )
    assert sorted([first.status_code, second.status_code]) == [200, 409]


async def test_fresh_account_deletes_without_players(api: httpx.AsyncClient) -> None:
    made, phone = await _fresh(api, "Quinn Quit")
    gone = await delete_account(api, phone)
    assert gone.status_code in (200, 204), gone.text[:200]
    [row] = await _db.db.query("SELECT deleted_at FROM users WHERE id = $1", [made["userId"]])
    assert row["deleted_at"] is not None
