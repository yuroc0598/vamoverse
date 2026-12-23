import re
from datetime import datetime
from zoneinfo import ZoneInfo

from app.core import clock, text
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.calendar.types import TodoCard, TodoCardX, TodoList
from app.domains.payments.service.to_pay import to_pay_read
from app.domains.payments.types import ToPayItem
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.service.card_parts import (
    WEEKDAY_LONG,
    T,
    coach_photos,
    fill_pay,
    generic_titles,
    open_,
    pay_days,
    pay_what,
    person,
    run,
    series_invite_text,
    short_time,
    when,
    who_name,
)
from app.domains.todo.service.coach_cards import coach_cards
from app.domains.todo.types import PayCtx, TodoBooking, TodoSignupInvite, TodoSignupOffer
from app.shared import time as time_
from app.shared.names import first_name
from app.shared.wording import TODO_THREAD_COPY


def series_key(b: TodoBooking) -> str:
    return f"{b['offeringId']}:{b['playerId']}"


def series_invite_card(b: TodoBooking, series: list[TodoBooking], path: str) -> TodoCardX:
    series_from = time_.format_date_time(series[0]["startsAt"], b["timezone"], {"weekday": None, "hour": None, "minute": None})
    return {
        "id": f"invite_series:{b['offeringId']}:{b['playerId']}",
        "kind": "invite_series",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["invited"], coach=first_name(b["coach"]), who=who_name(b["self"], b["playerName"]), title=b["title"]),
            "context": f"{len(series)} lessons · from {series_from}",
        },
        "text": series_invite_text(series, first_name(b["coach"]), T["you"] if b["self"] else first_name(b["playerName"])),
        "actions": [
            open_("accept", T["accept"], path),
            run(
                "decline",
                T["decline"],
                "bookings.declineInvite",
                {"bookingId": b["id"], "allInSeries": True},
                "secondary",
                {"text": fill(T["declineSeries"], n=str(len(series))), "confirmLabel": T["decline"]},
            ),
        ],
    }


def invite_card(b: TodoBooking, path: str) -> TodoCardX:
    return {
        "id": f"invite:{b['id']}",
        "kind": "invite",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["invited"], coach=first_name(b["coach"]), who=who_name(b["self"], b["playerName"]), title=b["title"]),
            "context": when(b["startsAt"], b["timezone"]),
        },
        "text": fill(
            T["invited"],
            coach=b["coach"],
            who=T["you"] if b["self"] else first_name(b["playerName"]),
            title=b["title"],
            when=when(b["startsAt"], b["timezone"]),
        ),
        "actions": [
            open_("accept", T["accept"], path),
            run(
                "decline",
                T["decline"],
                "bookings.declineInvite",
                {"bookingId": b["id"]},
                "secondary",
                {"text": T["declineInvite"], "confirmLabel": T["decline"]},
            ),
        ],
    }


def offer_card(b: TodoBooking, path: str) -> TodoCardX:
    confirm_by = f" · {fill(TODO_THREAD_COPY['confirmBy'], time=time_.format_time(b['offerUntil'], b['timezone']))}" if b["offerUntil"] else ""
    return {
        "id": f"offer:{b['id']}",
        "kind": "offer",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["offer"], title=b["title"]),
            "context": f"{when(b['startsAt'], b['timezone'])}{confirm_by}",
        },
        "text": fill(
            T["offered"],
            title=b["title"],
            when=when(b["startsAt"], b["timezone"]),
            time=time_.format_time(b["offerUntil"], b["timezone"]) if b["offerUntil"] else "",
        ),
        "actions": [open_("confirm", T["confirm"], path)],
    }


def moved_card(b: TodoBooking, path: str) -> TodoCardX:
    moved_one_on_one = b["kind"] == "private" or b["kind"] == "hitting"
    moved_kid = first_name(b["playerName"] or "")
    moved_weekday = WEEKDAY_LONG[b["startsAt"].astimezone(ZoneInfo(b["timezone"])).isoweekday() % 7]
    if moved_one_on_one:
        moved_item = "your lesson" if b["self"] else f"{moved_kid}’s lesson"
    else:
        moved_item = f"your {moved_weekday} group" if b["self"] else f"{moved_kid}’s {moved_weekday} group"
    new_date = time_.format_date_time(b["startsAt"], b["timezone"], {"hour": None, "minute": None})
    new_time = short_time(b["startsAt"], b["timezone"])
    old_time = None
    if b["movedFrom"]:
        old_time = short_time(b["movedFrom"], b["timezone"])
        m = re.search(r" (AM|PM)\Z", old_time)
        if m:
            old_time = old_time[: m.start()] + ("" if new_time.endswith(m.group(0)) else m.group(0))
    moved_to = f"{old_time} → {new_time} {new_date}" if old_time else f"{new_time} {new_date}"
    moved_whose = TODO_THREAD_COPY["your"] if b["self"] else fill(T["kids"], kid=moved_kid)
    at = clock.ms(b["movedAt"]) if b["movedAt"] else 0
    court_touched = bool(b["moveCourtAt"] and clock.ms(b["moveCourtAt"]) == at)
    time_touched = bool(b["moveTimeAt"] and clock.ms(b["moveTimeAt"]) == at)
    place = b["locationName"] if b["locationName"] is not None else "a new court"
    whose_text = T["my"] if b["self"] else (fill(T["kids"], kid=first_name(b["playerName"])) if b["playerName"] else T["theirs"])
    moved_base = fill(T["moved"], coach=first_name(b["coach"]), whose=whose_text, item=moved_item, when=moved_to)
    if court_touched and time_touched and b["movedFrom"]:
        moved_text = f"{moved_base} New court: {place}."
    elif court_touched:
        moved_text = fill(T["movedCourt"], coach=first_name(b["coach"]), item=moved_item, court=place)
    else:
        moved_text = moved_base
    context_place = moved_to + " · " + place if court_touched and time_touched and b["movedFrom"] else (place if court_touched else moved_to)
    return {
        "id": f"move:{b['id']}",
        "kind": "move_ok",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["moved"] if moved_one_on_one else TODO_THREAD_COPY["movedGroup"], whose=moved_whose),
            "context": f"{b['title']} · {context_place}",
        },
        "text": moved_text,
        "actions": [
            run("ok", T["ok"], "bookings.moveAnswer", {"bookingId": b["id"], "answer": "ok"}),
            open_("cant", T["cantGo"], path, "secondary"),
        ],
    }


def signup_offer_card(r: TodoSignupOffer) -> TodoCardX:
    base = when(r["startsAt"], r["timezone"]) if r["startsAt"] else ""
    confirm_by = (
        f"{' · ' if r['startsAt'] else ''}{fill(TODO_THREAD_COPY['confirmBy'], time=time_.format_time(r['offerUntil'], r['timezone']))}"
        if r["offerUntil"]
        else ""
    )
    return {
        "id": f"offer:{r['id']}",
        "kind": "offer",
        "badge": True,
        "path": f"/r/{r['id']}",
        "person": None,
        "r6": {
            "title": fill(TODO_THREAD_COPY["offer"], title=r["title"]),
            "context": f"{base}{confirm_by}",
        },
        "text": fill(
            T["offered"],
            title=r["title"],
            when=when(r["startsAt"], r["timezone"]) if r["startsAt"] else "",
            time=time_.format_time(r["offerUntil"], r["timezone"]) if r["offerUntil"] else "",
        ),
        "actions": [open_("confirm", T["confirm"], f"/r/{r['id']}")],
    }


def signup_invite_card(r: TodoSignupInvite) -> TodoCardX:
    path = f"/events/{r['eventId']}?option={r['optionId']}"
    text_value = f"{r['coach']} invited you to {r['title']}." if r["self"] else f"{r['coach']} invited you to {r['title']} for {first_name(r['playerName'])}."
    return {
        "id": f"event_invite:{r['id']}",
        "kind": "event_invite",
        "badge": True,
        "path": path,
        "person": person(r["coach"], r["coachPhoto"]),
        "r6": {"title": f"{first_name(r['coach'])} invited {'you' if r['self'] else first_name(r['playerName'])} to {r['title']}", "context": r["title"]},
        "text": text_value,
        "actions": [open_("signup", "Sign up", path)],
    }


def pay_card(item: ToPayItem, pay_ctx: PayCtx) -> TodoCardX:
    solo = pay_ctx.solo
    generic = pay_ctx.generic
    days = pay_ctx.days
    photos = pay_ctx.photos
    cash = item["method"] == "cash"
    key = item["bookingId"] or item["registrationId"] or ""
    coach = text.trim(item["coachName"])
    day = days.get(key)
    base = (T["payFeeTo"] if coach else T["payFee"]) if item["feeKind"] else (T["payTo"] if coach else T["pay"])
    what = pay_what(item, solo.get(key), (item["bookingId"] or "") in generic)
    head = fill_pay(
        base,
        {
            "coach": coach,
            "fee": T["noShowFee"] if item["feeKind"] == "no_show" else T["lateFee"],
            "amount": item["amountText"],
            "what": fill_pay(T["payOn"], {"what": what, "date": day}) if day else what,
        },
    )
    return {
        "id": f"pay:{item['bookingId'] or item['registrationId']}",
        "kind": "pay",
        "badge": True,
        "path": item["link"],
        "r6": {
            "title": fill(TODO_THREAD_COPY["pay"], what=what),
            "context": " · ".join(
                p for p in [first_name(coach) if coach else None, f"{item['amountText']} due", day, T["cardFailed"] if item["cardFailed"] else None] if p
            ),
        },
        "text": head,
        "person": person(item["coachName"], photos.get(item["bookingId"] or item["registrationId"] or "")),
        "detail": " · ".join(p for p in [T["cardFailed"] if item["cardFailed"] else None, item["note"]] if p) or None,
        "actions": [open_("open", T["open"], item["link"]) if cash else open_("pay", fill(T["payAmount"], amount=item["amountText"]), item["link"])],
    }


async def player_cards(db: Db, actor: Actor) -> list[TodoCardX]:
    cards: list[TodoCardX] = []
    mine = await db.query(repo.MINE, [actor["userId"], clock.business_now()])

    invites_by_series: dict[str, list[TodoBooking]] = {}
    for b in mine:
        if b["status"] == "invited" and b["playerId"]:
            invites_by_series.setdefault(series_key(b), []).append(b)
    for b in mine:
        path = f"/b/{b['id']}"
        series = invites_by_series.get(series_key(b), []) if b["status"] == "invited" and b["playerId"] else []
        if len(series) > 1:
            if series[0]["id"] != b["id"]:
                continue
            cards.append(series_invite_card(b, series, path))
        elif b["status"] == "invited":
            cards.append(invite_card(b, path))
        elif b["status"] == "offered":
            cards.append(offer_card(b, path))
        elif b["moved"]:
            cards.append(moved_card(b, path))
    for r in await db.query(repo.OFFERED_SIGNUPS, [actor["userId"]]):
        cards.append(signup_offer_card(r))
    for r in await db.query(repo.INVITED_SIGNUPS, [actor["userId"]]):
        cards.append(signup_invite_card(r))
    paid = await to_pay_read(db, actor["userId"])
    to_pay = paid.get("toPay")
    solo = paid.get("solo") or {}
    reg_members = paid.get("regMembers") or {}
    owed = [item for item in (to_pay["items"] if to_pay else []) if not item["waiting"] and not item["atCourt"]]
    generic = await generic_titles(db, [i["bookingId"] for i in owed if i["bookingId"]])
    photos = await coach_photos(db, [i["bookingId"] for i in owed if i["bookingId"]], [i["registrationId"] for i in owed if i["registrationId"]])
    days = await pay_days(
        db,
        [i["bookingId"] for i in owed if i["bookingId"]],
        {i["registrationId"]: reg_members.get(i["registrationId"]) or [i["registrationId"]] for i in owed if i["registrationId"]},
    )
    pay_ctx = PayCtx(solo=solo, generic=generic, days=days, photos=photos)
    for item in owed:
        cards.append(pay_card(item, pay_ctx))
    return cards


async def todo_cards(db: Db, actor: Actor, at: datetime | None = None) -> list[TodoCardX]:
    return [*(await coach_cards(db, actor, actor["providerId"], at) if actor["providerId"] else []), *(await player_cards(db, actor))]


def shown(card: TodoCardX) -> TodoCard:
    seen: TodoCard = {
        "id": card["id"],
        "kind": card["kind"],
        "text": card["text"],
        "badge": card["badge"],
        "actions": card["actions"],
        "path": card["path"],
        "person": card["person"],
    }
    if "detail" in card:
        seen["detail"] = card["detail"]
    return seen


async def todo_list(db: Db, actor: Actor, at: datetime | None = None) -> TodoList:
    cards = [shown(card) for card in await todo_cards(db, actor, at)]
    return {"badge": len(cards), "cards": cards}
