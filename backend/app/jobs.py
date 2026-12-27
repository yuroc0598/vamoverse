import time
from typing import Any

from app.core.activity.record import prune_activity, record_event
from app.core.db import db
from app.core.idempotency import prune_answers
from app.core.isolate import isolated_step
from app.core.log import logger
from app.core.ratelimit import prune_rate_limits
from app.domains.accounts.service.sessions import prune_sessions
from app.domains.bookings.service.allocation_holds import expire_holds
from app.domains.bookings.service.attendance import complete_sessions
from app.domains.bookings.service.invites import remind_unconfirmed_invites
from app.domains.bookings.service.move_sweep import expire_open_moves
from app.domains.bookings.service.moves import remind_moved
from app.domains.bookings.service.owed import enqueue_payment_reminders
from app.domains.bookings.service.settling import charge_day_before
from app.domains.calendar_sync.service import sync as calendar_sync
from app.domains.chat.service.threads import archive_past_session_chats
from app.domains.coaches.service.certifications import enqueue_certification_reminders
from app.domains.events.service.reminders import enqueue_event_starting_reminders, enqueue_registration_reminders
from app.domains.events.service.waitlist import expire_registration_holds
from app.domains.notifications.service.dispatcher import deliver_pending
from app.domains.notifications.service.reminders import enqueue_reminders
from app.domains.schedule.service.offerings import extend_all_sessions
from app.domains.settlement.service.settlement import recover_stale_checkouts, run_effects, run_payment_jobs


async def _charge_day_before() -> Any:
    effects = await charge_day_before(db)
    await run_effects(db, effects)
    return len(effects["charges"])


async def _complete_sessions() -> Any:
    effects = await complete_sessions(db)
    await run_effects(db, effects)
    return len(effects["charges"])


async def _frequent() -> dict[str, Any]:
    return {
        "expiredHolds": await isolated_step("frequent", "expireHolds", lambda: expire_holds(db)),
        "expiredMoves": await isolated_step("frequent", "expireMoves", lambda: expire_open_moves(db)),
        "expiredEventHolds": await isolated_step("frequent", "expireEventHolds", lambda: expire_registration_holds(db)),
        "dayBefore": await isolated_step("frequent", "chargeDayBefore", _charge_day_before),
        "payments": await isolated_step("frequent", "payments", lambda: run_payment_jobs(db)),
        "reminders": await isolated_step("frequent", "reminders", lambda: enqueue_reminders(db)),
        "delivered": await isolated_step("frequent", "delivery", lambda: deliver_pending(db, 200)),
    }


async def _hourly() -> dict[str, Any]:
    return {
        "completed": await isolated_step("hourly", "completeSessions", _complete_sessions),
        "sessionsGenerated": await isolated_step("hourly", "extendSessions", lambda: extend_all_sessions(db)),
        "pruned": await isolated_step("hourly", "pruneRateLimits", lambda: prune_rate_limits(db)),
        "prunedAnswers": await isolated_step("hourly", "pruneAnswers", lambda: prune_answers(db)),
        "prunedSessions": await isolated_step("hourly", "pruneSessions", lambda: prune_sessions(db)),
        "prunedActivity": await isolated_step("hourly", "pruneActivity", lambda: prune_activity(db)),
        "certificationReminders": await isolated_step("hourly", "certificationReminders", lambda: enqueue_certification_reminders(db)),
        "staleCheckouts": await isolated_step("hourly", "recoverStaleCheckouts", lambda: recover_stale_checkouts(db)),
        "paymentReminders": await isolated_step("hourly", "paymentReminders", lambda: enqueue_payment_reminders(db)),
        "inviteReminders": await isolated_step("hourly", "inviteReminders", lambda: remind_unconfirmed_invites(db)),
        "moveReminders": await isolated_step("hourly", "moveReminders", lambda: remind_moved(db)),
        "eventPaymentReminders": await isolated_step("hourly", "eventPaymentReminders", lambda: enqueue_registration_reminders(db)),
        "eventStarting": await isolated_step("hourly", "eventStarting", lambda: enqueue_event_starting_reminders(db)),
        "sessionChatsArchived": await isolated_step("hourly", "archivePastSessionChats", lambda: archive_past_session_chats(db)),
    }


JOBS = {"frequent": _frequent, "hourly": _hourly, "calendarSync": calendar_sync.sweep_job}


async def run_job(name: str) -> dict[str, Any]:
    started = time.perf_counter()
    result = {key: value for key, value in (await JOBS[name]()).items() if value is not None}
    ms = (time.perf_counter() - started) * 1000
    logger.info("job.completed", {"job": name, "ms": ms, **result})
    record_event({"source": "job", "name": f"job.{name}", "durationMs": ms, "ok": True, "props": result})
    return result
