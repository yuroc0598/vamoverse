import inspect
import os
import socket
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlsplit

import pytest

from app.check_answers import connect, nothing_stays
from app.core import db
from app.core.fixture_guard import LIVE_KEYS, self_play_violations
from scripts.seed.fixture_self import SELF_PLAY_FIXTURE_TITLE, open_for_all, seed_self_play_fixture
from scripts.seed.people import actor_by_phone
from scripts.seed.runner import seed
from scripts.seed.shared import call
from tests import world
from tests.tables import empty_tables

ALEX, SAM, MAYA = "+14155550101", "+14155550102", "+14155550103"
THIS_FIXTURE = "offering_id IN (SELECT id FROM offerings WHERE title = $1)"
NOT_WHOLE = "exists without exactly one confirmed cash self-booking"
OWN_PLAY = """SELECT b.id FROM bookings b JOIN players p ON p.id = b.player_id JOIN providers pr ON pr.id = b.provider_id
    WHERE p.user_id = $1 AND b.booked_by_user_id = $1 AND pr.user_id <> $1"""
CLASHES = """SELECT s.id FROM sessions s JOIN providers p ON p.id = s.provider_id JOIN users u ON u.id = p.user_id JOIN sessions hit ON hit.id <> s.id
    JOIN offerings o ON o.id = hit.offering_id AND o.title = $1
    WHERE s.status = 'scheduled' AND u.phone = ANY($2) AND s.starts_at < hit.ends_at AND s.ends_at > hit.starts_at"""


@pytest.fixture(autouse=True)
def allowed(monkeypatch: pytest.MonkeyPatch, _migrated: None) -> None:
    url = urlsplit(os.environ["DATABASE_URL"])
    said = {
        "VAMO_FIXTURE_OPT_IN": "self-play",
        "VAMO_FIXTURE_DISPOSABLE_DB": f"{url.hostname}:{url.port}",
        "VAMO_FIXTURE_EGRESS": "allowlisted-policy",
        "PUSH_MODE": "off",
        "LOG_SINK": "off",
    }
    for name, value in said.items():
        monkeypatch.setenv(name, value)
    for name in LIVE_KEYS:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(scope="module")
async def seeded(_migrated: None) -> None:
    await empty_tables()
    assert await seed()


@pytest.fixture
async def demo(seeded: None) -> AsyncIterator[None]:
    async with await connect() as conn, nothing_stays(conn):
        yield


async def _refuses(monkeypatch: pytest.MonkeyPatch, changed: dict[str, str | None], said: str) -> None:
    for name, value in changed.items():
        monkeypatch.delenv(name, raising=False) if value is None else monkeypatch.setenv(name, value)
    monkeypatch.setattr(db, "current", lambda: pytest.fail("it asked the database"))
    with pytest.raises(RuntimeError, match=said) as refused:
        await seed_self_play_fixture()
    assert str(refused.value).startswith("Self-play fixture refused, nothing written: ")


@pytest.mark.parametrize(
    ("changed", "said"),
    [
        ({"VAMO_FIXTURE_OPT_IN": None}, "VAMO_FIXTURE_OPT_IN=self-play is required"),
        ({"VAMO_FIXTURE_OPT_IN": "paid-lesson"}, "VAMO_FIXTURE_OPT_IN=self-play is required"),
        ({"NODE_ENV": "production"}, "NODE_ENV is production"),
        ({"NODE_ENV": None}, "NODE_ENV must be development or test"),
        ({"NODE_ENV": "staging"}, "NODE_ENV must be development or test"),
        ({"DATABASE_URL": "postgres://postgres@db.example.com:5433/postgres", "VAMO_FIXTURE_DISPOSABLE_DB": "db.example.com:5433"}, "loopback host"),
        (
            {"DATABASE_URL": "postgres://postgres@127.0.0.1.example.com:5433/postgres", "VAMO_FIXTURE_DISPOSABLE_DB": "127.0.0.1.example.com:5433"},
            "loopback host",
        ),
        (
            {"DATABASE_URL": "postgres://postgres@127.0.0.1/postgres", "VAMO_FIXTURE_DISPOSABLE_DB": "127.0.0.1:5432"},
            "loopback host with an explicit port",
        ),
        ({"DATABASE_URL": "http://127.0.0.1:5433/"}, "not a postgres URL"),
        ({"DATABASE_URL": None}, "DATABASE_URL is missing"),
        ({"VAMO_FIXTURE_DISPOSABLE_DB": "127.0.0.1:1"}, "VAMO_FIXTURE_DISPOSABLE_DB must name the same"),
        ({"VAMO_FIXTURE_DISPOSABLE_DB": None}, "VAMO_FIXTURE_DISPOSABLE_DB must name the same"),
        ({"DATABASE_URL": "postgres://postgres@127.0.0.1:1/postgres"}, "VAMO_FIXTURE_DISPOSABLE_DB must name the same"),
        ({"VAMO_FIXTURE_EGRESS": None}, "VAMO_FIXTURE_EGRESS=allowlisted-policy is required"),
        ({"VAMO_FIXTURE_EGRESS": "open"}, "VAMO_FIXTURE_EGRESS=allowlisted-policy is required"),
        ({"VAMO_FIXTURE_EGRESS": "Allowlisted-Policy"}, "VAMO_FIXTURE_EGRESS=allowlisted-policy is required"),
        ({"VAMO_FIXTURE_EGRESS": "blocked"}, "VAMO_FIXTURE_EGRESS=blocked is not a claim this fixture can make"),
        ({"PUSH_MODE": None}, "PUSH_MODE=off is required"),
        ({"PUSH_MODE": "log"}, "PUSH_MODE=off is required"),
        ({"PUSH_MODE": "apns"}, "PUSH_MODE=off is required"),
        ({"LOG_SINK": None}, "LOG_SINK=off must be supplied"),
        ({"LOG_SINK": "file"}, "LOG_SINK=off must be supplied"),
        *[({name: "x"}, f"{name} is set") for name in LIVE_KEYS],
        (
            {"VAMO_FIXTURE_OPT_IN": None, "PUSH_MODE": "log", "LOG_SINK": None, "STRIPE_SECRET_KEY": "x"},
            "OPT_IN.*STRIPE_SECRET_KEY is set.*PUSH_MODE=off.*LOG_SINK=off",
        ),
    ],
)
async def test_a_wrong_environment_is_refused_before_the_first_query(monkeypatch: pytest.MonkeyPatch, changed: dict[str, str | None], said: str) -> None:
    await _refuses(monkeypatch, changed, said)


def test_the_real_environment_decides() -> None:
    assert not inspect.signature(seed_self_play_fixture).parameters
    assert self_play_violations(os.environ) == []
    assert self_play_violations({**os.environ, "NODE_ENV": "development"}) == []
    assert self_play_violations({**os.environ, "PUSH_MODE": "log"}) == ["PUSH_MODE=off is required"]


async def test_an_empty_database_is_refused(database: db.Db) -> None:
    with pytest.raises(RuntimeError, match=r"Run the seed first\."):
        await seed_self_play_fixture()


async def _everything() -> dict[str, tuple[int, str]]:
    names = await db.db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'")
    found = {}
    for name in [row["name"] for row in names]:
        [row] = await db.db.query(f'SELECT count(*)::int AS n, md5(string_agg(t::text, chr(10) ORDER BY t::text)) AS text FROM "{name}" t')
        found[name] = (row["n"], row["text"])
    return found


def _more(before: dict[str, tuple[int, str]], after: dict[str, tuple[int, str]]) -> dict[str, int]:
    return {name: after[name][0] - before[name][0] for name in after if after[name] != before[name]}


async def _user(phone: str) -> str:
    return (await actor_by_phone(phone))["userId"]


async def _hit() -> dict[str, Any]:
    [found] = await db.db.query("SELECT s.* FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE o.title = $1", [SELF_PLAY_FIXTURE_TITLE])
    return found


async def test_the_demo_data_has_no_self_play(demo: None) -> None:
    assert await db.db.query("SELECT id FROM offerings WHERE title = $1", [SELF_PLAY_FIXTURE_TITLE]) == []
    assert await db.db.query(OWN_PLAY, [await _user(ALEX)]) == []
    assert await db.db.query("SELECT username FROM users WHERE phone = $1", [ALEX]) == [{"username": "alexrivera.tennis"}]


async def test_one_hit_and_one_booking_are_added_once(demo: None, monkeypatch: pytest.MonkeyPatch) -> None:
    before = await _everything()
    monkeypatch.setattr(socket.socket, "connect", lambda *_: pytest.fail("it called somebody"))
    assert await seed_self_play_fixture() is True
    after = await _everything()
    new = {"bookings": 1, "clients": 1, "messages": 2, "notifications": 2, "offerings": 1, "sessions": 1}
    assert _more(before, after) == new
    assert await seed_self_play_fixture() is False
    assert await _everything() == after

    [offering] = await db.db.query("SELECT kind, audience, pay_methods, price_cents, provider_id FROM offerings WHERE title = $1", [SELF_PLAY_FIXTURE_TITLE])
    sam = (await actor_by_phone(SAM))["providerId"]
    assert offering == {"kind": "hitting", "audience": "adults", "pay_methods": ["cash"], "price_cents": 6000, "provider_id": sam}
    hit = await _hit()
    assert (hit["starts_at"].astimezone(world.LA).date().isoformat(), hit["status"]) == (world.in_days(2), "scheduled")
    [booking] = await db.db.query("SELECT id, status, pay_method, booked_by_user_id FROM bookings WHERE session_id = $1", [hit["id"]])
    alex = await _user(ALEX)
    assert (booking["status"], booking["pay_method"], booking["booked_by_user_id"]) == ("confirmed", "cash", alex)
    assert await db.db.query(OWN_PLAY, [alex]) == [{"id": booking["id"]}]


async def _stops(said: str) -> None:
    before = await _everything()
    with pytest.raises(RuntimeError, match=said):
        await seed_self_play_fixture()
    assert await _everything() == before


@pytest.mark.parametrize(
    ("change", "said"),
    [
        (f"DELETE FROM bookings WHERE {THIS_FIXTURE}", NOT_WHOLE),
        (f"UPDATE bookings SET status = 'cancelled' WHERE {THIS_FIXTURE}", NOT_WHOLE),
        (f"UPDATE bookings SET booked_by_user_id = (SELECT id FROM users WHERE phone = '{MAYA}') WHERE {THIS_FIXTURE}", NOT_WHOLE),
        (
            "INSERT INTO offerings SELECT (jsonb_populate_record(o, jsonb_build_object('id', 'dup-' || o.id))).* FROM offerings o WHERE o.title = $1",
            "more than one Hit with Alex offering",
        ),
        ("UPDATE offerings SET title = 'Something else' WHERE title = $1", "already has a self-play booking that is not this fixture"),
    ],
)
async def test_a_changed_fixture_stops(demo: None, change: str, said: str) -> None:
    assert await seed_self_play_fixture()
    await db.db.query(change, [SELF_PLAY_FIXTURE_TITLE])
    await _stops(said)


def _lesson(title: str, day: str, time: str, kind: str = "hitting") -> dict[str, Any]:
    return {
        "kind": kind,
        "title": title,
        "capacity": 1,
        "priceCents": 6000,
        "methods": ["cash"],
        "audience": "adults",
        "startDate": day,
        "startTime": time,
        "durationMinutes": 60,
        "holidays": "keep",
        "allowOverlap": True,
    }


async def test_a_hit_without_its_booking_is_not_taken_for_the_fixture(demo: None) -> None:
    await call(await actor_by_phone(SAM), "createOffering", _lesson(SELF_PLAY_FIXTURE_TITLE, world.in_days(3), "15:00"))
    await _stops(NOT_WHOLE)


@pytest.mark.parametrize("level", [None, 3.5, 6.5])
async def test_a_level_outside_the_hit_stops(demo: None, level: float | None) -> None:
    await db.db.query("UPDATE players SET ntrp = $1 WHERE user_id = $2", [level, await _user(ALEX)])
    await _stops("Alex has no level that fits the hit")


@pytest.mark.parametrize(("busy", "kind"), [(SAM, "hitting"), (ALEX, "private")])
async def test_a_taken_time_moves_the_hit(demo: None, busy: str, kind: str) -> None:
    alex, sam, coach = await actor_by_phone(ALEX), await actor_by_phone(SAM), await actor_by_phone(busy)
    first = await open_for_all([alex["providerId"], sam["providerId"]], 2, "15:00", 60)
    await call(coach, "createOffering", _lesson("Blocker", first["date"], first["time"], kind))
    assert await seed_self_play_fixture()
    start = (await _hit())["starts_at"].astimezone(world.LA)
    assert (start.date().isoformat(), start.strftime("%H:%M") > first["time"]) == (first["date"], True)
    assert await db.db.query(CLASHES, [SELF_PLAY_FIXTURE_TITLE, [ALEX, SAM]]) == []
