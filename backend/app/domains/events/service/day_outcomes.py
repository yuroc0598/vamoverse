from __future__ import annotations

from typing import Any, Literal

from app.core.db import Db
from app.domains.events.repo import day_outcomes as repo


async def record(t: Db, registration_id: str, by: Literal["coach", "family"], lines: list[dict[str, Any]]) -> None:
    if not lines:
        return
    await t.query(
        repo.RECORD_DAYS,
        [
            registration_id,
            by,
            [line["dayId"] for line in lines],
            [line["late"] for line in lines],
            [line["fee"] for line in lines],
            [line["card"] for line in lines],
            [line["outside"] for line in lines],
        ],
    )


def split_whole(days: list[dict[str, Any]], card_base: int, card_back: int, outside: int) -> list[dict[str, Any]]:
    fee_left = max(0, card_back - card_base)
    base_left, out_left = card_base, outside
    out: list[dict[str, Any]] = []
    for pos, day in enumerate(days):
        if pos == len(days) - 1:
            card, out_take = base_left + fee_left, out_left
        else:
            fee_take = min(day["feeShare"], fee_left)
            fee_left -= fee_take
            base_take = min(day["shareBack"], base_left)
            base_left -= base_take
            out_take = min(max(0, day["shareBack"] - base_take), out_left)
            out_left -= out_take
            card = base_take + fee_take
        out.append({"dayId": day["dayId"], "late": day["feeKept"] > 0, "fee": day["feeKept"], "card": card, "outside": out_take})
    return out
