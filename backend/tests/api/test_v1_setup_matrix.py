import itertools
from typing import Any

import httpx

from app.core import db
from app.domains.accounts.family_schemas import Level, OnboardingKid, SetupLater
from app.domains.accounts.service.accounts import ensure_actor, load_actor
from app.domains.accounts.service.onboarding import setup_later
from tests.api.people import on_the_phone

ROLES_CASES: list[list[str] | None] = [["player"], ["parent"], ["coach"], ["hitter"], ["player", "parent", "coach", "hitter"], None]


def expected_step(roles: list[str] | None, child: bool, level: bool, prices: bool, hours: bool, pay: bool) -> str | None:
    picked = roles or []
    if not picked and not child:
        return "roles"
    if "player" in picked and not level:
        return "about"
    if "parent" in picked and not child:
        return "kids"
    if ("coach" in picked or "hitter" in picked) and not (prices and hours and pay):
        return "offerings"
    return None


async def test_setup_matrix_covers_every_combination(api: httpx.AsyncClient) -> None:
    n = 0
    for roles in ROLES_CASES:
        for child, level, prices, hours, pay in itertools.product([False, True], repeat=5):
            n += 1
            picked = roles or []
            plays = "player" in picked
            made = await ensure_actor(db.db, {"id": f"usr_mx{n}", "email": f"mx{n}@example.com", "name": f"Case {n}"})
            await db.db.query(
                "UPDATE users SET phone = $2, phone_verified_at = now(), password_set_at = now() WHERE id = $1", [made["userId"], f"+1415222{n:04}"]
            )
            actor = await load_actor(db.db, made["userId"])
            assert actor is not None
            kwargs: dict[str, Any] = {"adult": True, "display_name": f"Case {n}"}
            if roles is not None:
                kwargs["roles"] = roles
            if level:
                kwargs["level"] = Level(ntrp=3.0)
            if plays:
                kwargs["goals"] = ["Get fit"]
            if child:
                kwargs["kids"] = [OnboardingKid(display_name="Kid Case", birth_year=2016, guardian_consent=True)]
            await setup_later(db.db, actor, SetupLater(**kwargs), None)
            if "coach" in picked or "hitter" in picked:
                [prow] = await db.db.query("SELECT id FROM providers WHERE user_id = $1", [made["userId"]])
                if prices:
                    await db.db.query(
                        "UPDATE providers SET rate_private_cents = 6000, private_minutes = 60, rate_hitting_cents = 4000, hitting_minutes = 60 WHERE id = $1",
                        [prow["id"]],
                    )
                if hours:
                    await db.db.query(
                        "INSERT INTO provider_hours (provider_id, weekday, start_time, end_time) VALUES ($1, 1, '09:00', '17:00')",
                        [prow["id"]],
                    )
                if pay:
                    await db.db.query("UPDATE providers SET pay_setup_at = now(), takes_cash = true WHERE id = $1", [prow["id"]])
            me = await api.get("/v1/me", headers=await on_the_phone(actor))
            case = (roles, child, level, prices, hours, pay)
            assert me.status_code == 200, case
            want = expected_step(roles, child, level, prices, hours, pay)
            assert me.json()["setup"] == (None if want is None else {"step": want}), case
