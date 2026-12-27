from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from app.core import db
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages
from app.domains.packages.service.sell import buy_package, confirm_purchase_paid
from app.migrate import MIGRATIONS
from tests import world

BOUGHT = datetime.now(UTC).replace(hour=12, minute=0, second=0, microsecond=0) - timedelta(minutes=5)


class Old:
    def __init__(self, teacher: dict, family: dict) -> None:
        self.teacher, self.family = teacher, family

    async def pack(self, name: str = "Eight privates", cents: int = 60000, days: int | None = 7) -> str:
        wish = {"name": name, "credits": 8, "priceCents": cents, "validDays": days, "durationMinutes": 60, "kinds": ["private"]}
        return (await packages.add_package(db.db, self.teacher["providerId"], NewPackage.model_validate(wish)))["id"]

    async def purchase(self, pack_id: str, status: str = "active", method: str | None = "venmo", ends: datetime | None = None) -> str:
        purchase_id = f"pkp_{uuid4().hex[:16]}"
        await db.db.query(
            "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes,"
            " pay_method, status, expires_at, created_at)"
            " VALUES ($1, $2, $3, $4, '{private}', 8, 60, $5, $6, $7, $8)",
            [purchase_id, pack_id, self.teacher["providerId"], self.family["userId"], method, status, ends, BOUGHT],
        )
        return purchase_id

    async def sold(self, purchase_id: str, title: str, body: str, *, to: str | None = None, kind: str = "package.sold") -> None:
        await self._notice(to or self.teacher["userId"], kind, title, body, f"pack.sold:{purchase_id}")

    async def got(self, purchase_id: str, at: datetime, *, to: str | None = None) -> None:
        await self._notice(
            to or self.family["userId"], "payment.received", "Pack confirmed: Eight privates", "Alex confirmed it.", f"pack.got:{purchase_id}", at
        )

    async def _notice(self, user_id: str, kind: str, title: str, body: str, key: str, at: datetime = BOUGHT) -> None:
        await db.db.query(
            "INSERT INTO notifications (id, user_id, kind, title, body, dedupe_key, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            [f"ntf_{uuid4().hex[:16]}", user_id, kind, title, body, key, at],
        )


async def _old() -> Old:
    return Old(await world.coach("Alex Rivera"), await world.player("Maya Chen"))


async def _upgrade() -> None:
    sql = (MIGRATIONS / "0266_pack_purchase_terms.sql").read_text()
    await db.db.query(sql)
    await db.db.query(sql)


async def _terms(purchase_id: str) -> tuple:
    [row] = await db.db.query("SELECT name, price_cents, valid_days, terms_kept FROM package_purchases WHERE id = $1", [purchase_id])
    return tuple(row.values())


@pytest.mark.parametrize(
    "name,price,method,cents",
    [
        ("Eight privates", "$500", "venmo", 50000),
        ("Eight privates", "$62.50", "zelle", 6250),
        ("Eight privates", "$1,250", "cash", 125000),
        ("Eight privates", "$10,000", "cash", 1000000),
        ("Kid's 100% (a_b) \\d+", "$45", "venmo", 4500),
        ("X chose Y ($9 by venmo). Confirm it in Money.", "$80", "venmo", 8000),
    ],
)
async def test_the_sold_notice_proves_name_and_price(database: db.Db, name: str, price: str, method: str, cents: int) -> None:
    old = await _old()
    ends = BOUGHT + timedelta(days=90)
    purchase_id = await old.purchase(await old.pack("Renamed"), method=method, ends=ends)
    await old.sold(purchase_id, f"Pack sold: {name}", f"Maya Chen chose {name} ({price} by {method}). Confirm it in Money.")
    await old.got(purchase_id, BOUGHT + timedelta(minutes=2))
    await _upgrade()
    assert await _terms(purchase_id) == (name, cents, None, False)
    [row] = await database.query("SELECT expires_at, confirmed_at, status FROM package_purchases WHERE id = $1", [purchase_id])
    assert tuple(row.values()) == (ends, BOUGHT + timedelta(minutes=2), "active")


@pytest.mark.parametrize(
    "case",
    [
        "no notice",
        "another coach",
        "another kind",
        "another name",
        "another method",
        "changed end",
        "no price",
        "zero",
    ],
)
async def test_an_unsure_notice_proves_nothing(database: db.Db, case: str) -> None:
    old = await _old()
    purchase_id = await old.purchase(await old.pack())
    title, body = "Pack sold: Eight privates", "Maya Chen chose Eight privates ($500 by venmo). Confirm it in Money."
    if case == "another coach":
        await old.sold(purchase_id, title, body, to=(await world.coach("Kim Lee"))["userId"])
    elif case == "another kind":
        await old.sold(purchase_id, title, body, kind="package.offered")
    elif case == "another name":
        await old.sold(purchase_id, "Pack sold: Ten privates", body)
    elif case == "another method":
        await old.sold(purchase_id, title, body.replace("by venmo", "by zelle"))
    elif case == "changed end":
        await old.sold(purchase_id, title, body.replace("Confirm it in Money.", "Confirm it in Money soon."))
    elif case == "no price":
        await old.sold(purchase_id, title, body.replace("$500", "$"))
    elif case == "zero":
        await old.sold(purchase_id, title, body.replace("$500", "$0"))
    await _upgrade()
    assert await _terms(purchase_id) == (None, None, None, False)


async def test_a_card_payment_proves_its_sum(database: db.Db) -> None:
    old = await _old()
    pack_id = await old.pack()
    paid, waiting, stopped = (
        await old.purchase(pack_id, method="card"),
        await old.purchase(pack_id, "pending", "card"),
        await old.purchase(pack_id, method=None),
    )

    async def payment(purchase_id: str, cents: int, status: str) -> None:
        await database.query(
            "INSERT INTO payments (id, provider_id, payer_user_id, purpose, package_purchase_id, amount_cents, mode, status, processor, idempotency_key)"
            " VALUES ($1, $2, $3, 'package', $4, $5, 'checkout', $6, 'dev', $1)",
            [f"pay_{uuid4().hex[:16]}", old.teacher["providerId"], old.family["userId"], purchase_id, cents, status],
        )

    await payment(paid, 50000, "succeeded")
    await payment(paid, 55000, "pending")
    await payment(waiting, 45000, "pending")
    await payment(waiting, 47000, "canceled")
    await payment(stopped, 47000, "failed")
    await _upgrade()
    assert await _terms(paid) == (None, 50000, None, False)
    assert await _terms(waiting) == ("Eight privates", 45000, 7, True)
    assert await _terms(stopped) == (None, None, None, False)


@pytest.mark.parametrize("days", [90, None])
async def test_a_purchase_still_open_keeps_what_it_showed(database: db.Db, days: int | None) -> None:
    old = await _old()
    pack_id = await old.pack(days=days)
    known, unknown = await old.purchase(pack_id, "pending"), await old.purchase(pack_id, "pending")
    await old.sold(known, "Pack sold: Six privates", "Maya Chen chose Six privates ($500 by venmo). Confirm it in Money.")
    await _upgrade()
    await database.query("UPDATE packages SET name = 'Ten privates', price_cents = 90000, valid_days = 30 WHERE id = $1", [pack_id])
    await _upgrade()
    assert await _terms(known) == ("Six privates", 50000, days, True)
    assert await _terms(unknown) == ("Eight privates", 60000, days, True)
    for purchase_id, cents in ((known, 50000), (unknown, 60000)):
        assert (await confirm_purchase_paid(old.teacher["providerId"], purchase_id))["priceCents"] == cents
    rows = await database.query("SELECT round(extract(epoch FROM expires_at - now()) / 86400)::int AS days FROM package_purchases")
    assert [r["days"] for r in rows] == [days, days]


async def test_a_new_purchase_is_left_alone(database: db.Db) -> None:
    old = await _old()
    pack_id = await old.pack(cents=50000, days=None)
    bought = (await buy_package(db.db, old.family["userId"], "Maya Chen", pack_id, "cash", None))["purchase"]["id"]
    await database.query("UPDATE packages SET name = 'Ten privates', price_cents = 60000, valid_days = 7 WHERE id = $1", [pack_id])
    await _upgrade()
    assert await _terms(bought) == ("Eight privates", 50000, None, True)
    await confirm_purchase_paid(old.teacher["providerId"], bought)
    await _upgrade()
    [row] = await database.query("SELECT price_cents, expires_at, valid_days, terms_kept FROM package_purchases WHERE id = $1", [bought])
    assert tuple(row.values()) == (50000, None, None, True)
