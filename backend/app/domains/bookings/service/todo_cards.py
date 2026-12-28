from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from app.domains.bookings.types import TodoSessionKind


KIND_OF: dict[str, TodoSessionKind] = {"private": "lesson", "semi_private": "lesson", "group": "group", "hitting": "hitting"}
