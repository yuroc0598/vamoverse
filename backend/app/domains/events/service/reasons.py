from __future__ import annotations

from typing import TYPE_CHECKING

from app.shared.wording import CANCEL_REASON_LABELS

if TYPE_CHECKING:
    from app.domains.bookings.types import CancelReasonKey

REASON_LABELS = CANCEL_REASON_LABELS


def resolve_reason(reason_key: CancelReasonKey | None, note: str | None, reason: str | None = None) -> str | None:
    if reason_key is not None:
        label = REASON_LABELS[reason_key]
        return label if not note else f"{label} — {note}"
    return reason
