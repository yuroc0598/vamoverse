from __future__ import annotations

import argparse
import asyncio
from typing import Any

from app.core import db, settings
from app.migrate import MIGRATIONS, migrate, read_files
from scripts.seed.camps import seed_camps, seed_summer_camp, seed_winter_camp
from scripts.seed.chats import seed_chats
from scripts.seed.fixture_chat import seed_chat_requests_fixture
from scripts.seed.fixture_paid import seed_paid_lesson_fixture
from scripts.seed.fixture_self import seed_self_play_fixture
from scripts.seed.lessons import seed_lessons, seed_private_lessons
from scripts.seed.lessons_extra import seed_history, seed_hitting_pack, seed_junior_lesson, seed_outside_lesson
from scripts.seed.people import seed_juniors, seed_people
from scripts.seed.shared import DEV_PASSWORD

PROVIDERS_EXIST = "SELECT 1 FROM providers LIMIT 1"


SEEDED = (
    f"Seeded. Sign in at /login with the number and the password {DEV_PASSWORD} (or the code 000000):"
    "\n  (415) 555-0101  Alex Rivera  coach (payouts connected, safety verified)"
    "\n  (415) 555-0102  Sam Okafor   paid hitting partner"
    "\n  (415) 555-0103  Maya Chen    player, booked into the clinic, messaging Alex"
    "\n  (415) 555-0104  Sarah Patel  player, parent of Ava and Ravi"
    "\n  (415) 555-0105  Dave Kim     parent of Mia, Noah and Leo"
    "\n  (415) 555-0106  Lee Park     plays but hasn't added a rating or level yet (the level step)"
    "\n  (415) 555-0107  Ken Ito      parent of Kai and Ren"
    "\n  (415) 555-0108  Nico Newbie  signed up but hasn't finished setup (the setup page)"
    "\n  (415) 555-0109  Olivia Martinez  Alex's past student (one lesson 12 days ago)"
)


async def seed() -> bool:
    if settings.payments_mode() != "dev":
        raise RuntimeError("seed data is for local development only")
    if await db.db.query(PROVIDERS_EXIST):
        return False
    state: dict[str, Any] = {}
    await seed_people(state)
    await seed_lessons(state)
    await seed_juniors(state)
    await seed_private_lessons(state)
    await seed_camps(state)
    await seed_history(state)
    await seed_summer_camp(state)
    await seed_hitting_pack(state)
    await seed_junior_lesson(state)
    await seed_winter_camp(state)
    await seed_outside_lesson(state)
    await seed_chats(state)
    return True


async def _run() -> None:
    async with db.opened(10):
        await migrate(read_files(MIGRATIONS))
        parser = argparse.ArgumentParser(prog="backend/run.sh seed")
        parser.add_argument("fixture", nargs="?", default="seed", choices=["seed", "paid-lesson", "self-play", "chat-requests"])
        asked = parser.parse_args()
        if asked.fixture == "seed":
            print(SEEDED if await seed() else "Database already has data; skipping seed.")
        elif asked.fixture == "paid-lesson":
            print("Fixture ready." if await seed_paid_lesson_fixture() else "Fixture already exists; skipping.")
        elif asked.fixture == "self-play":
            print("Fixture ready." if await seed_self_play_fixture() else "Fixture already exists; skipping.")
        else:
            print("Fixture ready." if await seed_chat_requests_fixture() else "Fixture already complete; skipping.")


def main() -> None:
    asyncio.run(_run())
