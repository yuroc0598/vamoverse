import asyncio
import re

import httpx
import pytest
import pytest_asyncio

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.core.ratelimit import consume
from app.domains.accounts.service.accounts import ensure_actor, find_user_id_by_contact
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.sessions import create_session as open_session
from app.main import app
from app.shared.time import add_days, format_session_range, weekday_of, zoned_to_utc
from app.shared.time_base import zoned_parts
from tests import world
from tests.coverage import recorded
from tests.stories.conftest import Client as KeyedClient


@pytest_asyncio.fixture
async def api(database: db.Db):
    transport = recorded(httpx.ASGITransport(app=app, raise_app_exceptions=False))
    async with KeyedClient(transport=transport, base_url="http://test") as client:
        yield client


async def test_creates_the_user_and_their_own_player_profile_on_first_sight_once(database: db.Db) -> None:
    first = await ensure_actor(db.db, {"id": "usr_a", "email": "Maya@Example.com", "name": "Maya"})
    again = await ensure_actor(db.db, {"id": "usr_a", "email": "maya@example.com"})
    assert first["userId"] == "usr_a"
    assert first["email"] == "maya@example.com"
    assert first["displayName"] == "Maya"
    assert first["providerId"] is None
    assert first["onboarded"] is False
    assert again["playerId"] == first["playerId"]
    assert len(await db.db.query("SELECT 1 FROM players")) == 1


async def test_concurrent_first_sign_ins_and_a_half_created_account(database: db.Db) -> None:

    for number in range(20):
        same = {"id": f"usr_same{number}", "email": f"same{number}@example.com", "name": "Racer"}
        assert len({one["playerId"] for one in await asyncio.gather(*(ensure_actor(db.db, dict(same)) for _ in range(3)))}) == 1
    identity: dict = {"id": "usr_race", "email": "race@example.com", "name": "Racer"}
    made = [await ensure_actor(db.db, dict(identity))]
    assert len({m["playerId"] for m in made}) == 1
    await db.db.query("DELETE FROM players WHERE user_id = 'usr_race'")
    assert (await ensure_actor(db.db, dict(identity)))["userId"] == "usr_race"
    with pytest.raises(AppError) as caught:
        await ensure_actor(db.db, {"id": "usr_other", "email": "race@example.com"})
    assert caught.value.code == "conflict"


async def test_matches_phones_in_any_format(database: db.Db) -> None:
    created = await ensure_actor(db.db, {"id": "usr_sam", "phone": "(415) 555-0100", "name": "Sam"})
    assert created["phone"] == "+14155550100"
    assert await find_user_id_by_contact(db.db, {"phone": "+1 415 555 0100"}) == created["userId"]


def test_rejects_malformed_phone_numbers() -> None:
    with pytest.raises(AppError):
        normalize_phone("12345")


async def test_unknown_commands_and_unauthenticated_access(api: httpx.AsyncClient, database: db.Db) -> None:
    unknown = await api.get("/v1/no-such-route")
    assert unknown.status_code == 404, unknown.text[:200]
    assert unknown.json()["error"]["code"] == "not_found"
    me = await api.get("/v1/me")
    assert me.status_code == 401, me.text[:200]
    assert me.json()["error"]["code"] == "unauthorized"


async def test_statements_roll_back_when_the_callback_throws(database: db.Db) -> None:
    async def boom(t: db.Db) -> None:
        await t.query("INSERT INTO users (id, email, display_name) VALUES ('usr_x', 'x@example.com', 'X')")
        raise RuntimeError("boom")

    with pytest.raises(RuntimeError, match="boom"):
        async with tx() as t:
            await boom(t)
    assert await db.db.query("SELECT 1 FROM users WHERE id = 'usr_x'") == []


async def test_allows_up_to_the_limit_within_a_window(database: db.Db) -> None:
    assert [await consume(db.db, "k", 3, 60) for _ in range(4)] == [True, True, True, False]


def test_converts_wall_time_across_daylight_saving_changes() -> None:
    assert zoned_to_utc("2026-12-01", "18:00", "America/Los_Angeles").isoformat() == "2026-12-02T02:00:00+00:00"
    assert zoned_to_utc("2026-07-01", "18:00", "America/Los_Angeles").isoformat() == "2026-07-02T01:00:00+00:00"
    parts = zoned_parts("2026-07-02T01:00:00Z", "America/Los_Angeles")
    assert (parts["date"], parts["time"], parts["weekday"]) == ("2026-07-01", "18:00", 3)


def test_does_calendar_math_on_date_strings() -> None:
    assert add_days("2026-12-30", 3) == "2027-01-02"
    assert weekday_of("2026-11-23") == 1
    assert format_session_range("2026-12-02T02:00:00Z", "2026-12-02T03:30:00Z", "America/Los_Angeles") == "Tue, Dec 1 · 6:00 PM – 7:30 PM"


async def test_ratings_typed_into_forms_parse_clear_and_explain(api: httpx.AsyncClient, database: db.Db) -> None:
    maya = await world.player("Maya Chen")
    session = await open_session(db.db, maya["userId"], "app")
    headers = {"authorization": f"Bearer {session['token']}"}

    async def update(fields: dict) -> httpx.Response:
        return await api.patch(f"/v1/players/{maya['playerId']}", headers=headers, json=fields)

    done = await update({"ntrp": "3.5", "utrSingles": " 7,25 ", "utrDoubles": 6})
    assert done.status_code == 200, done.text[:200]
    assert (done.json()["ntrp"], done.json()["utrSingles"], done.json()["utrDoubles"]) == (3.5, 7.25, 6)
    cleared = await update({"ntrp": "", "utrSingles": None})
    assert cleared.status_code == 200, cleared.text[:200]
    assert (cleared.json()["ntrp"], cleared.json()["utrSingles"], cleared.json()["utrDoubles"]) == (None, None, 6)
    bad_ntrp = await update({"ntrp": "abc"})
    assert bad_ntrp.status_code == 422, bad_ntrp.text[:200]
    assert bad_ntrp.json()["error"]["details"]["field"] == "ntrp"
    bad_utr = await update({"utrSingles": "20"})
    assert "between 1 and 16.5" in bad_utr.json()["error"]["message"]
    assert bad_utr.json()["error"]["details"]["field"] == "utrSingles"
    bad_step = await update({"ntrp": "3.7"})
    assert "steps of 0.5" in bad_step.json()["error"]["message"]


@pytest.mark.parametrize(
    "method,path,body",
    [
        ("PATCH", "player", {"ntrp": "abc"}),
        ("POST", "/v1/bookings", {"sessionId": []}),
        ("POST", "/v1/bookings", {"sessionId": 42}),
        ("POST", "/v1/support/messages", {"message": 42}),
        ("POST", "/v1/bookings", {}),
    ],
)
async def test_validation_messages_never_show_a_field_path_or_the_schemas_own_text(
    api: httpx.AsyncClient, database: db.Db, method: str, path: str, body: dict
) -> None:
    maya = await world.player("Maya Chen")
    session = await open_session(db.db, maya["userId"], "app")
    headers = {"authorization": f"Bearer {session['token']}"}
    target = f"/v1/players/{maya['playerId']}" if path == "player" else path
    denied = await api.request(method, target, headers=headers, json=body)
    assert denied.status_code == 422, denied.text[:200]
    message = denied.json()["error"]["message"]
    assert not re.match(r"^[\w.]+: ", message or "")
    assert not re.search(r"expected .* received|Invalid input", message or "", re.IGNORECASE)
