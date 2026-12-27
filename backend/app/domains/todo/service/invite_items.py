from __future__ import annotations

from typing import Any

from app.core.db import Db
from app.domains.accounts.types import Actor
from app.domains.bookings.service.invite_facts import load_invite_facts
from app.domains.calendar.types import TodoCardX
from app.domains.todo.service.card_parts import day_parts, overdue_before
from app.shared.format import format_money

INVITE_KINDS = ("invite", "invite_series", "event_invite")


def invite_fields(invite: Any) -> dict[str, Any]:
    starts_at = invite["startsAt"]
    timezone = invite["timezone"]
    days = [{**d, "changed": False} for d in invite.get("days")] if invite.get("days") else [day_parts(starts_at, timezone, False)]
    person = invite["forPlayer"]
    return {
        "invite": invite,
        "dueAt": invite["answerBy"],
        "overdue": overdue_before(invite["answerBy"], None if invite["registrationId"] and invite["state"] == "waiting" else starts_at),
        "days": days,
        "sessionKind": invite["kind"],
        "people": [{"playerId": person["playerId"], "name": person["name"] or ""}] if person else [],
        "amount": {"text": format_money(invite["priceCents"]), "cents": invite["priceCents"]},
    }


def series_fields(invites: list[Any]) -> dict[str, Any]:
    ordered = sorted(invites, key=lambda i: i["startsAt"])
    first = ordered[0]
    person = first["forPlayer"]
    total = sum(i["priceCents"] for i in ordered)
    due = min((i["answerBy"] for i in ordered if i["answerBy"] is not None), default=None)
    return {
        "invite": first,
        "dueAt": due,
        "days": [day_parts(i["startsAt"], i["timezone"], False) for i in ordered],
        "sessionKind": first["kind"],
        "people": [{"playerId": person["playerId"], "name": person["name"] or ""}] if person else [],
        "amount": {"text": format_money(total), "cents": total},
    }


async def attach_invite_facts(db: Db, actor: Actor, cards: list[TodoCardX]) -> None:
    wanted = [c for c in cards if c["kind"] in INVITE_KINDS and (c.get("r6") or {}).get("inviteRef")]
    if not wanted:
        return
    refs: list[str] = []
    for card in wanted:
        refs.extend((card["r6"] or {}).get("inviteRefs") or [card["r6"]["inviteRef"]])
    facts = await load_invite_facts(db, actor["userId"], refs)
    for card in wanted:
        r6 = card.get("r6") or {}
        if card["kind"] == "invite_series" and r6.get("inviteRefs"):
            found = [facts[i] for i in r6["inviteRefs"] if i in facts]
            if found:
                r6.update(series_fields(found))
            continue
        found_one = facts.get(r6["inviteRef"])
        if found_one is not None:
            r6.update(invite_fields(found_one))
