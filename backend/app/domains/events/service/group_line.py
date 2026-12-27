from __future__ import annotations

from datetime import timedelta
from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db
from app.domains.events.repo import events as events_repo
from app.domains.events.repo import sent as sent_repo
from app.domains.events.service import refunds as refunds_svc
from app.domains.events.service import registration_records as records_svc
from app.domains.events.service import views as views_svc
from app.domains.payments.service.orders import players_text
from app.shared import events_format as fmt

if TYPE_CHECKING:
    from app.core.clock import Instant
    from app.domains.events.types import EventDayView, EventRow, RegistrationRow


def option_days_intact(days_on: list[EventDayView], option_day_ids: list[str] | None) -> bool:
    if any(d["movedByCoach"] for d in days_on):
        return False
    if option_day_ids is None:
        return True
    on = {d["id"] for d in days_on}
    return all(d in on for d in option_day_ids)


_ENDED = ("cancelled", "late_cancelled", "expired", "declined", "withdrawn")


async def _sibs(db: Db, reg: RegistrationRow, order_id: str | None) -> list[RegistrationRow]:
    if not order_id or reg["status"] in _ENDED:
        return [reg]
    out = []
    for r in await db.query(sent_repo.ORDER_REG_IDS, [order_id]):
        sib = await records_svc.get_registration(db, r["id"])
        if sib is not None and sib["status"] not in _ENDED:
            out.append(sib)
    return out or [reg]


def _line(event: EventRow, sibs: list[RegistrationRow], live: list[EventDayView], option_ids: dict[str, list[str] | None], option_label: str) -> str:
    on_ids: set[str] = set()
    for sib in sibs:
        on_ids.update(d["id"] for d in live if d["id"] in sib["dayIds"])
    union = [d for d in live if d["id"] in on_ids]
    label: str | None = option_label
    if event["kind"] != "match" and not all(option_days_intact([d for d in live if d["id"] in sib["dayIds"]], option_ids.get(sib["optionId"])) for sib in sibs):
        label = None
    sessions = [(d["date"], d["startsAt"]) for d in union]
    days_part = fmt.event_session_label(sessions, event["timezone"]) if sessions else None
    return " · ".join(x for x in [event["title"], label, days_part] if x)


async def detail_group_line(
    db: Db, event: EventRow, reg: RegistrationRow, days: list[EventDayView], order_id: str | None, option_label: str
) -> tuple[str, str, str | None]:
    sibs = await _sibs(db, reg, order_id)
    all_days = await views_svc.list_days(db, event["id"]) if len(sibs) > 1 else days
    live = [d for d in all_days if d["status"] == "scheduled"]
    option_ids = {row["id"]: row["dayIds"] for row in await db.query(events_repo.OPT_DAY_IDS, [event["id"]])}
    names = players_text([sib["playerName"] for sib in sibs]) if len(sibs) > 1 else reg["playerName"]
    differ = len({frozenset(d["id"] for d in live if d["id"] in sib["dayIds"]) for sib in sibs}) > 1
    own = f"{reg['playerName']} · {_line(event, [reg], live, option_ids, option_label)}" if differ else None
    return _line(event, sibs, live, option_ids, option_label), names, own


async def bill_pay_days(db: Db, event: EventRow, reg: RegistrationRow, order_id: str | None) -> tuple[Instant, Instant] | None:
    sibs = await _sibs(db, reg, order_id)
    days = await views_svc.list_days(db, event["id"])
    live = {d["id"]: d["startsAt"] for d in days if d["status"] == "scheduled"}
    option_ids = {row["id"]: row["dayIds"] for row in await db.query(events_repo.OPT_DAY_IDS, [event["id"]])}
    firsts = []
    dues = []
    for sib in sibs:
        if sib["eventId"] != event["id"]:
            continue
        held = [live[i] for i in (sib["dayIds"] or option_ids.get(sib["optionId"]) or []) if i in live]
        if held:
            firsts.append(min(held, key=clock.ms))
        first = await refunds_svc.refund_first_starts_at(db, event, sib)
        if first is None:
            continue
        days, _ = refunds_svc.refund_settings_for(event, sib)
        dues.append(first - timedelta(days=days))
    if not firsts or not dues:
        return None
    return min(firsts, key=clock.ms), min(dues, key=clock.ms)
