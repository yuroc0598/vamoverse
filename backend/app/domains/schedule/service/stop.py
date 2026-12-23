from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, tx
from app.core.text import fill
from app.domains.bookings.repo.confirm_texts import MONEY_ROW_SQL
from app.domains.bookings.repo.status import OPEN_SQL
from app.domains.bookings.service.cancelling import cancel_session
from app.domains.bookings.service.confirm_texts import money_lines
from app.domains.bookings.service.links import booking_path
from app.domains.bookings.service.records import add_effects, no_effects
from app.domains.notifications.service.outbox import enqueue
from app.domains.schedule.repo import stop as repo
from app.domains.schedule.service.offerings import require_own_offering
from app.domains.schedule.service.series_notice import days_text, families_of, money_back_line, notify_families
from app.shared import format as fmt
from app.shared import time as ttime
from app.shared.names import first_name
from app.shared.wording import OFFERING_NOUNS, STOP_SERIES_COPY

if TYPE_CHECKING:
    from app.domains.schedule.types import Family, Offering, StoppedSeries, StopPreview, StopRow
    from app.domains.settlement.types import Effects


def _plural(offering: Offering, count: int) -> str:
    return f"{OFFERING_NOUNS[offering['kind']]}{'s' if count != 1 else ''}"


def _short_day(at: datetime, tz: str) -> str:
    return ttime.format_date_time(at, tz, {"hour": None, "minute": None})


def _month_day(at: datetime, tz: str) -> str:
    return ttime.format_date_time(at, tz, {"weekday": None, "hour": None, "minute": None})


async def _booked_sessions(db: Db, offering_id: str, confirmed_only: bool = False) -> list[str]:
    return [r["id"] for r in await db.query(repo.booked_sessions_sql(OPEN_SQL), [offering_id, confirmed_only, clock.business_now()])]


async def _bookers(db: Db, session_ids: list[str]) -> list[str]:
    if not session_ids:
        return []
    return [r["name"] for r in await db.query(repo.bookers_sql(OPEN_SQL), [session_ids])]


def _who_text(names: list[str]) -> str:
    return fill(STOP_SERIES_COPY["families"], count=len(names)) if len(names) > 2 else fmt.name_list(names)


async def _series_name(db: Db, offering: Offering, session_ids: list[str]) -> str | None:
    if offering["visibility"] != "invite" or not session_ids:
        return None
    students = [first_name(r["name"]) or r["name"] for r in await db.query(repo.series_students_sql(OPEN_SQL), [session_ids])]
    if not students or len(students) > 2:
        return None
    days = f"{days_text(offering['repeatWeekdays'], False)} " if offering["repeatWeekdays"] else ""
    return f"{fmt.name_list(students)}’s {days}{_plural(offering, 2 if offering['repeatWeekdays'] else 1)}"


async def _cancel_leftovers(t: Db, offering_id: str) -> None:
    await t.query(repo.cancel_leftovers_sql(OPEN_SQL), [offering_id, clock.business_now()])


async def _booked_rows(db: Db, session_ids: list[str]) -> list[StopRow]:
    if not session_ids:
        return []
    return await db.query(repo.booked_rows_sql(MONEY_ROW_SQL, OPEN_SQL), [session_ids])


def _invitee_name(rows: list[StopRow]) -> str:
    names = list(dict.fromkeys((first_name(r["payerName"] or r["playerName"]) or (r["payerName"] or r["playerName"])) for r in rows))
    return fill(STOP_SERIES_COPY["families"], count=len(names)) if len(names) > 2 else fmt.name_list(names)


def _booked_list(rows: list[StopRow]) -> str:
    if len(rows) <= 3:
        return "; ".join(f"{r['playerName']}, {_short_day(r['startsAt'], r['timezone'])}" for r in rows)
    names = list(dict.fromkeys(r["playerName"] for r in rows))
    who = fill(STOP_SERIES_COPY["families"], count=len(names)) if len(names) > 2 else fmt.name_list(names)
    return f"{who}, {_short_day(rows[0]['startsAt'], rows[0]['timezone'])} – {_short_day(rows[-1]['startsAt'], rows[-1]['timezone'])}"


def _stays_lines(rows: list[StopRow]) -> list[str]:
    kids: dict[str, list[StopRow]] = {}
    for r in rows:
        kids.setdefault(r["playerName"], []).append(r)
    out = []
    for mine in kids.values():
        who = "Your" if mine[0]["playerName"] == mine[0]["payerName"] else f"{first_name(mine[0]['playerName'])}’s"
        tz = mine[0]["timezone"]
        if len(mine) == 1:
            out.append(fill(STOP_SERIES_COPY["noticeStaysOne"], whose=who, when=_month_day(mine[0]["startsAt"], tz)))
        else:
            out.append(fill(STOP_SERIES_COPY["noticeStaysMany"], whose=who, when=ttime.dates_list([r["startsAt"] for r in mine], tz)))
    return out


async def stop_preview(db: Db, provider_id: str, offering_id: str) -> StopPreview:
    offering = await require_own_offering(db, provider_id, offering_id)
    booked = await _booked_sessions(db, offering_id)
    name = await _series_name(db, offering, booked)
    if name:
        title = fill(STOP_SERIES_COPY["title"], series=name)
    elif offering["repeatWeekdays"]:
        title = fill(STOP_SERIES_COPY["title"], series=offering["title"])
    else:
        title = STOP_SERIES_COPY["titlePlain"]
    if not booked:
        return {
            "title": title,
            "body": fill(STOP_SERIES_COPY["bodyEmpty"], lessons=_plural(offering, 2)),
            "bookedCount": 0,
            "cancelLabel": None,
            "keepLabel": STOP_SERIES_COPY["stop"],
            "backLabel": STOP_SERIES_COPY["back"],
        }
    all = await _booked_rows(db, booked)
    confirmed_sessions = {r["sessionId"] for r in all if r.get("status") != "invited"}
    one = len(confirmed_sessions) == 1
    rows = [r for r in all if r.get("status") != "invited"]
    invites = [r for r in all if r.get("status") == "invited"]
    head = (
        fill(
            STOP_SERIES_COPY["bodyBookedOne"] if len(rows) == 1 else STOP_SERIES_COPY["bodyBookedMany"],
            count=len(rows),
            lessons=_plural(offering, len(rows)),
            list=_booked_list(rows),
        )
        if rows
        else None
    )
    invites_text = (
        fill(
            STOP_SERIES_COPY["invitesOne"] if len(invites) == 1 else STOP_SERIES_COPY["invitesMany"],
            count=len(invites),
            who=_invitee_name(invites),
        )
        if invites
        else None
    )
    ask = STOP_SERIES_COPY["askOne"] if len(rows) == 1 else STOP_SERIES_COPY["askMany"] if rows else STOP_SERIES_COPY["askInvites"]
    if not confirmed_sessions:
        cancel_label = STOP_SERIES_COPY["withdrawStop"]
    elif one:
        cancel_label = STOP_SERIES_COPY["cancelOne"]
    else:
        cancel_label = fill(STOP_SERIES_COPY["cancelAll"], count=len(confirmed_sessions))
    return {
        "title": title,
        "body": " ".join([x for x in [head, invites_text, ask, *money_lines(rows)] if x]),
        "bookedCount": len(confirmed_sessions),
        "cancelLabel": cancel_label,
        "keepLabel": None if not confirmed_sessions else STOP_SERIES_COPY["keepOne"] if one else STOP_SERIES_COPY["keep"],
        "backLabel": STOP_SERIES_COPY["back"],
    }


def _when_of(dates: list[datetime], tz: str) -> str:
    if len(dates) == 1:
        return _short_day(dates[0], tz)
    head = _short_day(dates[0], tz)
    rest = ", ".join(_month_day(d, tz) for d in dates[1:])
    return f"{head}, {rest}" if len(dates) > 2 else f"{head} and {rest}"


async def _archive_body(t: Db, f: Family, everything: list[StopRow], offering: Offering) -> str:
    mine = [r for r in everything if r.get("status") != "invited"]
    invited = [r for r in everything if r.get("status") == "invited"]
    tz = everything[0]["timezone"] if everything else offering["timezone"]
    kid = "Your" if f["you"] else f"{f['name']}’s"
    line = " ".join(
        [
            x
            for x in [
                fill(
                    STOP_SERIES_COPY["noticeOne"] if len(mine) == 1 else STOP_SERIES_COPY["noticeMany"],
                    whose=kid,
                    when=_when_of([r["startsAt"] for r in mine], tz),
                )
                if mine
                else None,
                fill(
                    STOP_SERIES_COPY["noticeInviteOne"] if len(invited) == 1 else STOP_SERIES_COPY["noticeInvitesMany"],
                    count=len(invited),
                    when=ttime.dates_list([r["startsAt"] for r in invited], tz),
                )
                if invited
                else None,
            ]
            if x
        ]
    )
    back = await money_back_line(t, f)
    credit = any(r["paymentStatus"] == "credit" for r in mine)
    paid = any(r["paymentStatus"] in ("paid", "paid_external") or (r["sentAt"] and not r["notReceivedAt"]) for r in mine)
    money = back or (STOP_SERIES_COPY["noticePackage"] if credit else "" if paid or not mine else STOP_SERIES_COPY["noticeNothing"])
    return " ".join([x for x in [line, money] if x])


async def _cancel_all_booked(t: Db, provider_id: str, offering: Offering, booked: list[str]) -> tuple[str, Effects]:
    effects: Effects = no_effects()
    who = await _bookers(t, booked)
    families = await families_of(t, booked)
    before = await _booked_rows(t, booked)
    withdrawn = [r["bookingId"] for r in before if r.get("status") == "invited"]
    if withdrawn:
        await t.query(repo.WITHDRAW_INVITES_SQL, [withdrawn])
    paid_before = {f["userId"]: [r for r in before if r.get("payerId") == f["userId"]] for f in families}
    for id in booked:
        res = await cancel_session(t, provider_id, id, None, quiet=True)
        add_effects(effects, res["effects"])
    for f in families:
        mine_before = paid_before.get(f["userId"], [])
        await notify_families(
            t,
            [f],
            "session.cancelled",
            lambda g, _offering=offering: fill(STOP_SERIES_COPY["noticeTitle"], series=_offering["title"], coach=g["providerName"]),
            lambda g, _mine=mine_before, _offering=offering, _t=t: _archive_body(_t, g, _mine, _offering),
            f"{offering['id']}:stop",
        )
    await _cancel_leftovers(t, offering["id"])
    message = fill(
        STOP_SERIES_COPY["doneCancelled"],
        count=len(booked),
        lessons=_plural(offering, len(booked)),
        who=_who_text(who),
        was="was" if len(who) == 1 else "were",
    )
    return message, effects


async def _withdraw_invites(t: Db, provider_id: str, offering: Offering, open: list[StopRow]) -> None:
    invites = [r for r in open if r.get("status") == "invited"]
    if not invites:
        return
    by_payer: dict[str, list[StopRow]] = {}
    for r in invites:
        payer = r.get("payerId")
        assert payer is not None
        by_payer.setdefault(payer, []).append(r)
    await t.query(repo.CANCEL_INVITES_SQL, [[r["bookingId"] for r in invites]])
    coach_name = (await t.query(repo.COACH_NAME_SQL, [provider_id]))[0]["name"]
    for user_id, rows in by_payer.items():
        others = [r for r in open if r.get("status") != "invited" and r.get("payerId") == user_id]
        await enqueue(
            t,
            {
                "userId": user_id,
                "kind": "session.cancelled",
                "title": fill(STOP_SERIES_COPY["noticeTitle"], series=offering["title"], coach=coach_name),
                "body": " ".join(
                    [
                        x
                        for x in [
                            fill(
                                STOP_SERIES_COPY["noticeInviteOne"] if len(rows) == 1 else STOP_SERIES_COPY["noticeInvitesMany"],
                                count=len(rows),
                                when=ttime.dates_list([r["startsAt"] for r in rows], rows[0]["timezone"]),
                            ),
                            *_stays_lines(others),
                        ]
                        if x
                    ]
                ),
                "link": booking_path(rows[0]["bookingId"]),
                "dedupeKey": f"series:{offering['id']}:stop-invites:{user_id}",
            },
        )


async def archive_offering(db: Db, provider_id: str, offering_id: str, cancel_booked: bool = False) -> StoppedSeries:
    offering = await require_own_offering(db, provider_id, offering_id)
    async with tx() as t:
        await t.query(repo.ADVISORY_LOCK, [provider_id])
        await t.query(repo.ARCHIVE_SQL, [offering_id])
        await t.query(repo.PRUNE_EMPTY_SQL, [offering_id, clock.business_now()])
        booked = await _booked_sessions(t, offering_id)
        if cancel_booked and booked:
            message, effects = await _cancel_all_booked(t, provider_id, offering, booked)
            return {"keptWithBookings": 0, "cancelledCount": len(booked), "message": message, "effects": effects}
        open = await _booked_rows(t, booked)
        await _withdraw_invites(t, provider_id, offering, open)
        kept = await _booked_sessions(t, offering_id, True)
        await _cancel_leftovers(t, offering_id)
        if kept:
            message = fill(
                STOP_SERIES_COPY["doneKeptOne"] if len(kept) == 1 else STOP_SERIES_COPY["doneKept"],
                count=len(kept),
                lessons=_plural(offering, len(kept)),
            )
        else:
            message = STOP_SERIES_COPY["done"]
        return {"keptWithBookings": len(kept), "cancelledCount": 0, "message": message, "effects": no_effects()}
