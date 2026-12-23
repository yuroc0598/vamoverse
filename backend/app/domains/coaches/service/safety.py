from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.db import Db
from app.core.errors import fail
from app.domains.coaches.repo import safety as repo
from app.domains.notifications.service.outbox import enqueue

if TYPE_CHECKING:
    from app.domains.coaches.schemas import SafetyCheck
    from app.domains.coaches.types import PendingSafety


async def submit_safety_check(db: Db, provider_id: str, data: SafetyCheck) -> None:
    label = "USTA Safe Play" if data.method == "usta_safe_play" else "Background check + SafeSport"
    rows = await repo.submit(db, provider_id, f"{label}: {data.reference}")
    if not rows:
        raise fail.conflict("Your safety check is already approved.")
    for admin_id in await repo.admin_ids(db):
        await enqueue(
            db,
            {
                "userId": admin_id,
                "kind": "admin.safety_review",
                "title": f"Safety check to review: {rows[0]['name']}",
                "body": label,
                "link": "/admin",
                "dedupeKey": f"safety:{provider_id}:{data.reference}",
            },
        )


async def list_pending_safety(db: Db) -> list[PendingSafety]:
    return await repo.pending(db)


async def review_safety_check(db: Db, admin_user_id: str, provider_id: str, approve: bool) -> None:
    row = await repo.review(db, provider_id, admin_user_id, approve)
    if row is None:
        raise fail.not_found("Safety check in progress")
    await enqueue(
        db,
        {
            "userId": row["userId"],
            "kind": "provider.safety_reviewed",
            "title": "Safety check approved" if approve else "Safety check needs another look",
            "body": "You can now offer lessons for juniors."
            if approve
            else "We couldn’t verify the details you sent. Check them and submit again from Settings.",
            "link": "/settings/business",
        },
    )
