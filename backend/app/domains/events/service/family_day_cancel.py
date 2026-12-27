from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, dry_run, maybe_one
from app.core.errors import AppError, fail
from app.domains.accounts.service.players import require_managed_player
from app.domains.chat.service import family_cancel as chat_cancel
from app.domains.events.repo import withdrawals as cancel_repo
from app.domains.events.service import cancel_quote as cancel_quote_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import withdrawals as withdrawals_svc
from app.domains.events.service.events import require_event_row
from app.domains.events.service.order_bill import open_bill
from app.domains.events.service.perms import with_effects
from app.domains.events.service.quote_snapshots import day_cancel_snapshot, snapshot_reason, snapshot_version
from app.domains.events.service.reasons import REASON_LABELS, resolve_reason
from app.domains.events.service.signups.records import registration_access
from app.shared.format import format_money

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.events.signup_schemas import DayCancelBulkInput, DayCancelConfirmInput
    from app.domains.events.types import (
        BulkDayCancelResult,
        CancelledSignupDay,
        EffectResult,
        EventRow,
        RegistrationRow,
        RegistrationView,
        SignupCancelQuote,
        SignupDayCancellation,
        SignupDayCancelOutcome,
    )


async def own_player_id(db: Db, user_id: str) -> str | None:
    row = await maybe_one(db, cancel_repo.OWN_PLAYER_ID, [user_id])
    return row["id"] if row else None


async def _day_event_id(t: Db, day_id: str) -> str:
    row = await maybe_one(t, cancel_repo.DAY_EVENT_ID, [day_id])
    if row is None:
        raise fail.not_found("Day")
    return row["event_id"]


async def _resolve_day_regs(
    t: Db,
    event: EventRow,
    actor: Actor,
    day_id: str,
    player_ids: list[str] | None,
    token: str | None,
    own: str | None,
    fresh: SignupCancelQuote | None = None,
) -> list[RegistrationRow]:
    rows = await t.query(cancel_repo.FAMILY_SIGNED_UP, [event["id"], actor["userId"]])
    on_day = [r for r in rows if day_id in r["dayIds"]]
    if player_ids is None:
        picked = on_day
    else:
        picked = []
        for pid in dict.fromkeys(player_ids):
            hit = next((r for r in on_day if (r["playerId"] or "") == pid), None)
            if hit is None:
                prior = await maybe_one(t, cancel_repo.PLAYER_EVENT_REG_LOOKUP, [event["id"], pid])
                if prior is None:
                    raise fail.not_found("Registration")
                quote = fresh if fresh is not None else await cancel_quote_svc.build_day_cancel_quote(t, event, on_day, day_id, own)
                if prior["status"] in ("invited", "waitlisted"):
                    raise fail.conflict(f"{prior['playerName']} isn’t booked for this day.", {"reason": "not_booked", "playerId": pid, "cancelQuote": quote})
                raise fail.conflict("This sign-up is already closed.", {"reason": "registration_cancelled", "cancelQuote": quote})
            picked.append(hit)
    for reg in picked:
        if await registration_access(t, actor, reg["id"], token) != "owner":
            raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})
    return picked


def _day_result(done: SignupDayCancelOutcome, view: RegistrationView) -> CancelledSignupDay:
    return {
        "registration": view,
        "dayId": done["dayId"],
        "dayLabel": done["dayLabel"],
        "shareCents": done["shareCents"],
        "feeKeptCents": done["feeKeptCents"],
        "refundedCents": done["refundedCents"],
        "priceAfterCents": done["priceAfterCents"],
        "remainingDays": done["remainingDays"],
        "wholeCancelled": done["wholeCancelled"],
        "rule": done["rule"],
        "refundLine": done["refundLine"],
        "summary": done["summary"],
    }


async def _live_day(t: Db, event_id: str, day_id: str) -> None:
    day = await maybe_one(t, cancel_repo.SIGNUP_DAY_GET, [day_id, event_id])
    if day is None:
        raise fail.not_found("Day")
    if day["status"] != "scheduled":
        raise fail.conflict("That day is already cancelled.", {"reason": "day_cancelled"})


async def preview_cancel_day(db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None) -> SignupDayCancellation:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})
    own = await own_player_id(db, actor["userId"])

    async def go(t: Db) -> SignupDayCancellation:
        reg = await records_svc.get_registration(t, registration_id)
        if reg is None:
            raise fail.not_found("Registration")
        event = await require_event_row(t, reg["eventId"])
        snapshot = await day_cancel_snapshot(t, event, [reg], day_id)
        bill = await open_bill(t, [registration_id])
        started = any(d["id"] == day_id and d["startsAt"] <= clock.iso(clock.business_now()) for d in snapshot["days"])
        o = await withdrawals_svc.cancel_signup_day(t, registration_id, day_id)
        player, lines = await cancel_quote_svc.player_for_day_outcome(t, event, reg, o, started, own)
        return {
            "dayId": o["dayId"],
            "dayLabel": o["dayLabel"],
            "shareCents": o["shareCents"],
            "feeKeptCents": o["feeKeptCents"],
            "refundedCents": o["refundedCents"],
            "priceAfterCents": o["priceAfterCents"],
            "remainingDays": o["remainingDays"],
            "wholeCancelled": o["wholeCancelled"],
            "rule": o["rule"],
            "refundLine": o["refundLine"],
            "summary": o["summary"],
            "cancelQuote": await cancel_quote_svc.finish_quote(t, snapshot_version(snapshot), bill, [player], lines),
        }

    return await dry_run(go)


async def cancel_own_day(
    db: Db, actor: Actor, registration_id: str, day_id: str, token: str | None, wish: DayCancelConfirmInput | None = None
) -> CancelledSignupDay:
    if await registration_access(db, actor, registration_id, token) != "owner":
        raise fail.forbidden("Only the family can cancel; the organizer removes sign-ups.", {"reason": "not_allowed"})
    reason = resolve_reason(wish.reason_key, wish.note) if wish else None
    chat_reason = (
        {"key": wish.reason_key, "label": REASON_LABELS.get(wish.reason_key, wish.reason_key), "note": wish.note} if wish and wish.reason_key else None
    )
    if wish is None or "version" not in wish.given():

        async def go(t: Db) -> EffectResult:
            await records_svc.lock_registration(t, registration_id)
            await chat_cancel.post_camp_cancelled(t, day_id, [registration_id], chat_reason)
            done = await withdrawals_svc.cancel_signup_day(t, registration_id, day_id, reason)
            return {
                "result": _day_result(done, await records_svc.registration_view(t, registration_id)),
                "effects": done["effects"],
            }

        return await with_effects(db, go)
    own = await own_player_id(db, actor["userId"])

    async def fresh_go(t: Db) -> SignupCancelQuote:
        reg = await records_svc.get_registration(t, registration_id)
        if reg is None:
            raise fail.not_found("Registration")
        await _live_day(t, reg["eventId"], day_id)
        return await cancel_quote_svc.build_day_cancel_quote(t, await require_event_row(t, reg["eventId"]), [reg], day_id, own)

    fresh = await dry_run(fresh_go)

    async def checked_go(t: Db) -> EffectResult:
        locked = await records_svc.lock_registration(t, registration_id)
        snapshot = await day_cancel_snapshot(t, locked["event"], [locked["reg"]], day_id)
        assert wish is not None
        if snapshot_version(snapshot) != wish.version:
            raise fail.conflict("The request changed. Check it again.", {"reason": snapshot_reason(snapshot, day_id), "cancelQuote": fresh})
        await chat_cancel.post_camp_cancelled(t, day_id, [registration_id], chat_reason)
        done = await withdrawals_svc.cancel_signup_day(t, registration_id, day_id, reason)
        return {
            "result": _day_result(done, await records_svc.registration_view(t, registration_id)),
            "effects": done["effects"],
        }

    return await with_effects(db, checked_go)


async def preview_cancel_days(db: Db, actor: Actor, day_id: str, player_ids: list[str] | None, token: str | None) -> SignupCancelQuote:
    event_id = await _day_event_id(db, day_id)
    if player_ids is not None:
        for pid in dict.fromkeys(player_ids):
            await require_managed_player(db, actor, pid)
    own = await own_player_id(db, actor["userId"])

    async def go(t: Db) -> SignupCancelQuote:
        event = await require_event_row(t, event_id)
        regs = await _resolve_day_regs(t, event, actor, day_id, player_ids, token, own)
        return await cancel_quote_svc.build_day_cancel_quote(t, event, regs, day_id, own)

    return await dry_run(go)


async def cancel_own_days(db: Db, actor: Actor, day_id: str, player_ids: list[str] | None, token: str | None, wish: DayCancelBulkInput) -> BulkDayCancelResult:
    event_id = await _day_event_id(db, day_id)
    if player_ids is not None:
        for pid in dict.fromkeys(player_ids):
            await require_managed_player(db, actor, pid)
    own = await own_player_id(db, actor["userId"])

    async def fresh_go(t: Db) -> tuple[SignupCancelQuote, list[str]]:
        event = await require_event_row(t, event_id)
        await _live_day(t, event_id, day_id)
        regs = await _resolve_day_regs(t, event, actor, day_id, player_ids, token, own)
        if not regs:
            raise fail.not_found("Registration")
        return await cancel_quote_svc.build_day_cancel_quote(t, event, regs, day_id, own), [r["id"] for r in regs]

    fresh, reg_ids = await dry_run(fresh_go)
    if len(reg_ids) > 1 and not wish.reason_key:
        raise AppError(
            "invalid_input",
            "Choose a reason first.",
            {"reason": "reason_required", "field": "reasonKey", "fields": [{"path": "reasonKey", "message": "Choose a reason first."}]},
        )
    reason = resolve_reason(wish.reason_key, wish.note)

    async def checked_go(t: Db) -> EffectResult:
        event = await require_event_row(t, event_id)
        locked = [await records_svc.lock_registration(t, reg_id) for reg_id in reg_ids]
        if "version" in wish.given() and wish.version is not None:
            snapshot = await day_cancel_snapshot(t, event, [entry["reg"] for entry in locked], day_id)
            if snapshot_version(snapshot) != wish.version:
                raise fail.conflict("The request changed. Check it again.", {"reason": snapshot_reason(snapshot, day_id), "cancelQuote": fresh})
        results: list[CancelledSignupDay] = []
        effects = records_svc.no_effects()
        bulk_reason = {"key": wish.reason_key, "label": REASON_LABELS.get(wish.reason_key, wish.reason_key), "note": wish.note} if wish.reason_key else None
        await chat_cancel.post_camp_cancelled(t, day_id, reg_ids, bulk_reason)
        for reg_id in reg_ids:
            done = await withdrawals_svc.cancel_signup_day(t, reg_id, day_id, reason)
            results.append(_day_result(done, await records_svc.registration_view(t, reg_id)))
            records_svc.add_effects(effects, done["effects"])
        total = sum(r["refundedCents"] for r in results)
        names = " and ".join(r["registration"]["playerName"] for r in results)
        left = sum((await open_bill(t, reg_ids)).values())
        message = f"{names} cancelled {results[0]['dayLabel']}."
        if left:
            message += f" {format_money(left)} is left to pay."
        if total:
            message += f" {format_money(total)} is on its way back."
        return {"result": {"results": results, "togetherRefundedCents": total, "message": message}, "effects": effects}

    return await with_effects(db, checked_go)
