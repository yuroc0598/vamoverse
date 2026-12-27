from datetime import datetime

from app.core import clock, text
from app.core.db import Db
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.calendar.types import TodoCard, TodoCardX, TodoList
from app.domains.payments.service.to_pay import to_pay_read
from app.domains.payments.types import ToPayItem
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.repo import todo_thread as thread_repo
from app.domains.todo.service import invite_items, join_items, lesson_items, move_items, pay_items
from app.domains.todo.service.card_parts import (
    T,
    coach_photos,
    day_parts,
    fill_pay,
    generic_titles,
    invite_context,
    invite_title,
    is_overdue,
    open_,
    overdue_before,
    pay_day_parts,
    pay_days,
    pay_what,
    person,
    run,
    series_invite_text,
    series_key,
    short_time,
    title_for_self,
    title_main,
    when,
)
from app.domains.todo.service.coach_cards import coach_cards
from app.domains.todo.service.move_outcomes import move_rows_now
from app.domains.todo.service.moved_items import camp_moved_card, moved_card, still_to_ok
from app.domains.todo.service.offer_items import offer_card
from app.domains.todo.types import PayCtx, TodoBooking, TodoSignupInvite, TodoSignupOffer
from app.shared import time as time_
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import TODO_THREAD_COPY


def series_invite_card(b: TodoBooking, series: list[TodoBooking], path: str) -> TodoCardX:
    series_from = time_.format_date_time(series[0]["startsAt"], b["timezone"], {"weekday": None, "hour": None, "minute": None})
    who = T["you"] if b["self"] else first_name(b["playerName"])
    return {
        "id": f"invite_series:{b['offeringId']}:{b['playerId']}",
        "kind": "invite_series",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": invite_title(b["title"], who),
            "titleMain": title_main(b["title"]),
            "titleFor": title_for_self(who),
            "context": invite_context(b["coach"], who, f"{len(series)} lessons · from {series_from}"),
            "inviteRef": series[0]["id"],
            "inviteRefs": [b["id"] for b in series],
            "people": [{"playerId": b["playerId"], "name": b["playerName"] or ""}] if b["playerId"] else [],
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
    who = T["you"] if b["self"] else first_name(b["playerName"])
    day = when(b["startsAt"], b["timezone"])
    return {
        "id": f"invite:{b['id']}",
        "kind": "invite",
        "badge": True,
        "path": path,
        "person": person(b["coach"], b["coachPhoto"]),
        "r6": {
            "title": invite_title(b["title"], who),
            "titleMain": title_main(b["title"]),
            "titleFor": title_for_self(who),
            "context": invite_context(b["coach"], who, f"{day} · {b['locationName']}" if b["locationName"] else day),
            "inviteRef": b["id"],
            "days": [day_parts(b["startsAt"], b["timezone"], False)],
            "amount": {"text": format_money(b["priceCents"]), "cents": b["priceCents"]} if b["priceCents"] else None,
            "people": [{"playerId": b["playerId"], "name": b["playerName"] or ""}] if b["playerId"] else [],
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
            "dueAt": r["offerUntil"],
            "overdue": overdue_before(r["offerUntil"], None if r["letInLate"] else r["startsAt"]),
            "timeZone": r["timezone"],
            "days": [day_parts(r["startsAt"], r["timezone"], False)] if r["startsAt"] else [],
            "sessionKind": "camp",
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
    path = f"/e/{r['eventId']}?option={r['optionId']}"
    who = T["you"] if r["self"] else first_name(r["playerName"])
    opened = f"A spot opened in {r['title']}" if r["waited"] else f"{r['coach']} invited you to {r['title']}"
    text_value = f"{opened}." if r["self"] else f"{opened} for {who}."
    span = f"{short_time(r['startsAt'], r['timezone'])}\u2013{short_time(r['endsAt'], r['timezone'])}" if r["startsAt"] and r["endsAt"] else ""
    rest = f"{span} · {r['place']}" if span and r["place"] else span or r["place"] or ""
    return {
        "id": f"event_invite:{r['id']}",
        "kind": "event_invite",
        "badge": True,
        "path": path,
        "person": person(r["coach"], r["coachPhoto"]),
        "r6": {
            "title": invite_title(r["title"], who),
            "titleMain": title_main(r["title"]),
            "titleFor": None if r["self"] else f"for {first_name(r['playerName'])}",
            "context": " · ".join(part for part in (f"A spot opened for {who}", rest) if part) if r["waited"] else invite_context(r["coach"], who, rest),
            "inviteRef": r["id"],
            "eventTitle": r["title"],
            "days": [day_parts(r["startsAt"], r["timezone"], False)] if r["startsAt"] else [],
            "sessionKind": "camp",
            "amount": {"text": format_money(r["priceCents"]), "cents": r["priceCents"]} if r["priceCents"] else None,
            "dueAt": r["offerUntil"],
            "overdue": overdue_before(r["offerUntil"], None if r["letInLate"] else r["startsAt"]),
        },
        "text": text_value,
        "actions": [
            open_("signup", "Sign up", path),
            run(
                "decline",
                T["decline"],
                "events.declineInvite",
                {"registrationId": r["id"]},
                "secondary",
                {"text": T["declineInvite"], "confirmLabel": T["decline"]},
            ),
        ],
    }


def pay_card(item: ToPayItem, pay_ctx: PayCtx) -> TodoCardX:
    solo = pay_ctx.solo
    generic = pay_ctx.generic
    days = pay_ctx.days
    photos = pay_ctx.photos
    key = item["bookingId"] or item["registrationId"] or ""
    coach = text.trim(item["coachName"])
    day = days.get(key)
    base = (T["payFeeTo"] if coach else T["payFee"]) if item["feeKind"] else (T["payTo"] if coach else T["pay"])
    what = pay_what(item, solo.get(key), (item["bookingId"] or "") in generic)
    setup = item["held"] and item["cardSetup"]
    head = (
        f"{item['whenText']} · {what} · {item['dueText']}"
        if setup
        else fill_pay(
            base,
            {
                "coach": coach,
                "fee": T["noShowFee"] if item["feeKind"] == "no_show" else T["lateFee"],
                "amount": item["amountText"],
                "what": fill_pay(T["payOn"], {"what": what, "date": day}) if day else what,
            },
        )
    )
    return {
        "id": f"pay:{item['bookingId'] or item['registrationId']}",
        "kind": "pay",
        "badge": True,
        "path": item["link"],
        "r6": {
            "title": fill(TODO_THREAD_COPY["pay"], what=what),
            "titleMain": title_main(item["title"]),
            "titleFor": f"for {item['whose']}" if item["whose"] else None,
            "context": " · ".join(
                p
                for p in [
                    first_name(coach) if coach else None,
                    None if setup else f"{item['amountText']} due",
                    day,
                    T["cardFailed"] if item["cardFailed"] else None,
                ]
                if p
            ),
            "dueAt": item["dueAt"],
            "held": item["held"],
            "timeZone": item["timeZone"],
            "amount": {"text": "" if setup else item["amountText"], "cents": item["amountCents"]},
            "payee": {"name": item["coachName"], "photoUrl": photos.get(key)} if item["coachName"] else None,
            "days": pay_ctx.day_parts.get(key, []),
            "sessionKind": pay_ctx.kinds.get(key),
        },
        "text": head,
        "person": person(item["coachName"], photos.get(item["bookingId"] or item["registrationId"] or "")),
        "detail": " · ".join(p for p in [T["cardFailed"] if item["cardFailed"] else None, item["note"]] if p) or None,
        "actions": pay_items.pay_actions(item),
    }


async def player_cards(db: Db, actor: Actor) -> list[TodoCardX]:
    cards: list[TodoCardX] = []
    mine = await db.query(repo.MINE, [actor["userId"], clock.business_now()])
    moved_ids = [b["id"] for b in mine if b["moved"]]
    answered = await move_items.answered_moved_ids(db, actor, moved_ids)
    now_cards = await move_items.move_now_cards(db, actor, [bid for bid in moved_ids if bid not in answered])
    move_groups: dict[str, list[TodoBooking]] = {}
    for b in mine:
        if not b["moved"] or b["id"] in answered:
            continue
        change = now_cards.get(b["id"])
        key = change["changeId"] if change else f"booking:{b['id']}"
        move_groups.setdefault(key, []).append(b)
    move_seen: set[str] = set()

    invites_by_series: dict[str, list[TodoBooking]] = {}
    for b in mine:
        if b["status"] == "invited" and b["playerId"]:
            invites_by_series.setdefault(series_key(b["offeringId"], b["playerId"]), []).append(b)
    for b in mine:
        path = f"/b/{b['id']}"
        series = invites_by_series.get(series_key(b["offeringId"], b["playerId"]), []) if b["status"] == "invited" and b["playerId"] else []
        if len(series) > 1:
            if series[0]["id"] != b["id"]:
                continue
            cards.append(series_invite_card(b, series, path))
        elif b["status"] == "invited":
            cards.append(invite_card(b, path))
        elif b["status"] == "offered":
            cards.append(offer_card(b, path))
        elif b["moved"] and b["id"] not in answered:
            change = now_cards.get(b["id"])
            key = change["changeId"] if change else f"booking:{b['id']}"
            if key in move_seen:
                continue
            move_seen.add(key)
            waiting = [m for m in move_groups[key] if not change or not m["playerId"] or m["playerId"] in still_to_ok(change)]
            if waiting:
                cards.append(moved_card(waiting[0], f"/b/{waiting[0]['id']}", change, waiting))
    for found in (await move_items.camp_move_now(db, actor)).values():
        cards.append(camp_moved_card(found["change"], found["kids"]))
    for r in await db.query(repo.OFFERED_SIGNUPS, [actor["userId"]]):
        cards.append(signup_offer_card(r))
    for r in await db.query(repo.INVITED_SIGNUPS, [actor["userId"]]):
        cards.append(signup_invite_card(r))
    paid = await to_pay_read(db, actor["userId"])
    to_pay = paid.get("toPay")
    solo = paid.get("solo") or {}
    reg_members = paid.get("regMembers") or {}
    owed = [item for item in (to_pay["items"] if to_pay else []) if not item["waiting"] and not item["reported"] and not item["scheduled"]]
    generic = await generic_titles(db, [i["bookingId"] for i in owed if i["bookingId"]])
    photos = await coach_photos(db, [i["bookingId"] for i in owed if i["bookingId"]], [i["registrationId"] for i in owed if i["registrationId"]])
    members = {i["registrationId"]: reg_members.get(i["registrationId"]) or [i["registrationId"]] for i in owed if i["registrationId"]}
    days = await pay_days(
        db,
        [i["bookingId"] for i in owed if i["bookingId"]],
        members,
    )
    day_parts, kinds = await pay_day_parts(
        db,
        [i["bookingId"] for i in owed if i["bookingId"]],
        members,
    )
    pay_ctx = PayCtx(solo=solo, generic=generic, days=days, day_parts=day_parts, kinds=kinds, photos=photos)
    for item in owed:
        cards.append(pay_card(item, pay_ctx))
    cards.extend(await move_items.move_request_cards(db, actor))
    requests = await db.query(repo.PLAYER_REQUESTS, [actor["userId"], clock.business_now()])
    cards.extend(await join_items.join_review_cards(db, actor, requests))
    cards.extend(await lesson_items.lesson_cards(db, actor))
    await invite_items.attach_invite_facts(db, actor, cards)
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


async def todo_list(db: Db, actor: Actor, at: datetime | None = None, include_done: bool = False) -> TodoList:
    cards = [shown(card) for card in await todo_cards(db, actor, at) if not is_overdue(card)]
    if include_done:
        open_ids = {c["id"] for c in cards}
        rows = await move_rows_now(db, actor, await db.query(thread_repo.DONE_ITEMS, [actor["userId"], 30, 50 + len(open_ids)]))
        for r in [r for r in rows if r["id"] not in open_ids][:50]:
            done_card: TodoCard = {
                "id": r["id"],
                "kind": r["kind"],
                "text": r["outcome"] or r["title"],
                "badge": False,
                "actions": [],
                "path": r["path"],
                "person": None,
            }
            done_card["detail"] = r["title"]
            cards.append(done_card)
    return {"badge": len([c for c in cards if c["badge"]]), "cards": cards}
