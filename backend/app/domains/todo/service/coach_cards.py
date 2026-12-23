import re
from datetime import datetime
from typing import cast

from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.service.roster import admit_texts
from app.domains.bookings.types import RosterRow
from app.domains.calendar.types import TodoCardX
from app.domains.payments.service.claim_checks import open_claim_checks
from app.domains.payments.service.claims_list import read_claims
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.types import ClaimCheckRow
from app.domains.schedule.service.sessions import get_session
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.service.card_parts import T, claim_date, open_, pay_days, payer_photo_of, payer_photos, person, run, when
from app.domains.todo.types import ClaimTarget, PayerArt, TodoClaimRow, TodoEndedSession, TodoJoinRequest, TodoWaitlisted
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.wording import PAY_METHOD_LABELS, TODO_COPY, TODO_THREAD_COPY


def check_card(c: ClaimCheckRow, payer_photo: dict[str, PayerArt]) -> TodoCardX:
    return {
        "id": f"check:{c['id']}",
        "kind": "claim_check",
        "badge": True,
        "path": "/money",
        "text": c["text"],
        "person": person(c["payerName"], payer_photo_of(payer_photo, [c["bookingId"], c["registrationId"]])),
        "r6": {"title": fill(TODO_THREAD_COPY["check"], payer=c["payerName"] or ""), "context": c["text"]},
        "actions": [run("yes", T["gotIt"], "money.claimAnswer", {"checkId": c["id"], "got": True})],
    }


def claim_target(c: TodoClaimRow) -> ClaimTarget:
    if c["orderId"]:
        return ClaimTarget(cmd="orders", input={"orderId": c["orderId"]})
    if c["bookingId"]:
        return ClaimTarget(cmd="bookings", input={"bookingId": c["bookingId"]})
    assert c["registrationId"] is not None
    return ClaimTarget(cmd="events", input={"registrationId": c["registrationId"]})


async def claim_card(db: Db, actor: Actor, c: TodoClaimRow, claim_days: dict[str, str], payer_photo: dict[str, PayerArt]) -> TodoCardX:
    target = claim_target(c)
    groups = (await pending_groups(db, actor, {"bookingIds": c["bookingIds"], "registrationIds": c["registrationIds"]}, early=True))["groups"]
    group = next(
        (
            g
            for g in groups
            if g["status"]["side"] == "receive"
            and (
                (g["status"]["scope"] == "order" and g["status"]["ref"] == c["orderId"])
                if c["orderId"]
                else g["status"]["ref"] == (c["bookingId"] or c["registrationId"])
            )
        ),
        None,
    )
    remind = next((a for a in group["actions"] if a["key"] == "remind"), None) if group else None
    if not remind and (c["bookingIds"] or c["registrationIds"]):
        reminded = await maybe_one(db, repo.REMINDER_SENT, [c["bookingIds"], c["registrationIds"]]) is not None
    else:
        reminded = False
    claim_title = c["title"]
    method_label = (PAY_METHOD_LABELS.get(c["sentMethod"]) if c["sentMethod"] else None) or c["sentMethod"]
    text_value = fill(
        TODO_COPY["claimAsk"],
        payer=c["payerLabel"],
        amount=format_money(c["amountCents"]),
        method=method_label,
        whose="" if c["payerIsPlayer"] else f"{first_name(c['playerName'])}’s ",
        title=claim_title.split(" · ")[0],
    )
    lesson_date = claim_date(claim_days, c["bookingIds"], c["registrationIds"])
    dated_text = re.sub(r"\.\Z", f" on {lesson_date}.", text_value) if lesson_date else text_value
    whose_prefix = "" if c["payerIsPlayer"] else f"{first_name(c['playerName'])}’s "
    date_suffix = f" · {lesson_date}" if lesson_date else ""
    return {
        "id": f"claim:{c['orderId'] or c['bookingId'] or c['registrationId']}",
        "kind": "claim",
        "badge": True,
        "path": "/money",
        "text": dated_text,
        "r6": {
            "title": fill(
                TODO_THREAD_COPY["claim"],
                payer=first_name(c["payerLabel"]),
                amount=format_money(c["amountCents"]),
                method=method_label,
            ),
            "context": f"{whose_prefix}{claim_title.split(' · ')[0]}{date_suffix}",
            "pending": fill(TODO_THREAD_COPY["pendingReminder"], name=first_name(c["payerLabel"])) if reminded else None,
        },
        "person": person(c["payerLabel"], payer_photo_of(payer_photo, [*c["bookingIds"], *c["registrationIds"]])),
        "actions": [
            run("yes", T["gotIt"], f"{target.cmd}.markPaid", {**target.input, "method": c["markPaidMethod"]}),
            *([run("remind", T["remind"], "money.remind", remind["request"]["body"], "secondary")] if remind else []),
        ],
    }


def request_card(r: TodoJoinRequest) -> TodoCardX:
    return {
        "id": f"request:{r['id']}",
        "kind": "join_request",
        "badge": True,
        "path": f"/sessions/{r['sessionId']}",
        "person": person(r["playerName"], r["photoUrl"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["request"], name=r["playerName"], title=r["title"]),
            "context": when(r["startsAt"], r["timezone"]),
        },
        "text": fill(T["request"], name=r["playerName"], title=r["title"], when=when(r["startsAt"], r["timezone"])),
        "actions": [
            run("approve", T["letIn"], "bookings.approve", {"bookingId": r["id"]}),
            run(
                "decline",
                T["decline"],
                "bookings.decline",
                {"bookingId": r["id"]},
                "secondary",
                {"text": fill(T["declineRequest"], name=first_name(r["playerName"])), "confirmLabel": T["decline"]},
            ),
            *([run("message", T["message"], "messages.start", {"bookingId": r["id"]}, "secondary")] if r["messageableKind"] else []),
        ],
    }


async def waiting_card(db: Db, w: TodoWaitlisted) -> TodoCardX | None:
    session = await get_session(db, w["sessionId"])
    if not session:
        return None
    admit_confirm = admit_texts(cast(RosterRow, w), session)["admitConfirm"]
    return {
        "id": f"waiting:{w['id']}",
        "kind": "waiting",
        "badge": True,
        "path": f"/sessions/{w['sessionId']}",
        "person": person(w["playerName"], w["photoUrl"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["waiting"], name=w["playerName"], title=session["title"]),
            "context": when(session["startsAt"], session["timezone"]),
        },
        "text": fill(T["waiting"], name=w["playerName"], title=session["title"], when=when(session["startsAt"], session["timezone"])),
        "actions": [
            run(
                "admit",
                T["letIn"],
                "bookings.admit",
                {"bookingId": w["id"]},
                "primary",
                {"text": admit_confirm, "confirmLabel": T["letIn"]} if admit_confirm else None,
            )
        ],
    }


def ended_card(s: TodoEndedSession) -> TodoCardX:
    return {
        "id": f"attendance:{s['id']}",
        "kind": "attendance",
        "badge": True,
        "path": f"/sessions/{s['id']}",
        "person": None,
        "r6": {"title": fill(TODO_THREAD_COPY["attendance"], title=s["title"]), "context": when(s["startsAt"], s["timezone"])},
        "text": fill(T["attendance"], title=s["title"]),
        "actions": [
            run("all", T["everyoneCame"], "attendance.everyoneCame", {"sessionId": s["id"]}),
            open_("mark", T["attendanceButton"], f"/sessions/{s['id']}", "secondary"),
        ],
    }


async def coach_cards(db: Db, actor: Actor, provider_id: str, at: datetime | None = None) -> list[TodoCardX]:
    cards: list[TodoCardX] = []
    checks = await open_claim_checks(db, provider_id)
    read = await read_claims(db, provider_id)
    claims = (read or {}).get("rows") or []
    claim_days = await pay_days(db, [c for claim in claims for c in claim["bookingIds"]], {rid: [rid] for claim in claims for rid in claim["registrationIds"]})
    payer_photo = await payer_photos(
        db,
        provider_id,
        [c["bookingId"] for c in checks if c["bookingId"]] + [c for claim in claims for c in claim["bookingIds"]],
        [c["registrationId"] for c in checks if c["registrationId"]] + [c for claim in claims for c in claim["registrationIds"]],
    )
    for c in checks:
        cards.append(check_card(c, payer_photo))
    for c in claims:
        cards.append(await claim_card(db, actor, c, claim_days, payer_photo))
    at_param = None if at is None else "$2"
    future_params: list[str | datetime] = [provider_id] if at is None else [provider_id, at]
    requests = await db.query(repo.requests_sql(at_param), future_params)
    for r in requests:
        cards.append(request_card(r))
    waiting = await db.query(repo.waiting_sql(at_param), future_params)
    for w in waiting:
        card = await waiting_card(db, w)
        if card:
            cards.append(card)
    ended_params: list[str | datetime] = [provider_id] if at is None else [provider_id, at]
    ended = await db.query(repo.ended_sql(at_param), ended_params)
    for s in ended:
        cards.append(ended_card(s))
    return cards
