from __future__ import annotations

import hmac
import json
from base64 import urlsafe_b64decode, urlsafe_b64encode
from hashlib import sha256
from typing import TYPE_CHECKING, Any

from app.core import clock, settings
from app.domains.bookings.service.records import as_dt

if TYPE_CHECKING:
    from datetime import datetime

    from app.domains.bookings.types import RequestExtra
    from app.domains.schedule.types import SessionView


def mint(payload: dict[str, Any]) -> str:
    raw = urlsafe_b64encode(json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode()).decode().rstrip("=")
    sig = hmac.new(settings.secret("LINK_SECRET").encode(), f"w1v1:{raw}".encode(), sha256).digest()
    return f"v1.{raw}.{urlsafe_b64encode(sig).decode().rstrip('=')[:32]}"


def parse(version: str | None) -> dict[str, Any] | None:
    if not version or not version.startswith("v1."):
        return None
    try:
        _, raw, sig = version.split(".", 2)
    except ValueError:
        return None
    expected = hmac.new(settings.secret("LINK_SECRET").encode(), f"w1v1:{raw}".encode(), sha256).digest()
    want = urlsafe_b64encode(expected).decode().rstrip("=")[:32]
    if not hmac.compare_digest(sig.encode(), want.encode()):
        return None
    try:
        padded = raw + "=" * (-len(raw) % 4)
        data = json.loads(urlsafe_b64decode(padded.encode()).decode())
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def iso(at: datetime | str | None) -> str | None:
    if at is None:
        return None
    return clock.iso(as_dt(at))


def klass_vec(session: SessionView) -> list[Any]:
    return [iso(session["startsAt"]), session["locationName"], session["priceCents"], session["cancelWindowHours"]]


def seen_vec(extra: RequestExtra) -> list[Any]:
    return [iso(extra["seenStartsAt"]), extra["seenPlace"], extra["seenPriceCents"], extra["seenCancelWindowHours"]]


def mint_join_version(booking_id: str, status: str, extra: RequestExtra, session: SessionView, booked: int, offered_held: int) -> str:
    return mint(
        {
            "rid": booking_id,
            "status": status,
            "seen": seen_vec(extra),
            "klass": klass_vec(session),
            "booked": booked,
            "capacity": session["capacity"],
            "held": offered_held,
        }
    )


def mint_place_version(booking_id: str, status: str, position: int | None, offer_expires: datetime | str | None, price_cents: int) -> str:
    return mint({"rid": booking_id, "status": status, "pos": position, "exp": iso(offer_expires), "price": price_cents})


def mint_quote_version(session_id: str, session: SessionView) -> str:
    return mint({"sid": session_id, "klass": klass_vec(session)})


def mint_roster_version(session_id: str, seats: int, capacity: int) -> str:
    return mint({"sid": session_id, "seats": seats, "capacity": capacity})
