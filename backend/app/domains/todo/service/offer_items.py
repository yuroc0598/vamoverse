from __future__ import annotations

from app.core.text import fill
from app.domains.calendar.types import TodoCardX
from app.domains.todo.service.card_parts import SESSION_KIND, T, day_parts, open_, overdue_before, person, title_main, when
from app.domains.todo.types import TodoBooking
from app.shared import time as time_
from app.shared.names import first_name
from app.shared.wording import TODO_THREAD_COPY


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
            "titleMain": title_main(b["title"]),
            "titleFor": None if b["self"] else f"for {first_name(b['playerName'] or '')}",
            "context": f"{when(b['startsAt'], b['timezone'])}{confirm_by}",
            "dueAt": b["offerUntil"],
            "overdue": overdue_before(b["offerUntil"], b["startsAt"]),
            "timeZone": b["timezone"],
            "days": [day_parts(b["startsAt"], b["timezone"], False)],
            "sessionKind": SESSION_KIND.get(b["kind"], "lesson"),
            "people": [{"playerId": b["playerId"], "name": b["playerName"] or ""}] if b["playerId"] else [],
        },
        "text": fill(
            T["offered"],
            title=b["title"],
            when=when(b["startsAt"], b["timezone"]),
            time=time_.format_time(b["offerUntil"], b["timezone"]) if b["offerUntil"] else "",
        ),
        "actions": [open_("confirm", T["confirm"], path)],
    }
