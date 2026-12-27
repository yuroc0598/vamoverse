import re
from datetime import datetime
from typing import Any, cast
from zoneinfo import ZoneInfo

from app.core.db import Db, maybe_one
from app.core.text import fill
from app.domains.accounts.types import Actor
from app.domains.bookings.service.attendance_preview import session_attendance_many
from app.domains.bookings.service.roster import admit_texts
from app.domains.bookings.types import RosterRow
from app.domains.calendar.types import ActionConfirm, TodoCardX
from app.domains.payments.service.claim_answers import asked_question, check_back_text, recorded_text, still_open
from app.domains.payments.service.claim_checks import open_claim_checks
from app.domains.payments.service.claims_list import read_claims
from app.domains.payments.service.order_status import pending_groups
from app.domains.payments.service.order_status_logic import cancel_back_text, shown_questions
from app.domains.payments.types import ClaimCheckRow, PendingMember, StatusGroup
from app.domains.schedule.repo import sessions as session_repo
from app.domains.schedule.service.series_status import with_started
from app.domains.todo.repo import todo_completion as complete_repo
from app.domains.todo.repo import todo_list as repo
from app.domains.todo.service.card_parts import (
    SESSION_KIND,
    T,
    civil_day,
    claim_date,
    claim_days_text,
    claim_kid_names,
    day_parts,
    open_,
    pay_day_parts,
    pay_days,
    payer_photo_of,
    payer_photos,
    person,
    run,
    span_range,
    what_text,
    when,
)
from app.domains.todo.service.join_items import join_actions, read_coach_joins
from app.domains.todo.service.move_items import move_ask_cards
from app.domains.todo.types import ClaimTarget, PayerArt, TodoClaimRow, TodoEndedSession, TodoJoinRequest, TodoWaitlisted
from app.shared.format import format_money
from app.shared.format_groups import name_list
from app.shared.names import first_name
from app.shared.wording import CLAIMS_COPY, GOT_IT_COPY, PAY_METHOD_LABELS, TODO_COPY, TODO_THREAD_COPY


def got_it_confirm(amount_cents: int, person_name: str, method_label: str | None, title: str, back: str = "") -> ActionConfirm:
    by = fill(GOT_IT_COPY["by"], method=method_label) if method_label else ""
    return {
        "text": fill(GOT_IT_COPY["received"], amount=format_money(amount_cents), person=first_name(person_name), by=by, title=title) + back,
        "confirmLabel": GOT_IT_COPY["markReceived"],
    }


async def check_card(db: Db, c: ClaimCheckRow, payer_photo: dict[str, PayerArt]) -> TodoCardX:
    [found] = await db.query(complete_repo.CHECK_BY_ID, [c["id"]])
    row = still_open(found)
    shown = [asked_question(row)]
    confirm = got_it_confirm(
        row["claimCents"] or 0,
        row["payerName"] or "",
        PAY_METHOD_LABELS[row["method"]],
        what_text(row["title"], row["startsAt"], row["timezone"], row["playerName"], row["payerName"]),
        recorded_text(row["claimCents"], [row]) + check_back_text(row),
    )
    target_id = c["bookingId"] or c["registrationId"] or ""
    parts, kinds = await pay_day_parts(db, [target_id] if c["bookingId"] else [], {target_id: [target_id]} if c["registrationId"] else {})
    return {
        "id": f"check:{c['id']}",
        "kind": "claim_check",
        "badge": True,
        "path": "/money",
        "text": c["text"],
        "person": person(c["payerName"], payer_photo_of(payer_photo, [c["bookingId"], c["registrationId"]])),
        "r6": {
            "title": fill(TODO_THREAD_COPY["check"], payer=c["payerName"] or ""),
            "context": c["text"],
            "days": parts.get(target_id, []),
            "sessionKind": kinds.get(target_id),
        },
        "actions": [
            run("yes", T["gotIt"], "money.claimAnswer", {"checkId": c["id"], "got": True, "shown": shown}, confirm=confirm),
            run("no", CLAIMS_COPY["no"], "money.claimAnswer", {"checkId": c["id"], "got": False, "shown": shown}, "secondary"),
        ],
    }


def claim_target(c: TodoClaimRow) -> ClaimTarget:
    if c["orderId"]:
        return ClaimTarget(cmd="orders", input={"orderId": c["orderId"]})
    if c["bookingId"]:
        return ClaimTarget(cmd="bookings", input={"bookingId": c["bookingId"]})
    assert c["registrationId"] is not None
    return ClaimTarget(cmd="events", input={"registrationId": c["registrationId"]})


def _reported(groups: list[StatusGroup], c: TodoClaimRow) -> list[PendingMember]:
    mine = {*c["bookingIds"], *c["registrationIds"]}
    return [m for g in groups if g["status"]["side"] == "receive" for m in g["members"] if m["id"] in mine]


async def claim_card(db: Db, actor: Actor, c: TodoClaimRow, claim_days: dict[str, str], payer_photo: dict[str, PayerArt]) -> TodoCardX:
    target = claim_target(c)
    groups = (await pending_groups(db, actor, {"bookingIds": c["bookingIds"], "registrationIds": c["registrationIds"]}, early=True))["groups"]
    reported = _reported(groups, c)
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
    kid_names = await claim_kid_names(db, c["bookingIds"], c["registrationIds"])
    whose_prefix = "" if c["payerIsPlayer"] or not kid_names else f"{name_list(kid_names)}’s "
    text_value = fill(
        TODO_COPY["claimAsk"],
        payer=c["payerLabel"],
        amount=format_money(c["amountCents"]),
        method=method_label,
        whose=whose_prefix,
        title=claim_title.split(" · ")[0],
    )
    lesson_date = await claim_days_text(db, c["bookingIds"], c["registrationIds"], claim_date(claim_days, c["bookingIds"], c["registrationIds"]))
    dated_text = re.sub(r"\.\Z", f" on {lesson_date}.", text_value) if lesson_date else text_value
    date_suffix = f" · {lesson_date}" if lesson_date else ""
    claim_parts, claim_kinds = await pay_day_parts(db, c["bookingIds"], {rid: [rid] for rid in c["registrationIds"]})
    seen_days: list[dict[str, Any]] = []
    for mid in (*c["bookingIds"], *c["registrationIds"]):
        for d in claim_parts.get(mid, []):
            if d["date"] not in {s["date"] for s in seen_days}:
                seen_days.append(d)
    claim_kind = next((claim_kinds[mid] for mid in (*c["bookingIds"], *c["registrationIds"]) if mid in claim_kinds), "lesson")
    confirm_title = claim_title.split(" · ")[0]
    if kid_names and not c["payerIsPlayer"]:
        confirm_title = f"{confirm_title} ({name_list(kid_names)})"
    if lesson_date:
        confirm_title = f"{confirm_title}, {lesson_date}"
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
            "days": seen_days,
            "sessionKind": claim_kind,
            "amount": {"text": format_money(c["amountCents"]), "cents": c["amountCents"]},
        },
        "person": person(c["payerLabel"], payer_photo_of(payer_photo, [*c["bookingIds"], *c["registrationIds"]])),
        "actions": [
            run(
                "yes",
                T["gotIt"],
                f"{target.cmd}.markPaid",
                {**target.input, "method": c["markPaidMethod"], "seenCents": c["owedCents"], **shown_questions(reported)},
                confirm=got_it_confirm(c["amountCents"], c["payerLabel"], method_label, confirm_title, cancel_back_text(reported) or ""),
            ),
            *([run("remind", T["remind"], "money.remind", remind["request"]["body"], "secondary")] if remind else []),
        ],
    }


def request_card(r: TodoJoinRequest, join: dict[str, Any]) -> TodoCardX:
    return {
        "id": f"request:{r['id']}",
        "kind": "join_request",
        "badge": True,
        "path": f"/sessions/{r['sessionId']}",
        "person": person(r["playerName"], r["photoUrl"]),
        "r6": {
            "title": fill(TODO_THREAD_COPY["request"], name=r["playerName"], title=r["title"]),
            "context": when(r["startsAt"], r["timezone"]),
            "join": join,
            "days": [day_parts(r["startsAt"], r["timezone"], False)],
            "sessionKind": SESSION_KIND.get(r["kind"], "lesson"),
        },
        "text": fill(T["request"], name=r["playerName"], title=r["title"], when=when(r["startsAt"], r["timezone"])),
        "actions": join_actions(r["id"], join, r["playerName"], bool(r["messageableKind"])),
    }


async def waiting_card(db: Db, w: TodoWaitlisted, sessions: dict[str, Any]) -> TodoCardX | None:
    session = sessions.get(w["sessionId"])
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
            "days": [day_parts(session["startsAt"], session["timezone"], False)],
            "sessionKind": SESSION_KIND.get(session["kind"], "lesson"),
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
    day = civil_day(s["startsAt"].astimezone(ZoneInfo(s["timezone"])).date().isoformat())
    context = f"{day} · {span_range(s['startsAt'], s['endsAt'], s['timezone'])}"
    if s["place"]:
        context = f"{context} · {s['place']}"
    return {
        "id": f"attendance:{s['id']}",
        "kind": "attendance",
        "badge": True,
        "path": f"/sessions/{s['id']}",
        "person": None,
        "r6": {
            "title": fill(TODO_THREAD_COPY["attendance"], title=s["title"]),
            "context": context,
            "attendanceRef": s["id"],
            "days": [day_parts(s["startsAt"], s["timezone"], False)],
            "sessionKind": SESSION_KIND.get(s["kind"], "lesson"),
        },
        "text": fill(T["attendance"], title=s["title"]),
        "actions": [
            run("all", T["everyoneCame"], "attendance.everyoneCame", {"sessionId": s["id"]}),
            open_("mark", T["attendanceButton"], f"/sessions/{s['id']}", "secondary"),
        ],
    }


def attendance_shape(facts: Any) -> dict[str, Any]:
    return {
        "version": facts["version"],
        "players": [
            {
                "playerId": p["playerId"],
                "name": p["name"],
                "photoUrl": p["photoUrl"],
                "present": p["came"] is not False,
                "ifAbsent": {"text": p["ifAbsent"]["text"]} if p["ifAbsent"] else None,
            }
            for p in facts["players"]
        ],
    }


async def attendance_done_outcome(t: Db, actor: Actor, session_id: str) -> str | None:
    if not actor["providerId"]:
        return None
    facts = await session_attendance_many(t, actor["providerId"], [session_id])
    players = (facts.get(session_id) or {}).get("players") or []
    if not players:
        return None
    came = sum(1 for p in players if p["came"] is not False)
    if came == len(players):
        return TODO_THREAD_COPY["attendanceAll"]
    return fill(TODO_THREAD_COPY["attendanceCount"], n=str(came), m=str(len(players)))


async def attendance_synth_card(t: Db, session_id: str) -> TodoCardX | None:
    rows = await t.query(repo.ATTENDANCE_SESSION_ONE, [session_id])
    if not rows:
        return None
    return ended_card(rows[0])


async def attendance_done_rows(t: Db, actor: Actor, marked_sid: str, cards: list[TodoCardX]) -> list[tuple[TodoCardX, str]]:
    for card in cards:
        if card["kind"] == "attendance" and card["id"] == f"attendance:{marked_sid}":
            outcome = await attendance_done_outcome(t, actor, marked_sid)
            return [({**card, "text": ""}, outcome)] if outcome else []
    synth = await attendance_synth_card(t, marked_sid)
    if synth is None:
        return []
    outcome = await attendance_done_outcome(t, actor, marked_sid)
    return [({**synth, "text": ""}, outcome)] if outcome else []


async def attach_attendance(db: Db, provider_id: str, cards: list[TodoCardX]) -> None:
    wanted = [c for c in cards if c["kind"] == "attendance" and (c.get("r6") or {}).get("attendanceRef")]
    if not wanted:
        return
    facts = await session_attendance_many(db, provider_id, [c["r6"]["attendanceRef"] for c in wanted])
    for card in wanted:
        found = facts.get(card["r6"]["attendanceRef"])
        if found is not None:
            card["r6"]["attendance"] = attendance_shape(found)
            for action in card.get("actions") or []:
                if action.get("key") != "all":
                    continue
                given = action.get("input")
                if given is None:
                    continue
                given["version"] = found["version"]
                asked = action.get("request")
                if asked is not None:
                    asked["body"]["version"] = found["version"]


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
    claimed_orders = {c["orderId"] for c in claims if c["orderId"]}
    for c in checks:
        if c.get("orderId") in claimed_orders:
            continue
        cards.append(await check_card(db, c, payer_photo))
    for c in claims:
        cards.append(await claim_card(db, actor, c, claim_days, payer_photo))
    at_param = None if at is None else "$2"
    future_params: list[str | datetime] = [provider_id] if at is None else [provider_id, at]
    requests = await db.query(repo.requests_sql(at_param), future_params)
    joins = await read_coach_joins(db, [r["id"] for r in requests])
    for r in requests:
        if r["id"] in joins:
            cards.append(request_card(r, joins[r["id"]]))
    waiting = await db.query(repo.waiting_sql(at_param), future_params)
    sessions = (
        {s["id"]: with_started(s) for s in await db.query(f"{session_repo.SESSION_SELECT} WHERE s.id = ANY($1)", [[w["sessionId"] for w in waiting]])}
        if waiting
        else {}
    )
    for w in waiting:
        card = await waiting_card(db, w, sessions)
        if card:
            cards.append(card)
    ended_params: list[str | datetime] = [provider_id] if at is None else [provider_id, at]
    ended = await db.query(repo.ended_sql(at_param), ended_params)
    for s in ended:
        cards.append(ended_card(s))
    cards.extend(await move_ask_cards(db, actor, provider_id))
    await attach_attendance(db, provider_id, cards)
    return cards
