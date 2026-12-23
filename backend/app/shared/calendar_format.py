from __future__ import annotations

from typing import Literal

from app.shared.wording import (
    CALENDAR_KIND_LABELS,
    CALENDAR_LIST_COPY,
    CALENDAR_NOUNS,
    COACH_ADD_LABELS,
    COACH_CALENDAR_COPY,
    COACH_MENU_LABELS,
    COACH_TAB_LABELS,
    MONEY_NOTICE,
)

CalendarKind = Literal["lesson", "group_lesson", "hitting", "camp", "tournament", "booking"]

__all__ = [
    "CALENDAR_KIND_LABELS",
    "CALENDAR_LIST_COPY",
    "CALENDAR_NOUNS",
    "COACH_ADD_LABELS",
    "COACH_CALENDAR_COPY",
    "COACH_MENU_LABELS",
    "COACH_TAB_LABELS",
    "MONEY_NOTICE",
    "CalendarKind",
]
