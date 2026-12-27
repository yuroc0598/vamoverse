from __future__ import annotations

import asyncio
import base64
import io
import re
from typing import TYPE_CHECKING, Any, Literal, NoReturn
from urllib.parse import urlsplit

import zxingcpp
from PIL import Image, ImageOps

from app.core import text as textmod
from app.core.clock import business_now
from app.core.db import Db, tx
from app.core.errors import fail
from app.core.qr import can_draw_qr
from app.core.unset import UNSET, Unset
from app.domains.accounts.service.contact import normalize_phone
from app.domains.accounts.service.setup_state import maybe_close_provider_setup
from app.domains.payments.repo import payhow as repo
from app.domains.payments.repo.account import LOCK_PROVIDER_SQL
from app.domains.payments.service.pay_source import load_pay_method_source
from app.shared.fees import processing_fee_cents
from app.shared.format_groups import name_list
from app.shared.wording import ERROR_REASONS, GET_PAID_COPY, PAY_HOW_COPY, PAY_METHODS

if TYPE_CHECKING:
    from app.domains.payments.types import (
        GetPaid,
        GetPaidMethod,
        MethodCheck,
        MethodChoice,
        PayChoice,
        PayHow,
        PayMethodSource,
        PayOption,
        QrKind,
        QrUpload,
        TitlesUsing,
    )
    from app.shared.types import PayMethod

METHOD_SETUP_MESSAGES = {
    "payouts_not_connected": "Connect payouts to take cards in the app.",
    "venmo_not_set_up": "Add your Venmo username in How you get paid.",
    "zelle_not_set_up": "Add your Zelle email or phone in How you get paid.",
    "cash_off": "Turn cash on in How you get paid first.",
}

VENMO_HANDLE = re.compile(r"[A-Za-z0-9_-]{5,30}", re.ASCII)

ZELLE_EMAIL = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

CONTROL_CHARS = re.compile(r"[\x00-\x1f]")

_B64_HEAD = re.compile(r"[A-Za-z0-9+/]*={0,2}")
_B64_NOISE = re.compile(r"[^A-Za-z0-9+/=]")


def _lenient_b64(data: str) -> bytes:
    matched = _B64_HEAD.match(_B64_NOISE.sub("", data))
    head = matched.group(0) if matched else ""
    head += "=" * (-len(head) % 4)
    try:
        return base64.b64decode(head)
    except Exception:
        return b""


def _method_choices_for(r: PayMethodSource) -> list[MethodChoice]:
    blocked: dict[str, Any] = {
        "card": None if (r.get("chargesEnabled") and r.get("hasAccount")) else "payouts_not_connected",
        "venmo": None if r.get("venmoHandle") else "venmo_not_set_up",
        "zelle": None if (r.get("zelleContact") or r.get("zelleQr")) else "zelle_not_set_up",
        "cash": None if r.get("takesCash") else "cash_off",
    }
    out: list[MethodChoice] = []
    for value in PAY_METHODS:
        if value not in ("card", "venmo", "zelle", "cash"):
            continue
        reason = blocked[value]
        out.append(
            {
                "value": value,
                "allowed": reason is None,
                "reason": reason,
                "message": METHOD_SETUP_MESSAGES[reason] if reason else None,
            }
        )
    return out


async def get_pay_how(db: Db, provider_id: str) -> PayHow:
    r = await load_pay_method_source(db, provider_id)
    return {
        "venmoHandle": r["venmoHandle"],
        "venmoQr": r["venmoQr"],
        "zelleQr": r["zelleQr"],
        "zelleContact": r["zelleContact"],
        "takesCash": r["takesCash"],
        "methodChoices": _method_choices_for(r),
    }


async def get_paid(db: Db, provider_id: str) -> GetPaid:
    source = await load_pay_method_source(db, provider_id)
    choices = _method_choices_for(source)
    reasons: dict[str, Any] = {c["value"]: c["reason"] for c in choices}
    card_on = bool(source["chargesEnabled"]) and bool(source["hasAccount"])
    methods: list[GetPaidMethod] = [
        {
            "method": "venmo",
            "on": bool(source["venmoHandle"]),
            "summary": f"@{source['venmoHandle']}" if source["venmoHandle"] else GET_PAID_COPY["notSet"],
            "hasQr": bool(source["venmoQr"]),
            "reason": reasons["venmo"],
        },
        {
            "method": "zelle",
            "on": bool(source["zelleContact"] or source["zelleQr"]),
            "summary": source["zelleContact"] or (GET_PAID_COPY["qrOnly"] if source["zelleQr"] else GET_PAID_COPY["notSet"]),
            "hasQr": bool(source["zelleQr"]),
            "reason": reasons["zelle"],
        },
        {
            "method": "card",
            "on": card_on,
            "summary": GET_PAID_COPY["payoutsConnected"] if card_on else GET_PAID_COPY["payoutsNotConnected"],
            "hasQr": False,
            "reason": reasons["card"],
        },
        {
            "method": "cash",
            "on": bool(source["takesCash"]),
            "summary": GET_PAID_COPY["on"] if source["takesCash"] else GET_PAID_COPY["off"],
            "hasQr": False,
            "reason": reasons["cash"],
        },
    ]
    return {
        "venmoHandle": source["venmoHandle"],
        "venmoQr": source["venmoQr"],
        "zelleQr": source["zelleQr"],
        "zelleContact": source["zelleContact"],
        "takesCash": source["takesCash"],
        "methodChoices": choices,
        "methods": methods,
        "ready": source["paySetUp"],
    }


def _normalize_venmo_handle(raw: str) -> str:
    handle = textmod.trim(raw).removeprefix("@")
    if not VENMO_HANDLE.fullmatch(handle):
        raise fail.bad_request("Enter your Venmo username, like @alex-rivera.", {"reason": "venmo_handle_invalid"})
    return handle


def _normalize_zelle_contact(raw: str) -> str:
    value = textmod.trim(raw)
    if "@" in value:
        if not ZELLE_EMAIL.match(value) or len(value) > 254:
            raise fail.bad_request("Enter the email or mobile number your Zelle uses.", {"reason": "zelle_contact_invalid"})
        return value.lower()
    try:
        phone = normalize_phone(value)
        if phone is not None and phone.startswith("+1") and len(phone) == 12:
            return phone
    except Exception:
        pass
    raise fail.bad_request("Enter the email or mobile number your Zelle uses.", {"reason": "zelle_contact_invalid"})


async def _titles_using(db: Db, provider_id: str, method: str) -> TitlesUsing:
    rows = await db.query(repo.TITLES_USING, [provider_id, method, business_now()])
    owed_rows = await db.query(repo.OWED_COUNT, [provider_id, method])
    return {"titles": list(dict.fromkeys(r["title"] for r in rows)), "owedCount": owed_rows[0]["owed"] if owed_rows else 0}


async def check_methods(
    db: Db, provider_id: str, price_cents: int, methods: list[PayMethod], card_timing: Literal["at_booking", "after_session", "day_before"] | None = None
) -> MethodCheck:
    if price_cents <= 0:
        if methods:
            raise fail.bad_request(ERROR_REASONS["price_required"], {"reason": "price_required"})
        return {"methods": [], "cardTiming": None}
    chosen = sorted(set(methods), key=PAY_METHODS.index)
    if not chosen:
        raise fail.bad_request("Choose at least one way to pay, or make it free.", {"reason": "no_payment_method"})
    choices = _method_choices_for(await load_pay_method_source(db, provider_id))
    for m in chosen:
        found = next(c for c in choices if c["value"] == m)
        if found["reason"] is not None:
            raise fail.bad_request(METHOD_SETUP_MESSAGES[found["reason"]], {"reason": "method_not_set_up", "method": m})
    timing = (card_timing if card_timing is not None else "at_booking") if "card" in chosen else None
    return {"methods": chosen, "cardTiming": timing}


async def _refuse_if_in_use(db: Db, provider_id: str, method: str) -> None:
    used = await _titles_using(db, provider_id, method)
    titles = used["titles"]
    owed_count = used["owedCount"]
    if not titles and not owed_count:
        return
    label = "Venmo" if method == "venmo" else "Zelle" if method == "zelle" else "cash"
    shown = [*titles[:3], f"{len(titles) - 3} more"] if len(titles) > 3 else titles
    offered = f"{name_list(shown)} still take{'s' if len(titles) == 1 else ''} {label}. Change {'it' if len(titles) == 1 else 'them'} first." if titles else ""
    if owed_count:
        owed = f"{owed_count} {'player hasn’t' if owed_count == 1 else 'players haven’t'} paid you by {label} yet. Mark them paid or drop the charge first."
    else:
        owed = ""
    raise fail.conflict(" ".join(p for p in [offered, owed] if p), {"reason": "method_in_use", "method": method, "titles": titles, "owedCount": owed_count})


async def update_pay_how(
    provider_id: str, *, venmo_handle: str | Unset | None = UNSET, zelle_contact: str | Unset | None = UNSET, takes_cash: bool | None = None
) -> PayHow:
    if isinstance(venmo_handle, Unset):
        handle: str | Unset | None = UNSET
    elif venmo_handle is not None and textmod.trim(venmo_handle):
        handle = _normalize_venmo_handle(venmo_handle)
    else:
        handle = None
    if isinstance(zelle_contact, Unset):
        contact: str | Unset | None = UNSET
    elif zelle_contact is not None and textmod.trim(zelle_contact):
        contact = _normalize_zelle_contact(zelle_contact)
    else:
        contact = None
    async with tx() as t:
        await t.query(LOCK_PROVIDER_SQL, [provider_id])
        if handle is None:
            await _refuse_if_in_use(t, provider_id, "venmo")
        if takes_cash is False:
            await _refuse_if_in_use(t, provider_id, "cash")
        now = await load_pay_method_source(t, provider_id)
        if contact is None and not now["zelleQr"]:
            await _refuse_if_in_use(t, provider_id, "zelle")
        after: PayMethodSource = {
            **now,
            "venmoHandle": now["venmoHandle"] if isinstance(handle, Unset) else handle,
            "zelleContact": now["zelleContact"] if isinstance(contact, Unset) else contact,
            "takesCash": now["takesCash"] if takes_cash is None else takes_cash,
        }
        if (handle is None or contact is None or takes_cash is False) and not any(c["allowed"] for c in _method_choices_for(after)):
            raise fail.bad_request(PAY_HOW_COPY["lastMethod"], {"reason": "last_method"})
        await t.query(
            repo.UPDATE_PAYHOW,
            [
                provider_id,
                not isinstance(handle, Unset),
                None if isinstance(handle, Unset) else handle,
                not isinstance(contact, Unset),
                None if isinstance(contact, Unset) else contact,
                takes_cash,
                bool(handle) or bool(contact) or takes_cash is True,
            ],
        )
        await maybe_close_provider_setup(t, provider_id)
        return await get_pay_how(t, provider_id)


MAX_QR_BASE64 = 4_000_000

MAX_QR_TEXT = 1000


def qr_kind_of(text: str) -> QrKind | None:
    try:
        host = urlsplit(text).hostname
    except ValueError:
        return None
    if not host:
        return None
    lowered = host.lower()
    if lowered == "venmo.com" or lowered.endswith(".venmo.com"):
        return "venmo"
    if lowered == "zellepay.com" or lowered.endswith(".zellepay.com"):
        return "zelle"
    return None


def _decode_qr(image: bytes) -> str | None:
    try:
        probe = Image.open(io.BytesIO(image))
        probe.load()
    except Exception:
        raise fail.bad_request("We couldn’t read this image. Use a PNG or JPEG.", {"reason": "image_invalid"}) from None
    widest = max(probe.width or 0, probe.height or 0)
    seen: set[int] = set()
    for size in (min(widest, 1600), 1000, 600):
        if size <= 0 or size > widest or size in seen:
            continue
        seen.add(size)
        frame = ImageOps.exif_transpose(Image.open(io.BytesIO(image)))
        frame.thumbnail((size, size))
        found = zxingcpp.read_barcode(frame.convert("RGB"))
        if found is not None and found.text:
            return found.text
    return None


async def upload_qr(db: Db, provider_id: str, data: QrUpload) -> PayHow:
    if len(data["data"]) > MAX_QR_BASE64:
        raise fail.bad_request("This image is too large. Use a screenshot under 3 MB.", {"reason": "image_too_large"})
    image = _lenient_b64(data["data"])
    decoded = await asyncio.to_thread(_decode_qr, image)
    found = textmod.trim(decoded) if decoded else ""
    if not found or textmod.length(found) > MAX_QR_TEXT or CONTROL_CHARS.search(found) or not can_draw_qr(found):
        raise fail.bad_request("We couldn’t find a QR code in this image.", {"reason": "qr_not_found"})
    kind = qr_kind_of(found)
    if kind is not None and kind != data["kind"]:
        is_label, want_label = ("Venmo", "Zelle") if kind == "venmo" else ("Zelle", "Venmo")
        raise fail.bad_request(f"This is a {is_label} QR code. Upload your {want_label} QR code here.", {"reason": "qr_wrong_kind"})
    await db.query(repo.SET_VENMO_QR if data["kind"] == "venmo" else repo.SET_ZELLE_QR, [provider_id, found])
    return await get_pay_how(db, provider_id)


async def remove_qr(provider_id: str, kind: QrKind) -> PayHow:
    async with tx() as t:
        await t.query(LOCK_PROVIDER_SQL, [provider_id])
        if kind == "zelle" and not (await load_pay_method_source(t, provider_id))["zelleContact"]:
            await _refuse_if_in_use(t, provider_id, "zelle")
        await t.query(repo.CLEAR_VENMO_QR if kind == "venmo" else repo.CLEAR_ZELLE_QR, [provider_id])
        return await get_pay_how(t, provider_id)


def pay_options_for(
    *, price_cents: int, methods: list[PayMethod], card_timing: Literal["at_booking", "after_session", "day_before"] | None = None, takes_cards: bool
) -> list[PayOption]:
    if price_cents <= 0:
        return []
    options = []
    for method in PAY_METHODS:
        if method not in methods or (method == "card" and not takes_cards):
            continue
        fee = processing_fee_cents(price_cents) if method == "card" else 0
        options.append(
            {
                "method": method,
                "priceCents": price_cents,
                "processingFeeCents": fee,
                "totalCents": price_cents + fee,
                "cardTiming": (card_timing if card_timing is not None else "at_booking") if method == "card" else None,
            }
        )
    return options


def choose_pay_method(
    requested: Literal["card", "venmo", "zelle", "cash"] | None,
    credit_instead: bool = False,
    *,
    price_cents: int,
    methods: list[PayMethod],
    card_timing: Literal["at_booking", "after_session", "day_before"] | None = None,
    takes_cards: bool,
) -> PayChoice:
    options = pay_options_for(price_cents=price_cents, methods=methods, card_timing=card_timing, takes_cards=takes_cards)
    if price_cents <= 0:
        return {"payMethod": None, "cardTiming": None}

    def pick(option: PayOption) -> PayChoice:
        return {"payMethod": option["method"], "cardTiming": option["cardTiming"]}

    def card_off() -> NoReturn:
        raise fail.payment_required("This coach isn’t set up to take card payments right now.", {"reason": "coach_cannot_take_cards"})

    if requested:
        option = next((o for o in options if o["method"] == requested), None)
        if option is not None:
            return pick(option)
        if requested == "card" and "card" in methods:
            raise card_off()
        raise fail.bad_request("That way to pay isn’t offered here.", {"reason": "method_not_accepted"})
    if credit_instead:
        return {"payMethod": None, "cardTiming": None}
    if len(options) == 1:
        return pick(options[0])
    if not options:
        raise card_off()
    raise fail.bad_request("Choose how you’ll pay.", {"reason": "method_required"})
