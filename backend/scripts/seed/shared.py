from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from app.api.caller import Caller
from app.api.inside import OwnApi
from app.core import db
from app.domains.settlement.service.settlement import apply_processor_event
from app.main import app
from app.shared.time import days_from_today, zoned_to_utc

TZ = ZoneInfo("America/Los_Angeles")
DEV_PASSWORD = "vamoverse-dev"

FORGET_API_KEY = "DELETE FROM api_requests WHERE key = $1"
PAYMENT_FOR_CHECKOUT = "SELECT id, amount_cents, payer_user_id FROM payments WHERE id = $1"
PROVIDER_STRIPE_ACCOUNT = "SELECT stripe_account_id FROM providers WHERE id = $1"
FREE_SLOT = "SELECT 1 FROM sessions WHERE provider_id = $1 AND status = 'scheduled' AND starts_at < $3 AND ends_at > $2 LIMIT 1"
FIRST_COURT = "SELECT id FROM courts WHERE provider_id = $1 ORDER BY created_at LIMIT 1"
CLEAR_JUNIOR_TIER = "UPDATE players SET tier = NULL WHERE id = $1"


def checkout_id(url: str) -> str:
    return parse_qs(urlparse(url).query)["id"][0]


async def call(actor: Any, name: str, given: dict[str, Any] | None = None) -> Any:
    key = f"seed-{secrets.token_hex(8)}"
    answer = await OwnApi(app, Caller(actor=actor, ip="127.0.0.1", client="app")).run(name, given or {}, key)
    await db.db.query(FORGET_API_KEY, [key])
    return answer


async def simulate_checkout(payment_id: str) -> None:
    [payment] = await db.db.query(PAYMENT_FOR_CHECKOUT, [payment_id])
    await apply_processor_event(
        db.db,
        f"seed-checkout:{payment['id']}",
        {
            "type": "checkout.completed",
            "paymentId": payment["id"],
            "paymentIntentId": f"pi_seed_{payment['id']}" if payment["amount_cents"] > 0 else None,
            "card": {"id": f"pm_seed_{payment['payer_user_id'][-8:]}4242"},
        },
        "dev",
    )


async def simulate_connect(provider_id: str) -> None:
    [row] = await db.db.query(PROVIDER_STRIPE_ACCOUNT, [provider_id])
    assert row["stripe_account_id"], "payout account"
    await apply_processor_event(
        db.db,
        f"seed-connect:{provider_id}",
        {"type": "account.updated", "accountId": row["stripe_account_id"], "chargesEnabled": True, "payoutsEnabled": True},
        "dev",
    )


async def local_slot(provider_id: str, hours_ahead: float, minutes: int, earliest: float, latest: float) -> dict[str, str]:
    def distance(hours: float) -> tuple[float, float]:
        return (abs(hours - hours_ahead), hours)

    tries = sorted((earliest + i / 2 for i in range(int((latest - earliest) * 2) + 1)), key=distance)
    for hours in tries:
        at = datetime.now(UTC) + timedelta(hours=hours)
        rounded = at.replace(minute=30 if at.minute >= 15 and at.minute < 45 else 0, second=0, microsecond=0)
        if at.minute >= 45:
            rounded += timedelta(hours=1)
            rounded = rounded.replace(minute=0)
        local = rounded.astimezone(TZ)
        date, time = (local.date().isoformat(), local.strftime("%H:%M"))
        ends = rounded + timedelta(minutes=minutes)
        taken = await db.db.query(FREE_SLOT, [provider_id, rounded, ends])
        if not taken:
            return {"date": date, "time": time}
    raise RuntimeError(f"no free {minutes}-minute slot {earliest}-{latest} hours ahead")


async def open_at(provider_id: str, days: int, time: str, minutes: int) -> dict[str, str]:
    date = days_from_today(days)
    hour, minute = (int(v) for v in time.split(":"))
    for step in range(12):
        total = hour * 60 + minute + step * 30
        at = f"{total // 60:02d}:{total % 60:02d}"
        starts = zoned_to_utc(date, at, "America/Los_Angeles")
        taken = await db.db.query(FREE_SLOT, [provider_id, starts, starts + timedelta(minutes=minutes)])
        if not taken:
            return {"date": date, "time": at}
    raise RuntimeError(f"no free {minutes}-minute slot on day {days}")
