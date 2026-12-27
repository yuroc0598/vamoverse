from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db, dry_run, maybe_one
from app.core.errors import AppError, fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.chat.service import family_cancel as chat_cancel
from app.domains.events.repo import withdrawals as cancel_repo
from app.domains.events.service import cancel_quote as cancel_quote_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.events import require_event_row
from app.domains.events.service.family_day_cancel import own_player_id
from app.domains.events.service.order_bill import open_bill
from app.domains.events.service.perms import with_effects
from app.domains.events.service.quote_snapshots import signup_cancel_snapshot, snapshot_reason, snapshot_version
from app.domains.events.service.reasons import REASON_LABELS, resolve_reason
from app.domains.events.service.signups.records import registration_access
from app.shared.format import format_money
from app.shared.names import first_name

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.signup_schemas import SignupCancelBulkInput
    from app.domains.events.types import (
        BulkSignupCancelResult,
        CancelledSignup,
        EffectResult,
        EventRow,
        RegistrationRow,
        SignupCancelQuote,
    )


async def _resolve_signup_regs(
    t: Db,
    event: EventRow,
    actor: Actor,
    player_ids: list[str] | None,
    token: str | None,
    own: str | None,
    fresh: SignupCancelQuote | None = None,
) -> list[RegistrationRow]:
    rows = await t.query(cancel_repo.FAMILY_EVENT_REGS_ALL, [event["id"], actor["userId"]])
    if player_ids is None:
        picked = rows
    else:
        picked = []
        for pid in dict.fromkeys(player_ids):
            hit = next((r for r in rows if (r["playerId"] or "") == pid), None)
            if hit is None:
                prior = await maybe_one(t, cancel_repo.PLAYER_EVENT_REG_LOOKUP, [event["id"], pid])
                if prior is None:
                    raise fail.not_found("Registration")
                quote = fresh if fresh is not None else await cancel_quote_svc.build_signup_cancel_quote(t, event, rows, own)
                if prior["status"] == "invited":
                    raise fail.conflict(
                        f"{prior['playerName']} hasn’t accepted the invitation.", {"reason": "not_booked", "playerId": pid, "cancelQuote": quote}
                    )
                raise fail.conflict("This sign-up is already closed.", {"reason": "registration_cancelled", "cancelQuote": quote})
            picked.append(hit)
    for reg in picked:
        if await registration_access(t, actor, reg["id"], token) != "owner":
            raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})
    return picked


async def preview_cancel_signups(db: Db, actor: Actor, event_id: str, player_ids: list[str] | None, token: str | None) -> SignupCancelQuote:
    await require_event_row(db, event_id)
    if player_ids is not None:
        for pid in dict.fromkeys(player_ids):
            await require_managed_player(db, actor, pid)
    own = await own_player_id(db, actor["userId"])

    async def go(t: Db) -> SignupCancelQuote:
        event = await require_event_row(t, event_id)
        regs = await _resolve_signup_regs(t, event, actor, player_ids, token, own)
        return await cancel_quote_svc.build_signup_cancel_quote(t, event, regs, own)

    return await dry_run(go)


async def _cancel_notice(t: Db, event: EventRow, actor: Actor, reg_ids: list[str], fees: list[tuple[str, int]], total: int) -> str:
    names = " and ".join(name for name, _fee in fees)
    if total and not any(fee for _name, fee in fees):
        return f"{names} cancelled {event['title']}. {format_money(total)} is on its way back."
    rows = await t.query(cancel_repo.FAMILY_EVENT_REGS, [event["id"], actor["userId"]])
    gone = set(reg_ids)
    sibs = [r for r in rows if r["id"] not in gone and r["dayIds"] and r["status"] in ("held", "confirmed", "offered")]
    bills = sum((await open_bill(t, reg_ids)).values())
    told = f"{first_name(event['creatorName'])} is told."
    if len(fees) == 1 and sibs:
        sib = sibs[0]["playerName"] if len(sibs) == 1 else " and ".join(r["playerName"] for r in sibs)
        still = f"{sib} is still signed up." if len(sibs) == 1 else f"{sib} are still signed up."
        head = f"{fees[0][0]}’s sign-up cancelled. {still}"
    else:
        head = "Cancelled."
    out = f"{head} {format_money(bills)} is left to pay. {told}" if bills else f"{head} {told}"
    if total:
        out += f" {format_money(total)} is on its way back."
    return out


async def cancel_own_signups(
    db: Db, actor: Actor, event_id: str, player_ids: list[str] | None, token: str | None, wish: SignupCancelBulkInput
) -> BulkSignupCancelResult:
    await require_event_row(db, event_id)
    if player_ids is not None:
        for pid in dict.fromkeys(player_ids):
            await require_managed_player(db, actor, pid)
    own = await own_player_id(db, actor["userId"])

    async def fresh_go(t: Db) -> tuple[SignupCancelQuote, list[str]]:
        event = await require_event_row(t, event_id)
        regs = await _resolve_signup_regs(t, event, actor, player_ids, token, own)
        if not regs:
            raise fail.not_found("Registration")
        return await cancel_quote_svc.build_signup_cancel_quote(t, event, regs, own), [r["id"] for r in regs]

    fresh, reg_ids = await dry_run(fresh_go)
    if len(reg_ids) > 1 and not wish.reason_key:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    reason = resolve_reason(wish.reason_key, wish.note)
    chat_reason = {"key": wish.reason_key, "label": REASON_LABELS.get(wish.reason_key, wish.reason_key), "note": wish.note} if wish.reason_key else None

    async def checked_go(t: Db) -> EffectResult:
        event = await require_event_row(t, event_id)
        locked = [await records_svc.lock_registration(t, reg_id) for reg_id in reg_ids]
        if "version" in wish.given() and wish.version is not None:
            snapshot = await signup_cancel_snapshot(t, event, [entry["reg"] for entry in locked])
            if snapshot_version(snapshot) != wish.version:
                raise fail.conflict("The request changed. Check it again.", {"reason": snapshot_reason(snapshot, None), "cancelQuote": fresh})
        results: list[CancelledSignup] = []
        effects = records_svc.no_effects()
        await chat_cancel.post_camp_cancelled(t, None, reg_ids, chat_reason)
        total = 0
        fees: list[tuple[str, int]] = []
        for reg_id in reg_ids:
            done = await withdrawals_svc.cancel_registration(t, reg_id, reason)
            results.append({"registration": await records_svc.registration_view(t, reg_id), "summary": done["summary"]})
            records_svc.add_effects(effects, done["effects"])
            total += done["refundedCents"]
            fees.append((results[-1]["registration"]["playerName"], done["feeCents"]))
        message = await _cancel_notice(t, event, actor, reg_ids, fees, total)
        return {"result": {"results": results, "togetherRefundedCents": total, "message": message}, "effects": effects}

    return await with_effects(db, checked_go)
