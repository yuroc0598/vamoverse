from uuid import uuid4

import httpx

from app.core import db
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from tests import world
from tests.api.people import on_the_phone, refusal


def _new(headers: dict[str, str]) -> dict[str, str]:
    return {**headers, "Idempotency-Key": uuid4().hex}


async def _fresh(api: httpx.AsyncClient, tag: str) -> tuple[dict, dict[str, str]]:
    made = await ensure_actor(db.db, {"id": f"usr_{tag}", "email": f"{tag}@example.com", "name": "Taylor Skip"})
    suffix = abs(hash(tag)) % 9000 + 1000
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"], f"+1415555{suffix:04}"])
    fresh = await load_actor(db.db, made["userId"])
    assert fresh is not None
    return fresh, await on_the_phone(fresh)


async def test_taylor_skips_then_finishes(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor1")
    skipped = await api.post("/v1/me/setup/later", headers=_new(phone), json={"adult": True})
    assert skipped.status_code == 200
    assert skipped.json()["next"] == "return"
    me = (await api.get("/v1/me", headers=phone)).json()
    assert me["setup"] == {"step": "roles"}
    setup_groups = [g for g in me["groups"] if g["key"] == "setup"]
    assert [(r["key"], r["path"]) for r in setup_groups[0]["rows"]] == [("continueSetup", "/onboarding?step=roles")]
    assert [g["key"] for g in me["groups"]].index("setup") < [g["key"] for g in me["groups"]].index("settings")
    named = await api.post("/v1/me/setup/later", headers=_new(phone), json={"adult": True, "displayName": "Taylor Skip", "roles": ["player"]})
    assert named.status_code == 200
    assert (await api.get("/v1/me", headers=phone)).json()["setup"] == {"step": "about"}
    finished = await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={"displayName": "Taylor Skip", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}, "goals": ["Get fit"]},
    )
    assert finished.status_code == 200
    closed = (await api.get("/v1/me", headers=phone)).json()
    assert closed["setup"] is None
    assert [g["key"] for g in closed["groups"]] == ["you", "money", "coaching", "settings"]


async def test_skipped_account_cannot_book_and_hides_from_find(api: httpx.AsyncClient) -> None:
    fresh, phone = await _fresh(api, "taylor2")
    skipped = await api.post("/v1/me/setup/later", headers=_new(phone), json={"adult": True, "displayName": "Taylor Two", "roles": ["player"]})
    assert skipped.status_code == 200
    coach = await world.coach("Holly Host")
    lesson = await world.lesson(coach, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    refused = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session["id"]})
    assert refused.json()["error"]["details"]["reason"] == "rating_or_tier_missing"
    found = (await api.post("/v1/people/search", headers=await on_the_phone(coach), json={"query": "Taylor Two"})).json()
    assert all(p["userId"] != fresh["userId"] for p in found["results"])
    await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={"displayName": "Taylor Two", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}, "goals": ["Get fit"]},
    )
    booked = await api.post("/v1/bookings", headers=_new(phone), json={"sessionId": session["id"]})
    assert booked.status_code in (200, 201)
    found_after = (await api.post("/v1/people/search", headers=await on_the_phone(coach), json={"query": "Taylor Two"})).json()
    assert any(p["userId"] == fresh["userId"] for p in found_after["results"])


async def test_older_account_has_no_setup(api: httpx.AsyncClient) -> None:
    player = await world.player("Pam Prior")
    me = (await api.get("/v1/me", headers=await on_the_phone(player))).json()
    assert me["setup"] is None
    assert "setup" not in [g["key"] for g in me["groups"]]


async def test_parent_skips_and_reads_me(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor3")
    skipped = await api.post(
        "/v1/me/setup/later",
        headers=_new(phone),
        json={
            "adult": True,
            "displayName": "Taylor Parent",
            "roles": ["parent"],
            "kids": [{"displayName": "Kid Skip", "birthYear": 2016, "guardianConsent": True}],
        },
    )
    assert skipped.status_code == 200
    assert skipped.json()["kids"] != []
    assert (await api.get("/v1/me", headers=phone)).status_code == 200
    assert (await api.get("/v1/me", headers=phone)).json()["setup"] is None
    finished = await api.post(
        "/v1/me/onboarding", headers=_new(phone), json={"displayName": "Taylor Parent", "adult": True, "playsTennis": False, "booksForKids": True}
    )
    assert (finished.status_code, finished.json()["error"]["details"]["reason"]) == (409, "already_onboarded")


async def test_coach_skips_and_reads_me(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor4")
    skipped = await api.post("/v1/me/setup/later", headers=_new(phone), json={"adult": True, "displayName": "Taylor Coach", "roles": ["coach"]})
    assert skipped.status_code == 200
    assert (await api.get("/v1/me", headers=phone)).status_code == 200
    finished = await api.post(
        "/v1/me/onboarding",
        headers=_new(phone),
        json={"displayName": "Taylor Coach", "adult": True, "playsTennis": False, "booksForKids": False, "offersCoaching": True},
    )
    assert finished.status_code == 200
    assert (await api.get("/v1/me", headers=phone)).status_code == 200


async def test_empty_roles_skip_counts_as_player(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor5")
    skipped = await api.post("/v1/me/setup/later", headers=_new(phone), json={"adult": True, "displayName": "Taylor None", "roles": []})
    assert skipped.status_code == 200
    assert (await api.get("/v1/me", headers=phone)).status_code == 200
    me = (await api.get("/v1/me", headers=phone)).json()
    assert me["setup"] == {"step": "about"}


async def test_same_key_twice_onboards_one_child(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_dup")
    headers = {**phone, "Idempotency-Key": uuid4().hex}
    body = {
        "displayName": "Taylor Dup",
        "adult": True,
        "playsTennis": False,
        "booksForKids": True,
        "kids": [{"displayName": "Emma Dup", "birthYear": 2016, "guardianConsent": True}],
    }
    first = await api.post("/v1/me/onboarding", headers=headers, json=body)
    second = await api.post("/v1/me/onboarding", headers=headers, json=body)
    assert (first.status_code, second.status_code, second.headers.get("idempotency-replayed")) == (200, 200, "true")
    rows = await db.db.query("SELECT display_name FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_dup@example.com')")
    assert [r["display_name"] for r in rows] == ["Emma Dup"]


async def test_resaving_onboarding_keeps_the_same_child(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_resave")
    body = {
        "displayName": "Taylor Resave",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Avery", "birthYear": 2016, "guardianConsent": True}],
    }
    first = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
    assert (first.status_code, first.json()["kids"]) == (200, [{"id": first.json()["kids"][0]["id"], "displayName": "Avery"}])
    second = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
    assert (second.status_code, second.json()["kids"]) == (200, first.json()["kids"])
    rows = await db.db.query("SELECT display_name FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_resave@example.com')")
    assert [r["display_name"] for r in rows] == ["Avery Resave"]


async def test_resaving_with_another_avery_is_refused(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_avery")
    body = {
        "displayName": "Taylor Avery",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Avery Smith", "birthYear": 2016, "guardianConsent": True}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=body)).status_code == 200
    other = {**body, "kids": [{"displayName": "Avery Jones", "birthYear": 2016, "guardianConsent": True}]}
    refused = await api.post("/v1/me/onboarding", headers=_new(phone), json=other)
    assert refusal(refused) == (409, "conflict", "junior_duplicate_name")
    rows = await db.db.query("SELECT display_name FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_avery@example.com')")
    assert [r["display_name"] for r in rows] == ["Avery Smith"]


async def test_same_name_with_another_birth_year_is_refused(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_year")
    body = {
        "displayName": "Taylor Year",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Avery Smith", "birthYear": 2016, "guardianConsent": True}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=body)).status_code == 200
    other = {**body, "kids": [{"displayName": "Avery Smith", "birthYear": 2018, "guardianConsent": True}]}
    refused = await api.post("/v1/me/onboarding", headers=_new(phone), json=other)
    assert refusal(refused) == (409, "conflict", "junior_duplicate_name")
    rows = await db.db.query("SELECT display_name FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_year@example.com')")
    assert [r["display_name"] for r in rows] == ["Avery Smith"]


async def test_two_different_children_are_both_kept(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_two")
    body = {
        "displayName": "Taylor Two",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [
            {"displayName": "Emma Two", "birthYear": 2016, "guardianConsent": True},
            {"displayName": "Noah Two", "birthYear": 2018, "guardianConsent": True},
        ],
    }
    done = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
    assert done.status_code == 200
    again = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
    assert again.status_code == 200
    rows = await db.db.query(
        "SELECT display_name FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_two@example.com') ORDER BY display_name"
    )
    assert [r["display_name"] for r in rows] == ["Emma Two", "Noah Two"]


async def test_resaving_updates_level_gender_and_interests(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_refresh")
    body = {
        "displayName": "Taylor Refresh",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Emma Refresh", "birthYear": 2016, "guardianConsent": True}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=body)).status_code == 200
    changed = {
        **body,
        "kids": [
            {
                "displayName": "Emma Refresh",
                "birthYear": 2016,
                "guardianConsent": True,
                "gender": "female",
                "interests": ["lessons", "camps"],
                "level": {"ntrp": 3.5},
            }
        ],
    }
    again = await api.post("/v1/me/onboarding", headers=_new(phone), json=changed)
    assert again.status_code == 200
    [row] = await db.db.query(
        "SELECT gender, interests, ntrp FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_refresh@example.com')"
    )
    assert (row["gender"], row["interests"], row["ntrp"]) == ("female", ["lessons", "camps"], 3.5)
    kept = {**body, "kids": [{"displayName": "Emma Refresh", "birthYear": 2016, "guardianConsent": True}]}
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=kept)).status_code == 200
    [same] = await db.db.query(
        "SELECT gender, interests, ntrp FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_refresh@example.com')"
    )
    assert (same["gender"], same["interests"], same["ntrp"]) == ("female", ["lessons", "camps"], 3.5)
    [kid] = await db.db.query("SELECT id FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_refresh@example.com')")
    consents = await db.db.query("SELECT count(*) AS n FROM guardian_consents WHERE player_id = $1", [kid["id"]])
    assert consents[0]["n"] == 1


async def test_partial_level_resubmit_keeps_the_rest(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_partial")
    body = {
        "displayName": "Taylor Partial",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Emma Partial", "birthYear": 2016, "guardianConsent": True, "level": {"ntrp": 3.5}}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=body)).status_code == 200
    tier_only = {
        **body,
        "kids": [{"displayName": "Emma Partial", "birthYear": 2016, "guardianConsent": True, "level": {"wtn": 20}}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=tier_only)).status_code == 200
    [row] = await db.db.query("SELECT ntrp, wtn FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_partial@example.com')")
    assert (row["ntrp"], row["wtn"]) == (3.5, 20)


async def test_resaving_without_consent_changes_nothing(api: httpx.AsyncClient) -> None:
    _, phone = await _fresh(api, "taylor_notick")
    body = {
        "displayName": "Taylor Notick",
        "adult": True,
        "playsTennis": False,
        "offersCoaching": True,
        "booksForKids": True,
        "kids": [{"displayName": "Emma Notick", "birthYear": 2016, "guardianConsent": True}],
    }
    assert (await api.post("/v1/me/onboarding", headers=_new(phone), json=body)).status_code == 200
    unticked = {**body, "kids": [{"displayName": "Emma Notick", "birthYear": 2016, "guardianConsent": False, "gender": "female"}]}
    refused = await api.post("/v1/me/onboarding", headers=_new(phone), json=unticked)
    assert refusal(refused) == (400, "bad_request", "guardian_consent_required")
    [row] = await db.db.query("SELECT gender FROM players WHERE guardian_user_id = (SELECT id FROM users WHERE email = 'taylor_notick@example.com')")
    assert row["gender"] is None


async def test_new_coach_and_hitter_open_offerings_setup(api: httpx.AsyncClient) -> None:
    cases = [
        ("coach", {"offersCoaching": True}, None),
        ("hitter", {"offersHitting": True}, None),
        ("both", {"offersCoaching": True, "offersHitting": True}, None),
        (
            "bothkid",
            {"offersCoaching": True, "offersHitting": True, "booksForKids": True},
            [{"displayName": "Kid Offer", "birthYear": 2016, "guardianConsent": True}],
        ),
    ]
    for tag, offers, kids in cases:
        _, phone = await _fresh(api, f"offer_{tag}")
        body = {"displayName": f"Taylor {tag}", "adult": True, "playsTennis": False, **offers}
        if kids:
            body["kids"] = kids
        done = await api.post("/v1/me/onboarding", headers=_new(phone), json=body)
        assert (done.status_code, done.json()["next"]) == (200, "business"), tag
        me = (await api.get("/v1/me", headers=phone)).json()
        assert me["setup"] == {"step": "offerings"}, tag
        setup = next(group for group in me["groups"] if group["key"] == "setup")
        assert [row["path"] for row in setup["rows"]] == ["/onboarding?step=offerings"], tag


async def test_player_parent_finish_and_old_account_setup(api: httpx.AsyncClient) -> None:
    _, player_phone = await _fresh(api, "offer_player")
    done = await api.post(
        "/v1/me/onboarding",
        headers=_new(player_phone),
        json={"displayName": "Taylor Player", "adult": True, "playsTennis": True, "level": {"ntrp": 3.0}, "goals": ["Get fit"]},
    )
    assert done.status_code == 200
    assert (await api.get("/v1/me", headers=player_phone)).json()["setup"] is None
    _, parent_phone = await _fresh(api, "offer_parent")
    done = await api.post(
        "/v1/me/onboarding",
        headers=_new(parent_phone),
        json={
            "displayName": "Taylor Parent",
            "adult": True,
            "playsTennis": False,
            "booksForKids": True,
            "kids": [{"displayName": "Kid Offer", "birthYear": 2016, "guardianConsent": True}],
        },
    )
    assert done.status_code == 200
    assert (await api.get("/v1/me", headers=parent_phone)).json()["setup"] is None
    _, coach_phone = await _fresh(api, "offer_done")
    done = await api.post(
        "/v1/me/onboarding", headers=_new(coach_phone), json={"displayName": "Taylor Done", "adult": True, "playsTennis": False, "offersCoaching": True}
    )
    assert done.status_code == 200
    [prow] = await db.db.query("SELECT id FROM providers WHERE user_id = (SELECT id FROM users WHERE email = 'offer_done@example.com')")
    await db.db.query("UPDATE providers SET rate_private_cents = 6000, private_minutes = 60 WHERE id = $1", [prow["id"]])
    await db.db.query("INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 1, '09:00', '17:00')", [prow["id"]])
    await db.db.query("UPDATE providers SET pay_setup_at = now(), takes_cash = true WHERE id = $1", [prow["id"]])
    assert (await api.get("/v1/me", headers=coach_phone)).json()["setup"] is None
    old = await world.coach("Old Coach")
    await db.db.query("UPDATE users SET setup_open = false WHERE id = $1", [old["userId"]])
    assert (await api.get("/v1/me", headers=await on_the_phone(old))).json()["setup"] is None
    again = await api.post("/v1/me/onboarding", headers=_new(await on_the_phone(old)), json={"displayName": "Old Coach", "adult": True, "playsTennis": False})
    assert (again.status_code, again.json()["error"]["details"]["reason"]) == (409, "already_onboarded")
