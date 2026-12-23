import asyncio
import os

import pytest
from psycopg import AsyncConnection, AsyncRawCursor
from psycopg.rows import dict_row

from app.core import db
from app.core.db import Transaction, conninfo
from app.core.errors import AppError
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages
from app.domains.packages.service.sell import buy_package
from tests import world


async def _pack(coach: dict) -> dict:
    assert coach["providerId"] is not None
    return await packages.add_package(
        db.db, coach["providerId"], NewPackage.model_validate({"name": "Group pack", "credits": 4, "priceCents": 8000, "kinds": ["group"]})
    )


async def test_buy_after_hide_is_not_found(database: db.Db) -> None:
    coach = await world.coach()
    player = await world.player()
    pack = await _pack(coach)
    await database.query("UPDATE packages SET active = false WHERE id = $1", [pack["id"]])
    with pytest.raises(AppError) as error:
        await buy_package(db.db, player["userId"], player["displayName"], pack["id"], None, None)
    assert error.value.code == "not_found"
    assert await database.query("SELECT id FROM package_purchases WHERE package_id = $1", [pack["id"]]) == []


async def test_buy_uses_terms_changed_before_it(database: db.Db) -> None:
    coach = await world.coach()
    player = await world.player()
    pack = await _pack(coach)
    await database.query("UPDATE packages SET credits = 6, price_cents = 9500 WHERE id = $1", [pack["id"]])
    purchase = await buy_package(db.db, player["userId"], player["displayName"], pack["id"], "cash", None)
    [row] = await database.query("SELECT credits_total FROM package_purchases WHERE id = $1", [purchase["purchase"]["id"]])
    assert row["credits_total"] == 6


async def test_buy_holds_the_package_row_while_it_runs(database: db.Db) -> None:
    coach = await world.coach()
    pack = await _pack(coach)
    buyer = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), cursor_factory=AsyncRawCursor, row_factory=dict_row)
    hider = await AsyncConnection.connect(conninfo(os.environ["DATABASE_URL"]), cursor_factory=AsyncRawCursor, row_factory=dict_row)
    async with buyer, hider:
        await buyer.execute("BEGIN")
        locked = await packages.lock_package_for_sale(Transaction(buyer), pack["id"])
        assert locked is not None and locked["active"]

        async def hide() -> None:
            await hider.execute("BEGIN")
            await hider.execute("UPDATE packages SET active = false WHERE id = $1", [pack["id"]])
            await hider.execute("COMMIT")

        hide_task = asyncio.create_task(hide())
        try:
            for _ in range(300):
                await asyncio.sleep(0.1)
                waiting = await database.query("SELECT count(*) AS n FROM pg_stat_activity WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'")
                if waiting[0]["n"] > 0:
                    break
            else:
                raise AssertionError("hide UPDATE was not blocked by the buy lock")
        finally:
            await buyer.execute("COMMIT")
        await asyncio.wait_for(hide_task, 30)
        [row] = await database.query("SELECT active FROM packages WHERE id = $1", [pack["id"]])
        assert row["active"] is False
