from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock, settings
from app.core.db import Db, maybe_one
from app.core.text import fill, split_words
from app.domains.accounts.repo import me as repo
from app.domains.accounts.service.tabs import app_layout
from app.domains.accounts.types import SessionAccount
from app.domains.payments.service.account import money_summary
from app.domains.payments.service.payhow import get_pay_how
from app.domains.payments.service.to_pay import family_to_pay
from app.shared.format import format_money, rating_value_text
from app.shared.phone import format_phone
from app.shared.wording import ME_COPY, TIER_LABELS

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor, CourtNameRow, KidRow, LevelText, MeGroup, MePage, MeRow, OwnLevel, ProviderRow
    from app.domains.payments.types import MoneySummary, ToPay


def _level_text(p: LevelText | None) -> str | None:
    if p is None:
        return None
    utr = p.get("utrSingles")
    ntrp = p.get("ntrp")
    wtn = p.get("wtn")
    tier = p.get("tier")
    parts = [
        f"UTR {utr}" if utr is not None else None,
        f"NTRP {rating_value_text('ntrp', ntrp)}" if ntrp is not None else None,
        f"WTN {wtn}" if wtn is not None else None,
    ]
    joined = " · ".join(part for part in parts if part)
    return joined or (TIER_LABELS[tier] if tier else None)


def _fee_label(pct: float | None) -> str | None:
    if pct is None:
        return None
    if pct == 100:
        return "Full"
    if pct == 50:
        return "Half"
    if pct == 0:
        return "Nothing"
    return f"{pct}%"


def _cancel_detail(window_hours: float | None, fee_pct: float | None) -> str | None:
    if window_hours is None:
        return None
    fee = _fee_label(fee_pct)
    return f"Free up to {window_hours} hours before" if fee is None else f"Free up to {window_hours} hours before · {fee} late fee"


def _row(key: str, title: str, path: str | None, detail: str | None = None, action: str | None = None) -> MeRow:
    return {"key": key, "title": title, "detail": detail, "path": path, "action": action}


def _you_rows(actor: Actor, me: OwnLevel | None, provider: ProviderRow | None) -> list[MeRow]:
    rows = [_row("profile", actor["displayName"] or (me["name"] if me else ""), "/settings/account#profile", _level_text(me) or ME_COPY["addRating"])]
    if provider:
        url = f"{settings.app_url()}/p/{provider['slug']}"
        rows.append(_row("publicPage", ME_COPY["publicPage"], "/me/public"))
        rows.append(
            {
                "key": "share",
                "title": ME_COPY["share"],
                "path": None,
                "detail": None,
                "action": "share",
                "share": {"url": url, "text": fill(ME_COPY["shareText"], url=url)},
            }
        )
    return rows


def _family_rows(kids: list[KidRow]) -> list[MeRow]:
    rows: list[MeRow] = [
        {
            "key": f"kid:{k['id']}",
            "title": k["name"],
            "path": f"/settings/family#{k['id']}",
            "detail": _level_text(k) or fill(ME_COPY["addKidRating"], name=(split_words(k["name"]) or [""])[0]),
            "action": None,
            "photoUrl": k["photoUrl"],
        }
        for k in kids
    ]
    rows.append(_row("addChild", ME_COPY["addChild"], "/settings/family#add"))
    return rows


async def _money_rows(db: Db, actor: Actor, to_pay: ToPay | None, earned: MoneySummary | None) -> list[MeRow]:
    can_get_paid = (
        any(m["allowed"] and m["value"] != "cash" for m in (await get_pay_how(db, actor["providerId"]))["methodChoices"]) if actor["providerId"] else True
    )
    earned_line = (fill(ME_COPY["earned"], amount=format_money(earned["collectedCents"])) if can_get_paid else ME_COPY["setUpPay"]) if earned else None
    line = " · ".join(
        part
        for part in [fill(ME_COPY["toPay"], amount=format_money(to_pay["totalCents"])) if to_pay and to_pay["totalCents"] > 0 else None, earned_line]
        if part
    )
    return [_row("money", ME_COPY["money"], "/money", line or ME_COPY["nothingToPay"])]


def _coaching_rows(actor: Actor, provider: ProviderRow | None) -> list[MeRow]:
    rows = [*([_row("sessions", ME_COPY["sessions"], "/sessions")] if actor["adultConfirmed"] or bool(provider) else [])]
    if provider:
        rows.append(_row("students", fill(ME_COPY["students"] if provider["coaching"] else ME_COPY["players"], n=provider["students"]), "/students"))
        rows.extend(
            [
                _row("packages", ME_COPY["packages"], "/settings/payouts"),
                _row("prices", ME_COPY["prices"], "/me/prices"),
                _row("cancelRules", ME_COPY["cancelRules"], "/me/cancel-rules"),
            ]
        )
    else:
        rows.append(_row("start", ME_COPY["startCoaching"], "/settings/business?welcome=1"))
    return rows


def _settings_rows(kids: list[KidRow], provider: ProviderRow | None, court_names: list[CourtNameRow]) -> list[MeRow]:
    rows = ([_row("addChild", ME_COPY["addChild"], "/settings/family#add")] if not kids else []) + [
        _row("notifications", ME_COPY["notifications"], "/settings/account#notifications"),
        _row("calendarSync", ME_COPY["calendarSync"], "/settings/calendar"),
        _row("account", ME_COPY["account"], "/settings/account#account"),
    ]
    if provider:
        courts_detail = ", ".join(c["name"] for c in court_names) or None
        rows.extend(
            [
                _row("homeCourts", ME_COPY["homeCourts"], "/settings/coaching/courts", courts_detail),
                _row("coachGap", ME_COPY["coachGap"], "/settings/coaching/gap", None if provider["gapMinutes"] is None else f"{provider['gapMinutes']} min"),
                _row("cancelRules", ME_COPY["cancelRules"], "/me/cancel-rules", _cancel_detail(provider["cancelWindowHours"], provider["lateCancelFeePct"])),
            ]
        )
    rows.extend([_row("signOut", ME_COPY["signOut"], None, None, "signOut"), _row("delete", ME_COPY["deleteAccount"], "/settings/account#delete")])
    return rows


async def me_page(db: Db, actor: Actor) -> MePage:
    me = await maybe_one(db, repo.OWN_LEVEL, [actor["playerId"]])
    provider = await maybe_one(db, repo.PROVIDER_ROW, [actor["providerId"]]) if actor["providerId"] else None
    kids = await db.query(repo.KIDS, [actor["userId"]])
    to_pay = await family_to_pay(db, actor["userId"])
    earned = await money_summary(db, actor["providerId"]) if actor["providerId"] else None
    courts = await db.query(repo.COURT_NAMES, [actor["providerId"]]) if actor["providerId"] else []
    groups: list[MeGroup] = [
        {"key": "you", "title": ME_COPY["you"], "rows": _you_rows(actor, me, provider)},
        *([{"key": "family", "title": ME_COPY["family"], "rows": _family_rows(kids)}] if kids else []),
        {"key": "money", "title": ME_COPY["moneyGroup"], "rows": await _money_rows(db, actor, to_pay, earned)},
        {"key": "coaching", "title": ME_COPY["coaching"], "rows": _coaching_rows(actor, provider)},
        {"key": "settings", "title": ME_COPY["settings"], "rows": _settings_rows(kids, provider, courts)},
    ]
    return {"groups": groups}


async def session_account(db: Db, actor: Actor) -> SessionAccount:
    layout = await app_layout(db, actor, clock.fixture_business_now())
    return SessionAccount(
        **actor,
        phoneText=format_phone(actor["phone"]),
        tabs=layout["tabs"],
        add=layout["add"],
        iconCount=layout["iconCount"],
        chatBadge=layout["chatBadge"],
    )
