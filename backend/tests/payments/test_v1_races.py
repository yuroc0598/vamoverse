import asyncio

import pytest

from app.core import db
from app.core.db import tx
from app.core.errors import AppError
from app.domains.accounts.types import Actor
from app.domains.events.service import reminders as reminders_svc
from app.domains.payments.service import account as account_svc
from app.domains.payments.service import payhow as payhow_svc
from app.domains.payments.service.processor import get_processor
from tests import world


async def _camp_registration() -> tuple[Actor, Actor, str]:
    teacher = await world.coach()
    await payhow_svc.update_pay_how(teacher["providerId"], venmo_handle="alex-tennis")
    camp = await world.camp(teacher, methods=["venmo"], options=[{"label": "Whole camp", "priceCents": 5000}])
    person = await world.player()
    signed = await world.registered(person, camp)
    return teacher, person, signed["registration"]["id"]


async def test_payouts_connect_twice_makes_one_account(database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    teacher = await world.coach()
    made: list[str] = []
    proc = await get_processor()

    async def create_once(profile: dict[str, object]) -> str:
        await asyncio.sleep(0.05)
        made.append(f"acct_race_{len(made)}")
        return made[-1]

    monkeypatch.setattr(proc, "create_connected_account", create_once)
    links = await asyncio.gather(*[account_svc.start_payout_onboarding(teacher["providerId"]) for _ in range(2)])
    assert len(made) == 1
    assert links[0] == links[1]
    [row] = await db.db.query("SELECT stripe_account_id FROM providers WHERE id = $1", [teacher["providerId"]])
    assert row["stripe_account_id"] == made[0]


async def test_payhow_switches_off_together_keep_one_way(database: db.Db) -> None:
    teacher = await world.coach()
    coach_id = teacher["providerId"]
    await payhow_svc.update_pay_how(coach_id, venmo_handle="alex-tennis", zelle_contact="alex@example.com")
    await payhow_svc.update_pay_how(coach_id, takes_cash=False)
    outcomes = await asyncio.gather(
        payhow_svc.update_pay_how(coach_id, venmo_handle=None),
        payhow_svc.update_pay_how(coach_id, zelle_contact=None),
        return_exceptions=True,
    )
    won = [o for o in outcomes if not isinstance(o, Exception)]
    refused = [o for o in outcomes if isinstance(o, AppError)]
    assert len(won) == 1 and len(refused) == 1
    assert refused[0].code == "bad_request"
    methods = await payhow_svc.get_pay_how(database, coach_id)
    assert methods["venmoHandle"] is None or methods["zelleContact"] is None
    assert not (methods["venmoHandle"] is None and methods["zelleContact"] is None and methods["takesCash"] is False)


async def test_registration_remind_twice_sends_once(database: db.Db) -> None:
    teacher, person, registration_id = await _camp_registration()

    async def tap() -> dict[str, object]:
        async with tx() as t:
            return await reminders_svc.remind_registration(t, teacher["providerId"], registration_id, person["userId"])

    outcomes = await asyncio.gather(tap(), tap(), return_exceptions=True)
    won = [o for o in outcomes if not isinstance(o, Exception)]
    refused = [o for o in outcomes if isinstance(o, AppError)]
    assert len(won) == 1 and len(refused) == 1
    assert refused[0].status == 409
    [row] = await db.db.query("SELECT count(*) AS n FROM payment_reminders WHERE registration_id = $1 AND kind = 'manual'", [registration_id])
    assert row["n"] == 1
