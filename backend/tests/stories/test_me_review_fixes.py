import asyncio

import httpx
import pytest

from app.core import db
from tests import world
from tests.stories.conftest import authed, fresh_phone, keyed, signup
from tests.stories.people import book, coach, player
from tests.stories.test_find_search import make_camp


async def add_kid(api: httpx.AsyncClient, headers: dict, name: str) -> dict:
    kid = await api.post(
        "/v1/players",
        headers=keyed(headers),
        json={"displayName": name, "birthDate": "2014-03-03", "guardianConsent": True, "level": {"tier": "green_ball"}},
    )
    assert kid.status_code == 201, kid.text[:300]
    return kid.json()


async def test_booking_and_removal_never_both_win(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    for i in range(4):
        group = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"], startDate=world.in_days(3 + i))
        [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
        _, dave_headers = await player(f"Dave {i}")
        kid = await add_kid(api, dave_headers, f"Kid {i}")
        removed, booked = await asyncio.gather(
            api.delete(f"/v1/players/{kid['id']}", headers=keyed(dave_headers)),
            api.post("/v1/bookings", headers=keyed(dave_headers), json={"sessionId": row["id"], "playerIds": [kid["id"]]}),
            return_exceptions=True,
        )
        assert isinstance(removed, httpx.Response) and isinstance(booked, httpx.Response)
        assert not (removed.status_code == 204 and booked.status_code == 201), (removed.text[:200], booked.text[:300])
        open_rows = await db.db.query(
            "SELECT 1 FROM bookings b JOIN players p ON p.id = b.player_id WHERE p.id = $1"
            " AND p.removed_at IS NOT NULL AND b.status IN ('held','requested','confirmed','invited','waitlisted','offered')",
            [kid["id"]],
        )
        assert open_rows == []


async def test_removed_kid_refused_photo_camp_booking(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    group = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"])
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    _, dave_headers = await player("Dave Kim")
    mia = await add_kid(api, dave_headers, "Mia Kim")
    removed = await api.delete(f"/v1/players/{mia['id']}", headers=keyed(dave_headers))
    assert removed.status_code == 204, removed.text[:200]
    photo = await api.put(
        f"/v1/players/{mia['id']}/photo",
        headers=dave_headers,
        json={"image": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="},
    )
    assert photo.status_code == 404, photo.text[:200]
    booked = await api.post("/v1/bookings", headers=keyed(dave_headers), json={"sessionId": row["id"], "playerIds": [mia["id"]]})
    assert booked.status_code == 404, booked.text[:200]


@pytest.mark.parametrize(
    "name",
    [
        "vamo_support",
        "VamoverseHelp",
        "myvamo",
        "admin1",
        "Support_Team",
        "staffer",
        "OfficialDana",
        "moderator9",
        "system_x",
        "deleted_0123456789ab",
        "Deleted_x",
        "help",
    ],
)
async def test_reserved_usernames_refused(api: httpx.AsyncClient, database: db.Db, name: str) -> None:
    _, dana_headers = await player("Dana Cruz")
    refused = await api.patch("/v1/me/account", headers=keyed(dana_headers), json={"username": name})
    assert refused.status_code == 422, refused.text[:200]
    assert refused.json()["error"]["details"]["reason"] == "username_reserved"


async def test_reserved_suggest_falls_back_to_player(api: httpx.AsyncClient, database: db.Db) -> None:
    _, dana_headers = await player("Dana Cruz")
    suggested = await api.post("/v1/me/username-suggestions", headers=dana_headers, json={"name": "Admin Vamo"})
    if suggested.status_code == 404:
        suggested = await api.post("/v1/me/account/username-suggestions", headers=dana_headers, json={"name": "Admin Vamo"})
    assert suggested.status_code == 200, suggested.text[:200]
    assert suggested.json()["username"].startswith("player")


async def test_same_name_same_moment_gets_different_usernames(api: httpx.AsyncClient, database: db.Db) -> None:
    tokens = [await signup(api, fresh_phone(), "Lee Park") for _ in range(2)]
    done = await asyncio.gather(
        *[
            api.post(
                "/v1/me/onboarding",
                headers=keyed(authed(token)),
                json={"displayName": "Lee Park", "adult": True, "playsTennis": True, "level": {"tier": "beginner"}},
            )
            for token in tokens
        ]
    )
    assert all(r.status_code == 200 for r in done), [r.text[:200] for r in done]
    names = [r.json()["actor"]["username"] for r in done]
    assert len(set(names)) == 2
    assert "leepark" in names


async def test_parent_without_kids_blocked_from_clients_only(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await coach("Alex Rivera")
    juniors = await world.lesson(teacher, audience="juniors", capacity=4, levelTiers=["green_ball"])
    clients_only = await world.lesson(teacher, visibility="clients", capacity=4, startTime="08:00")
    [junior_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [juniors["offering"]["id"]])
    [clients_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [clients_only["offering"]["id"]])
    sarah, sarah_headers = await player("Sarah Patel")
    ava = await add_kid(api, sarah_headers, "Ava Patel")
    made = await book(api, sarah, junior_id["id"], playerIds=[ava["id"]])
    cancelled = await api.post(f"/v1/bookings/{made['booking']['id']}/cancel", headers=keyed(sarah_headers), json={})
    assert cancelled.status_code in (200, 201), cancelled.text[:300]
    removed = await api.delete(f"/v1/players/{ava['id']}", headers=keyed(sarah_headers))
    assert removed.status_code == 204, removed.text[:200]
    refused = await api.post("/v1/bookings", headers=keyed(sarah_headers), json={"sessionId": clients_id["id"]})
    assert refused.status_code == 403, refused.text[:300]
    assert "people the coach already coaches" in refused.text


async def test_rename_updates_open_camp_signups(api: httpx.AsyncClient, database: db.Db) -> None:
    _, teacher_headers = await coach("Alex Rivera")
    event_id = await make_camp(api, teacher_headers, "Camp", "adults", 14)
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=teacher_headers)).json()
    maya, maya_headers = await player("Maya Chen")
    registered = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(maya_headers),
        json={"optionId": detail["options"][0]["id"], "playerId": maya["playerId"], "photoConsent": True, "method": "cash"},
    )
    assert registered.status_code == 201, registered.text[:300]
    renamed = await api.patch("/v1/me/account", headers=keyed(maya_headers), json={"displayName": "Maya Lin"})
    assert renamed.status_code == 200, renamed.text[:200]
    assert await db.db.query("SELECT player_name FROM event_registrations WHERE player_id = $1", [maya["playerId"]]) == [{"player_name": "Maya Lin"}]
