from dataclasses import dataclass
from typing import Any

from app.core.db import Db, maybe_one
from app.core.ids import new_id
from app.domains.packages.repo.purchase_terms import ASKED_PRICE, SOLD_DAYS, sold_name
from app.domains.packages.types import CreditTarget, Package, PackagePurchase, PendingPurchase, PurchaseDetail, RecordedPurchase

PACKAGE_COLUMNS = """k.id, k.provider_id AS "providerId", k.name, k.credits, k.price_cents AS "priceCents",
  k.valid_days AS "validDays", k.duration_minutes AS "durationMinutes", k.kinds, k.active, k.deleted_at AS "deletedAt"
"""

PURCHASE_COLS = f"""pp.id, pp.package_id AS "packageId", pp.provider_id AS "providerId", u.display_name AS "providerName",
  pp.owner_user_id AS "ownerUserId", {sold_name()} AS name, pp.kinds, pp.credits_total AS "creditsTotal", pp.credits_used AS "creditsUsed",
  pp.status, pp.duration_minutes AS "durationMinutes", pp.expires_at AS "expiresAt"
"""

PURCHASE_FROM = """FROM package_purchases pp JOIN packages k ON k.id = pp.package_id
  JOIN providers pr ON pr.id = pp.provider_id JOIN users u ON u.id = pr.user_id"""

PURCHASE_SELECT = f"SELECT {PURCHASE_COLS} {PURCHASE_FROM}"

OWNER_NAME = "SELECT display_name AS name FROM users WHERE id = $1"

USABLE_PACK_SQL = "k.active AND cardinality(k.kinds) > 0 AND (NOT (k.kinds && ARRAY['private','hitting']::text[]) OR k.duration_minutes IS NOT NULL)"

OWNED_PACKAGES_WITH_CREDIT = """SELECT DISTINCT package_id AS id FROM package_purchases
  WHERE owner_user_id = $1 AND provider_id = $2 AND status = 'active' AND credits_used < credits_total
    AND (expires_at IS NULL OR expires_at > now()) ORDER BY id"""

ELIGIBLE_CREDITS = """owner_user_id = $1 AND provider_id = $2 AND status = 'active' AND credits_used < credits_total
  AND $3::text = ANY(kinds) AND ($3 NOT IN ('private', 'hitting') OR duration_minutes = $4)
  AND (expires_at IS NULL OR expires_at > now())"""


async def list_packages(db: Db, provider_id: str, *, active_only: bool) -> list[Package]:
    usable = f" AND {USABLE_PACK_SQL}" if active_only else ""
    return await db.query(
        f"SELECT {PACKAGE_COLUMNS} FROM packages k WHERE k.provider_id = $1 AND k.deleted_at IS NULL{usable} ORDER BY k.price_cents, k.id",
        [provider_id],
    )


async def get_package(db: Db, package_id: str) -> Package | None:
    return await maybe_one(db, f"SELECT {PACKAGE_COLUMNS} FROM packages k WHERE k.id = $1", [package_id])


async def lock_package_for_sale(t: Db, package_id: str) -> Package | None:
    return await maybe_one(t, f"SELECT {PACKAGE_COLUMNS} FROM packages k WHERE k.id = $1 FOR SHARE", [package_id])


async def save_package(db: Db, provider_id: str, package_id: str | None, values: list[Any], update: bool) -> Package | None:
    if update:
        rows = await db.query(
            f"""UPDATE packages k SET name = $3, credits = $4, price_cents = $5, valid_days = $6, kinds = $7, active = $8, duration_minutes = $9
       WHERE k.id = $1 AND k.provider_id = $2 AND k.deleted_at IS NULL RETURNING {PACKAGE_COLUMNS}""",
            [package_id, provider_id, *values],
        )
    else:
        rows = await db.query(
            f"""INSERT INTO packages AS k (id, provider_id, name, credits, price_cents, valid_days, kinds, active, duration_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, credits = EXCLUDED.credits, price_cents = EXCLUDED.price_cents, valid_days = EXCLUDED.valid_days,
         kinds = EXCLUDED.kinds, active = EXCLUDED.active, duration_minutes = EXCLUDED.duration_minutes
       WHERE k.provider_id = EXCLUDED.provider_id AND k.deleted_at IS NULL RETURNING {PACKAGE_COLUMNS}""",
            [package_id if package_id is not None else new_id("pkg"), provider_id, *values],
        )
    return rows[0] if rows else None


async def delete_package(db: Db, provider_id: str, package_id: str) -> list[dict[str, Any]]:
    return await db.query("UPDATE packages k SET deleted_at = now() WHERE k.id = $1 AND k.provider_id = $2 RETURNING k.id", [package_id, provider_id])


async def lock_request(t: Db, owner_user_id: str, request_id: str) -> None:
    await t.query("SELECT pg_advisory_xact_lock(hashtext($1))", [f"pack.request:{owner_user_id}:{request_id}"])


async def find_purchase_by_request(db: Db, owner_user_id: str, request_id: str) -> RecordedPurchase | None:
    return await maybe_one(
        db,
        f"""SELECT {PURCHASE_COLS}, pp.pay_method AS "payMethod", {ASKED_PRICE} AS "priceCents", {SOLD_DAYS} AS "validDays" {PURCHASE_FROM}
     WHERE pp.owner_user_id = $1 AND pp.request_id = $2""",
        [owner_user_id, request_id],
    )


@dataclass
class NewPurchase:
    purchase_id: str
    package_id: str
    provider_id: str
    owner_user_id: str
    kinds: list[str]
    credits_total: int
    duration_minutes: int | None
    request_id: str | None
    name: str
    price_cents: int
    valid_days: int | None


async def insert_purchase(db: Db, purchase: NewPurchase) -> list[dict[str, Any]]:
    return await db.query(
        """INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, request_id,
       name, price_cents, valid_days, terms_kept)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true) ON CONFLICT (owner_user_id, request_id) WHERE request_id IS NOT NULL DO NOTHING RETURNING id""",
        [
            purchase.purchase_id,
            purchase.package_id,
            purchase.provider_id,
            purchase.owner_user_id,
            purchase.kinds,
            purchase.credits_total,
            purchase.duration_minutes,
            purchase.request_id,
            purchase.name,
            purchase.price_cents,
            purchase.valid_days,
        ],
    )


async def activate_purchase(db: Db, purchase_id: str) -> None:
    await db.query(
        f"""UPDATE package_purchases pp SET status = 'active', confirmed_at = now(),
       name = {sold_name()}, price_cents = {ASKED_PRICE}, valid_days = {SOLD_DAYS}, terms_kept = true,
       expires_at = now() + make_interval(days => {SOLD_DAYS})
     FROM packages k WHERE pp.id = $1 AND k.id = pp.package_id AND pp.status = 'pending'""",
        [purchase_id],
    )


async def cancel_purchase(db: Db, purchase_id: str) -> None:
    await db.query("UPDATE package_purchases SET status = 'canceled' WHERE id = $1 AND status = 'pending'", [purchase_id])


async def get_purchase(db: Db, purchase_id: str) -> PurchaseDetail | None:
    return await maybe_one(
        db,
        f"""SELECT {PURCHASE_COLS}, pp.pay_method AS "payMethod", {ASKED_PRICE} AS "priceCents" {PURCHASE_FROM}
     WHERE pp.id = $1""",
        [purchase_id],
    )


async def lock_usable_credit(db: Db, owner_user_id: str, provider_id: str, target: CreditTarget) -> dict[str, Any] | None:
    return await maybe_one(
        db,
        f"""SELECT id FROM package_purchases WHERE {ELIGIBLE_CREDITS}
     ORDER BY expires_at NULLS LAST, created_at, id LIMIT 1 FOR UPDATE""",
        [owner_user_id, provider_id, target["kind"], target["durationMinutes"]],
    )


async def spend_credit(db: Db, purchase_id: str) -> None:
    await db.query("UPDATE package_purchases SET credits_used = credits_used + 1 WHERE id = $1", [purchase_id])


async def return_credit(db: Db, purchase_id: str) -> None:
    await db.query("UPDATE package_purchases SET credits_used = GREATEST(0, credits_used - 1) WHERE id = $1", [purchase_id])


async def credit_balance(db: Db, owner_user_id: str, provider_id: str, target: CreditTarget) -> dict[str, Any] | None:
    return await maybe_one(
        db,
        f"SELECT COALESCE(sum(credits_total - credits_used), 0)::int AS left FROM package_purchases WHERE {ELIGIBLE_CREDITS}",
        [owner_user_id, provider_id, target["kind"], target["durationMinutes"]],
    )


async def list_purchases(db: Db, owner_user_id: str | None, provider_id: str | None) -> list[PackagePurchase]:
    return await db.query(
        f"""{PURCHASE_SELECT} WHERE pp.status IN ('active','refunded') AND ($1::text IS NULL OR pp.owner_user_id = $1) AND ($2::text IS NULL OR pp.provider_id = $2)
     ORDER BY pp.created_at DESC, pp.id DESC LIMIT 200""",
        [owner_user_id, provider_id],
    )


async def pending_purchases(db: Db, owner_user_id: str) -> list[PendingPurchase]:
    return await db.query(
        f"""SELECT {PURCHASE_COLS}, {ASKED_PRICE} AS "priceCents", pp.pay_method AS "payMethod" {PURCHASE_FROM}
     WHERE pp.status = 'pending' AND pp.owner_user_id = $1
     ORDER BY pp.created_at DESC, pp.id DESC LIMIT 50""",
        [owner_user_id],
    )


async def set_pay_method(t: Db, purchase_id: str, pay_method: str) -> None:
    await t.query("UPDATE package_purchases SET pay_method = $2 WHERE id = $1", [purchase_id, pay_method])


async def pending_checkout_payment(t: Db, purchase_id: str) -> dict[str, Any] | None:
    return await maybe_one(
        t, "SELECT id, amount_cents AS \"amountCents\" FROM payments WHERE package_purchase_id = $1 AND status = 'pending' AND mode = 'checkout'", [purchase_id]
    )


async def older_open_card_purchases(t: Db, owner_user_id: str, package_id: str, purchase_id: str) -> list[dict[str, Any]]:
    return await t.query(
        "SELECT pp.id, p.checkout_session_id AS session FROM package_purchases pp JOIN payments p ON p.package_purchase_id = pp.id"
        " WHERE pp.owner_user_id = $1 AND pp.package_id = $2 AND pp.status = 'pending' AND pp.id <> $3 AND p.status = 'pending' AND p.mode = 'checkout'",
        [owner_user_id, package_id, purchase_id],
    )


async def cancel_purchase_payments(t: Db, purchase_id: str) -> None:
    await t.query("UPDATE payments SET status = 'canceled' WHERE package_purchase_id = $1 AND status = 'pending'", [purchase_id])


async def coach_name(db: Db, provider_id: str) -> str | None:
    row = await maybe_one(db, "SELECT u.display_name AS name FROM users u JOIN providers p ON p.user_id = u.id WHERE p.id = $1", [provider_id])
    return row["name"] if row is not None else None


async def provider_slug(db: Db, provider_id: str) -> str | None:
    row = await maybe_one(db, "SELECT slug FROM providers WHERE id = $1", [provider_id])
    return row["slug"] if row is not None else None
