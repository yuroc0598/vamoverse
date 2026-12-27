from __future__ import annotations

import re
from typing import Any

from app.core.db import Db, maybe_one
from app.domains.bookings.repo import move_requests as moves_repo
from app.domains.chat.repo import moves as repo
from app.domains.chat.service.class_mode import ensure_series_chat, offering_chat_row
from app.domains.chat.service.moves_answers import (
    _answer_booking,
    _answer_detail,
    _answer_item,
    _answer_lines,
    _answer_word,
    _answer_word_self,
    _contexts,
    _items,
    _occurrence,
    _place,
    _players,
)
from app.domains.chat.service.threads import direct_thread, event_thread, is_repeating_offering, name_of, offering_thread, session_thread
from app.domains.chat.service.updates import post_update
from app.domains.chat.types import PostUpdateInput
from app.shared import time_display
from app.shared.names import first_name
from app.shared.types import ChatUpdateActor
from app.shared.wording import CANCEL_REASON_LABELS


def _is_answer(answer: str) -> bool:
    return answer not in ("pending", "told")


def _actor(asked_by: str) -> ChatUpdateActor:
    return "family" if asked_by == "player" else "coach"


def _day(starts: Any, ends: Any, tz: str) -> str:
    return _occurrence(starts, ends, tz).split(" · ")[0]


def _range(starts: Any, ends: Any, tz: str) -> str:
    full = _occurrence(starts, ends, tz)
    parts = full.split(" · ")
    return parts[1] if len(parts) == 2 else full


def _short_title(title: str) -> str:
    return re.sub(r" \([^()]*\)$", "", title)


async def _offering_of(t: Db, session_ids: list[str]) -> str | None:
    rows = await t.query(repo.SESSION_OFFERINGS, [[sid for sid in session_ids if sid]]) if any(session_ids) else []
    return rows[0]["offering_id"] if rows else None


async def _when(t: Db, session_id: str | None) -> str | None:
    if not session_id:
        return None
    rows = await t.query(repo.DATE_WHEN, [session_id])
    if not rows:
        return None
    return time_display.format_date_time(rows[0]["starts"], rows[0]["timezone"], {"minute": None})


def _tail(first: Any, others: list[Any], tz: str, courts: dict[str, str], session: Any | None) -> str:
    old_s, old_e, new_s, new_e = first["oldStartsAt"], first["oldEndsAt"], first["newStartsAt"], first["newEndsAt"]
    new_place = _place(first, courts, session, True)
    place_changed = bool(new_place) and new_place != _place(first, courts, session, False)
    time_same = bool(old_s and new_s) and old_s == new_s and (old_e or None) == (new_e or None)
    if place_changed and (time_same or not (old_s and new_s)):
        tail = f"to {new_place}"
    elif old_s and new_s:
        if _day(new_s, new_e, tz) != _day(old_s, old_e, tz):
            tail = f"from {_occurrence(old_s, old_e, tz)} to {_occurrence(new_s, new_e, tz)}"
        else:
            tail = f"from {_range(old_s, old_e, tz)} to {_range(new_s, new_e, tz)} on {_day(old_s, old_e, tz)}"
        if place_changed and new_place:
            tail += f" at {new_place}"
    elif place_changed and new_place:
        tail = f"to {new_place}"
    else:
        tail = "to the new time"
    if others:
        days = [_day(d["newStartsAt"] or d["oldStartsAt"], d["newEndsAt"] or d["oldEndsAt"], tz) for d in others]
        tail += f" and make the same change on {_multi_days(days)}"
    return tail


def _multi_days(days: list[str]) -> str:
    if len(days) == 1:
        return days[0]
    if len(days) >= 5:
        return f"{len(days)} more dates, {days[0].split(', ', 1)[-1]} to {days[-1].split(', ', 1)[-1]}"
    return f"{', '.join(days[:-1])} and {days[-1]}"


def _ask_params(change: Any, asker: str, verb: str, item: str, item_self: str, tail: str, kids: list[tuple[str, str]]) -> dict[str, str]:
    params: dict[str, str] = {"asker": asker, "verb": verb, "item": item, "itemSelf": item_self, "tail": tail, "askerId": change["askedByUserId"]}
    for index, (name, player_id) in enumerate(kids):
        params[f"kid{'ABC'[index]}"] = name
        params[f"kid{'ABC'[index]}Id"] = player_id
    detail = _move_detail(change)
    if detail:
        params["detail"] = detail
    return params


def _move_detail(change: Any) -> str | None:
    label = CANCEL_REASON_LABELS.get(change.get("reasonKey") or "")
    if not label:
        return None
    note = (change.get("note") or "").strip()
    return f"{label} · {note}" if note else label


async def _asked(t: Db, ctx: dict[str, Any], private: bool) -> list[str]:
    chats: list[str] = []
    change, families, answers, dates = ctx["change"], ctx["families"], ctx["answers"], ctx["dates"]
    sessions, events, courts, players = ctx["sessions"], ctx["events"], ctx["courts"], ctx["players"]
    asker, verb = ctx["asker"], ctx["verb"]
    if not dates:
        return chats
    first = dates[0]
    session = sessions.get(first["sessionId"]) if first["sessionId"] else None
    event = events.get(first["dayId"]) if first["dayId"] else None
    tz = (session or event or {"timezone": "America/Los_Angeles"})["timezone"]
    title = (session or event or {"title": "the lesson"})["title"]
    tail = _tail(first, dates[1:], tz, courts, session or event)
    if private:
        noun = _short_title(title) if change["kind"] == "class" else ("hitting session" if session and session["kind"] == "hitting" else "private lesson")
        for family in families:
            item, item_self, kids = _items(players, answers, family, noun, False, change["askedByUserId"] == family)
            thread_id = await direct_thread(t, change["providerId"], family)
            if thread_id is None:
                continue
            payload: PostUpdateInput = {
                "kind": "change_request",
                "eventKey": f"change_request:{change['id']}:{'moved' if verb == 'moved' else 'ask'}",
                "actor": _actor(change["askedBy"]),
                "target": {"direct": {"providerId": change["providerId"], "familyUserId": family}},
                "params": _ask_params(change, asker, verb, item, item_self, tail, kids),
                "subject": {"type": "change", "id": change["id"]},
            }
            await post_update(t, payload)
            chats.append(thread_id)
        return chats
    for thread_id in await _group_threads(t, change, dates, events, sessions):
        payload: PostUpdateInput = {
            "kind": "change_request",
            "eventKey": f"change_request:{change['id']}:{'moved' if verb == 'moved' else 'ask'}",
            "actor": _actor(change["askedBy"]),
            "target": {"conversationId": thread_id},
            "recipients": families,
            "params": _ask_params(change, asker, verb, title, title, tail, []),
            "subject": {"type": "change", "id": change["id"]},
        }
        await post_update(t, payload)
        chats.append(thread_id)
    return chats


async def _group_threads(t: Db, change: Any, dates: list[Any], events: dict[str, Any], sessions: dict[str, Any]) -> list[str]:
    threads: list[str] = []
    offering = await _offering_of(t, [d["sessionId"] for d in dates])
    if offering:
        moved = [sessions[key] for key in dict.fromkeys(d["sessionId"] for d in dates if d["sessionId"]) if key in sessions]
        if not await is_repeating_offering(t, offering):
            threads.append(await offering_thread(t, change["providerId"], offering))
        elif len(moved) == 1 and moved[0]["chatMode"] == "dates":
            threads.append(await session_thread(t, moved[0]))
        else:
            threads.append(await ensure_series_chat(t, await offering_chat_row(t, offering)))
    for day_id in dict.fromkeys(d["dayId"] for d in dates if d["dayId"]):
        if day_id in events:
            threads.append(await event_thread(t, events[day_id]["event"]))
    return threads


async def _answered(t: Db, change: dict[str, Any], family: str, answers: list[dict[str, Any]]) -> list[str]:
    names = {pid: info["name"] for pid, info in (await _players(t, [a["playerId"] for a in answers])).items()}
    mine = [a for a in answers if a["familyUserId"] == family and _is_answer(a["answer"])]
    stamped = re.sub(r"[^A-Za-z0-9_.-]", "", str(max(a["answeredAt"] for a in mine)))
    transition = re.sub(r"[^A-Za-z0-9_.-]", "", f"{family[-8:]}.{stamped}")
    who = first_name(await name_of(t, family))
    answer, answer_self, booking_id, session_id = await _answer_lines(t, change, answers, family, mine, names)
    thread_id = await direct_thread(t, change["providerId"], family)
    if thread_id is None:
        return []
    params: dict[str, str] = {"who": who, "answer": answer, "answerSelf": answer_self, "whoId": family}
    if booking_id:
        params["bookingId"] = booking_id
        if session_id:
            params["sessionId"] = session_id
    payload: PostUpdateInput = {
        "kind": "change_answer",
        "eventKey": f"change_answer:{change['id']}:{transition}",
        "actor": "family",
        "target": {"direct": {"providerId": change["providerId"], "familyUserId": family}},
        "params": params,
        "subject": {"type": "change", "id": change["id"]},
    }
    await post_update(t, payload)
    return [thread_id]


async def _kept(t: Db, change: dict[str, Any], families: list[str], asker: str, when: str | None) -> list[str]:
    chats: list[str] = []
    for family in families:
        thread_id = await direct_thread(t, change["providerId"], family)
        if thread_id is None:
            continue
        kept = f"kept {when}. Nothing changes" if when else "took it back"
        payload: PostUpdateInput = {
            "kind": "change_answer",
            "eventKey": f"change_answer:{change['id']}:kept",
            "actor": _actor(change["askedBy"]),
            "target": {"direct": {"providerId": change["providerId"], "familyUserId": family}},
            "params": {"who": asker, "answer": kept, "answerSelf": kept, "whoId": change["askedByUserId"]},
            "subject": {"type": "change", "id": change["id"]},
        }
        await post_update(t, payload)
        chats.append(thread_id)
    return chats


async def _coach_answered(t: Db, change: dict[str, Any], family: str) -> list[str]:
    provider = await maybe_one(t, repo.PROVIDER_USER, [change["providerId"]])
    coach_user = provider["user_id"] if provider else change["askedByUserId"]
    who = first_name(await name_of(t, coach_user))
    dates = await t.query(moves_repo.DATES_OF, [change["id"]])
    sessions, _events, courts = await _contexts(t, dates)
    first = dates[0] if dates else None
    session = sessions.get(first["sessionId"]) if first and first["sessionId"] else None
    tz = (session or {"timezone": "America/Los_Angeles"})["timezone"]
    title = (session or {"title": "the lesson"})["title"]
    answers = await t.query(moves_repo.ANSWERS_OF, [change["id"]])
    item, item_self = await _answer_item(t, change, answers, family, title, session)
    kind_word, when_text = _answer_detail(first, session, courts, tz)
    pending = "" if change["state"] in ("applied", "ended") else ". Waiting for others"
    word = _answer_word(change["coachAnswer"])
    word_self = _answer_word_self(change["coachAnswer"])
    if change["coachAnswer"] == "no" and first and first["oldStartsAt"]:
        answer = answer_self = f"kept {_occurrence(first['oldStartsAt'], first['oldEndsAt'], tz)}. Nothing changes"
    elif change["coachAnswer"] == "yes" and kind_word:
        answer = f"{word} the new {kind_word} for {item}: {when_text}{pending}"
        answer_self = f"{word_self} the new {kind_word} for {item_self}: {when_text}{pending}"
    else:
        tail = pending or {"applied": ". The new time is set", "ended": ". The request is over"}.get(change["state"], "")
        answer = f"{word}{tail}"
        answer_self = f"{word_self}{tail}"
    booking_id, booking_session = await _answer_booking(t, first, family)
    thread_id = await direct_thread(t, change["providerId"], family)
    if thread_id is None:
        return []
    params: dict[str, str] = {"who": who, "answer": answer, "answerSelf": answer_self, "whoId": coach_user}
    if booking_id:
        params["bookingId"] = booking_id
        if booking_session:
            params["sessionId"] = booking_session
    payload: PostUpdateInput = {
        "kind": "change_answer",
        "eventKey": f"change_answer:{change['id']}:coach",
        "actor": "coach",
        "target": {"direct": {"providerId": change["providerId"], "familyUserId": family}},
        "params": params,
        "subject": {"type": "change", "id": change["id"]},
    }
    await post_update(t, payload)
    return [thread_id]


async def _expired(t: Db, change: dict[str, Any], families: list[str], dates: list[Any], sessions: dict[str, Any], events: dict[str, Any]) -> list[str]:
    chats: list[str] = []
    first = dates[0] if dates else None
    when = None
    if first and first["oldStartsAt"]:
        session = sessions.get(first["sessionId"]) if first["sessionId"] else None
        event = events.get(first["dayId"]) if first["dayId"] else None
        tz = (session or event or {"timezone": "America/Los_Angeles"})["timezone"]
        when = _occurrence(first["oldStartsAt"], first["oldEndsAt"], tz)
    text = f"No answer in time. It stays at {when}." if when else "No answer in time. It stays as it was."
    for family in families:
        thread_id = await direct_thread(t, change["providerId"], family)
        if thread_id is None:
            continue
        payload: PostUpdateInput = {
            "kind": "change_ended",
            "eventKey": f"change_ended:{change['id']}:expired",
            "actor": "coach",
            "target": {"direct": {"providerId": change["providerId"], "familyUserId": family}},
            "params": {"text": text},
            "subject": {"type": "change", "id": change["id"]},
        }
        await post_update(t, payload)
        chats.append(thread_id)
    return chats


async def post_change(t: Db, change_id: str) -> dict[str, list[str]]:
    change: Any = await maybe_one(t, moves_repo.GET_CHANGE, [change_id])
    if change is None:
        return {"chats": []}
    dates = await t.query(moves_repo.DATES_OF, [change_id])
    answers = await t.query(moves_repo.ANSWERS_OF, [change_id])
    if change["askedBy"] == "coach":
        answers = [a for a in answers if a["familyUserId"] != change["askedByUserId"]]
    families = list(dict.fromkeys(a["familyUserId"] for a in answers if a["familyUserId"]))
    asker = first_name(await name_of(t, change["askedByUserId"]))
    sessions, events, courts = await _contexts(t, dates)
    players = await _players(t, list({a["playerId"] for a in answers}))
    ctx: dict[str, Any] = {
        "change": change,
        "families": families,
        "answers": answers,
        "asker": asker,
        "dates": dates,
        "sessions": sessions,
        "events": events,
        "courts": courts,
        "players": players,
        "verb": "asked to move",
    }
    if change["state"] == "open":
        fresh = [a for a in answers if _is_answer(a["answer"])]
        if not fresh:
            if change["kind"] == "one_on_one" and change["coachAnswer"] and change["coachAnswer"] != "pending" and families:
                return {"chats": await _coach_answered(t, change, families[0])}
            if any(a["answer"] == "told" for a in answers):
                return {"chats": []}
            chats = await _asked(t, ctx, True)
            if change["kind"] == "class":
                chats += await _asked(t, ctx, False)
            return {"chats": chats}
        latest = max(fresh, key=lambda a: (a["answeredAt"], a["playerId"]))
        return {"chats": await _answered(t, change, latest["familyUserId"], answers)}
    if change["state"] == "applied" and change["appliedBy"] == "move_now":
        fresh = [a for a in answers if _is_answer(a["answer"])]
        if fresh:
            latest = max(fresh, key=lambda a: (a["answeredAt"], a["playerId"]))
            return {"chats": await _answered(t, change, latest["familyUserId"], answers)}
        ctx["verb"] = "moved"
        if change["kind"] == "class":
            chats = await _asked(t, ctx, False)
            if any(d["dayId"] for d in dates):
                chats += await _asked(t, ctx, True)
            return {"chats": chats}
        return {"chats": await _asked(t, ctx, True)}
    if change["state"] == "applied" and change["appliedBy"] == "answers":
        fresh = [a for a in answers if _is_answer(a["answer"])]
        if fresh:
            latest = max(fresh, key=lambda a: (a["answeredAt"], a["playerId"]))
            return {"chats": await _answered(t, change, latest["familyUserId"], answers)}
        return {"chats": []}
    if change["state"] == "ended" and change["endReason"] == "declined":
        fresh = [a for a in answers if _is_answer(a["answer"])]
        if fresh:
            latest = max(fresh, key=lambda a: (a["answeredAt"], a["playerId"]))
            return {"chats": await _answered(t, change, latest["familyUserId"], answers)}
        return {"chats": []}
    if change["state"] == "ended" and change["endReason"] == "kept":
        first_session = next((d["sessionId"] for d in dates if d["sessionId"]), None)
        return {"chats": await _kept(t, change, families, asker, await _when(t, first_session))}
    if change["state"] == "ended" and change["endReason"] == "expired":
        return {"chats": await _expired(t, change, families, dates, sessions, events)}
    return {"chats": []}
