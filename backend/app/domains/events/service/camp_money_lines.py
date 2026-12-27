from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db, in_transaction, maybe_one
from app.domains.chat.service.threads import direct_thread
from app.domains.chat.service.updates import post_update
from app.domains.events.repo import camp_money_lines as repo
from app.domains.events.service.views import list_days
from app.shared.events_format import camp_days_label
from app.shared.format import format_money
from app.shared.names import first_name
from app.shared.time import format_date_time
from app.shared.wording import PAY_METHOD_LABELS

if TYPE_CHECKING:
    from app.domains.events.types import EventRow, RegistrationRow


def join_names(names: list[str]) -> str:
    if len(names) > 1:
        return ", ".join(names[:-1]) + f" and {names[-1]}"
    return names[0] if names else ""


def possessive(name: str) -> str:
    first = first_name(name)
    return f"{first}’s"


async def _frozen_starts(t: Db, reg_ids: list[str]) -> dict[str, Any]:
    rows = await t.query(repo.FROZEN_STARTS, [reg_ids])
    out: dict[str, Any] = {}
    for row in rows:
        for day_id, start in zip(row["ids"] or [], row["starts"] or [], strict=False):
            out.setdefault(day_id, start)
    return out


async def _bill_labels(t: Db, event: EventRow, regs: list[RegistrationRow], frozen: bool) -> str:
    children = join_names([first_name(r["playerName"]) for r in regs])
    days = await list_days(t, event["id"])
    wanted: set[str] | None = None
    for reg in regs:
        if reg["dayIds"]:
            wanted = (wanted or set()) | set(reg["dayIds"])
    picked = [d for d in days if d["status"] == "scheduled" and (wanted is None or d["id"] in wanted)]
    starts = await _frozen_starts(t, [r["id"] for r in regs]) if frozen else {}
    if starts:
        picked = [d for d in days if d["id"] in starts]
    billed = [starts.get(d["id"], d["startsAt"]) for d in picked]
    camp = [d["startsAt"] for d in days if d["status"] == "scheduled"]
    shared = camp_days_label(billed, camp, event["timezone"])
    labels = [shared] if shared is not None else [format_date_time(d, event["timezone"], {"weekday": None, "hour": None, "minute": None}) for d in billed]
    return f"{event['title']} ({children}), {join_names(labels)}"


async def bill_item(t: Db, event: EventRow, regs: list[RegistrationRow]) -> str:
    return await _bill_labels(t, event, regs, False)


async def bill_item_frozen(t: Db, event: EventRow, regs: list[RegistrationRow]) -> str:
    return await _bill_labels(t, event, regs, True)


async def order_regs(t: Db, event_id: str, reg: RegistrationRow) -> list[RegistrationRow]:
    from app.domains.events.repo import signups as signups_repo
    from app.domains.events.service.registration_records import get_registration
    from app.domains.payments.service.orders import order_items

    order_row = await maybe_one(t, signups_repo.REGISTRATION_ORDER_ID_SQL, [reg["id"]])
    order_id = order_row["orderId"] if order_row else None
    if not order_id:
        return [reg]
    rows = await order_items(t, {"id": order_id, "kind": "event"})  # type: ignore[typeddict-item]
    out = []
    for item in rows:
        row = await get_registration(t, item["id"])
        if row is not None and row["eventId"] == event_id:
            out.append(row)
    return out or [reg]


async def _post(t: Db, provider_id: str, payer_id: str, payload: dict[str, Any]) -> None:
    await direct_thread(t, provider_id, payer_id)
    if not in_transaction(t):
        await post_update(t, payload)  # type: ignore[typeddict-item]
        return
    await t.query("SAVEPOINT camp_money_line")
    try:
        await post_update(t, payload)  # type: ignore[typeddict-item]
        await t.query("RELEASE SAVEPOINT camp_money_line")
    except Exception:
        await t.query("ROLLBACK TO SAVEPOINT camp_money_line")
        await t.query("RELEASE SAVEPOINT camp_money_line")


async def _payer_name(t: Db, payer_id: str, fallback: str) -> str:
    row = await maybe_one(t, repo.PAYER_NAME, [payer_id])
    return row["name"] if row and row["name"] else fallback


async def post_report_line(t: Db, event: EventRow, reg: RegistrationRow, payer_id: str, cents: int, method: str, stamp_ms: int) -> None:
    regs = await order_regs(t, event["id"], reg)
    payer = await _payer_name(t, payer_id, reg["playerName"])
    await _post(
        t,
        event["creatorProviderId"],
        payer_id,
        {
            "kind": "payment_sent",
            "eventKey": f"payment_sent:{reg['id']}:{stamp_ms}",
            "actor": "family",
            "target": {"direct": {"providerId": event["creatorProviderId"], "familyUserId": payer_id}},
            "params": {
                "family": first_name(payer),
                "item": await bill_item(t, event, regs),
                "amount": format_money(cents),
                "method": PAY_METHOD_LABELS.get(method, method),
                "coach": first_name(event["creatorName"]),
            },
            "subject": {"type": "registration", "id": reg["id"]},
        },
    )


async def post_received_line(t: Db, event: EventRow, regs: list[RegistrationRow], payer_id: str, cents: int, anchor_reg_id: str, transition_id: str) -> None:
    payer = await _payer_name(t, payer_id, regs[0]["playerName"])
    await _post(
        t,
        event["creatorProviderId"],
        payer_id,
        {
            "kind": "payment_received",
            "eventKey": f"payment_received:{anchor_reg_id}:{transition_id}",
            "actor": "coach",
            "target": {"direct": {"providerId": event["creatorProviderId"], "familyUserId": payer_id}},
            "params": {
                "family": first_name(payer),
                "item": await bill_item_frozen(t, event, regs),
                "amount": format_money(cents),
                "coach": first_name(event["creatorName"]),
            },
            "subject": {"type": "registration", "id": anchor_reg_id},
        },
    )


async def post_refund_lines(t: Db, event: EventRow, reg: RegistrationRow, payer_id: str, dues: list[dict[str, Any]]) -> None:
    payer = await _payer_name(t, payer_id, reg["playerName"])
    days = await list_days(t, event["id"])
    labels = {d["id"]: format_date_time(d["startsAt"], event["timezone"], {"hour": None, "minute": None}) for d in days}
    for due in dues:
        day = labels.get(due.get("dayId") or "")
        if day is None:
            day = next((label for label in labels.values() if label in (due["reason"] or "")), None)
        item = f"{possessive(reg['playerName'])} {event['title']}{f', {day}' if day else ''}"
        await _post(
            t,
            event["creatorProviderId"],
            payer_id,
            {
                "kind": "refund",
                "eventKey": f"refund:{reg['id']}:{due['id']}",
                "actor": "coach",
                "target": {"direct": {"providerId": event["creatorProviderId"], "familyUserId": payer_id}},
                "params": {
                    "family": first_name(payer),
                    "item": item,
                    "amount": format_money(due["amountCents"]),
                    "coach": first_name(event["creatorName"]),
                },
                "subject": {"type": "registration", "id": reg["id"]},
            },
        )
