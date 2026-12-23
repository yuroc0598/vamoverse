from app.core.db import Db
from app.domains.payments.repo import session_totals as repo


async def _totals_and_owed(db: Db, provider_id: str, ids: list[str], leg_sql: list[str]) -> tuple[dict[str, int], dict[str, int]]:
    if not ids:
        return {}, {}
    leg_maps: list[dict[str, int]] = []
    for leg in leg_sql:
        leg_maps.append({r["id"]: int(r["n"]) for r in await db.query(leg, [ids, provider_id])})
    totals: dict[str, int] = {}
    for leg_map in leg_maps:
        for key, value in leg_map.items():
            totals[key] = totals.get(key, 0) + value
    for key, value in totals.items():
        totals[key] = max(0, value)
    owed = {key: max(0, value) for key, value in leg_maps[-1].items()}
    return totals, owed


async def session_totals_and_owed(db: Db, provider_id: str, session_ids: list[str]) -> tuple[dict[str, int], dict[str, int]]:
    return await _totals_and_owed(
        db,
        provider_id,
        session_ids,
        [
            repo.card_leg("b.session_id"),
            repo.refund_leg("b.session_id"),
            repo.receipt_leg("b.session_id"),
            repo.sent_back_leg("b.session_id"),
            repo.owed_leg("b.session_id"),
        ],
    )


async def booking_totals_and_owed(db: Db, provider_id: str, booking_ids: list[str]) -> tuple[dict[str, int], dict[str, int]]:
    return await _totals_and_owed(
        db,
        provider_id,
        booking_ids,
        [repo.card_leg("b.id"), repo.refund_leg("b.id"), repo.receipt_leg("b.id"), repo.sent_back_leg("b.id"), repo.owed_leg("b.id")],
    )


async def event_totals_and_owed(db: Db, provider_id: str, event_ids: list[str]) -> tuple[dict[str, int], dict[str, int]]:
    return await _totals_and_owed(
        db, provider_id, event_ids, [repo.EVENT_CARD_LEG, repo.EVENT_REFUND_LEG, repo.EVENT_RECEIPT_LEG, repo.EVENT_SENT_BACK_LEG, repo.EVENT_OWED_LEG]
    )
