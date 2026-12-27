import asyncio

import httpx
import pytest

from app.core import db
from tests.stories.test_own_child_in_own_camp import WISH, _camp, _move, _post


async def _together(*calls: object) -> list[int]:
    return [answer.status_code for answer in await asyncio.gather(*calls)]  # type: ignore[call-overload]


async def _sign_ups() -> dict[str, str]:
    return {r["booked_by_user_id"]: r["id"] for r in await db.db.query("SELECT id, booked_by_user_id FROM event_registrations")}


@pytest.mark.parametrize("turn", range(4))
async def test_a_day_moves_while_one_family_cancels_it_and_another_leaves(api: httpx.AsyncClient, turn: int) -> None:
    at = await _camp(api)
    maya, sam = at["others"]
    regs = await _sign_ups()
    look = await api.post(f"{at['path']}/move-preview", headers=at["coach"]["headers"], json={"wish": WISH})
    now = {"wish": WISH, "version": look.json()["version"], "reasonKey": "weather"}
    calls = [
        _post(api, at["coach"], f"{at['path']}/move-now", now),
        _post(api, maya, f"/v1/registrations/{regs[maya['id']]}/days/{at['day']}/cancel", {}),
        _post(api, sam, f"/v1/registrations/{regs[sam['id']]}/cancel", {}),
    ]
    codes = await _together(*(calls if turn % 2 else reversed(calls)))
    assert max(codes) < 500, codes
    assert await db.db.query("SELECT id FROM move_changes WHERE state = 'open'") == []


@pytest.mark.parametrize("turn", range(4))
async def test_the_coach_asks_again_while_both_families_answer(api: httpx.AsyncClient, turn: int) -> None:
    at = await _camp(api)
    card = (await _move(api, at, "move-requests")).json()["card"]
    path = f"/v1/move-requests/{card['changeId']}"
    other = {"startTime": "15:00", "endTime": "18:00"}
    look = await api.post(f"{at['path']}/move-preview", headers=at["coach"]["headers"], json={"wish": other})
    again = {"wish": other, "version": look.json()["version"], "reasonKey": "weather", "supersedes": card["changeId"]}
    calls = [_post(api, at["coach"], f"{at['path']}/move-requests", again)]
    for person in at["others"]:
        seen = (await api.get(path, headers=person["headers"])).json()
        said = {"version": seen["version"], "answers": [{"playerId": person["player"], "choice": "yes"}]}
        calls.append(_post(api, person, f"{path}/answers", said))
    codes = await _together(*(calls if turn % 2 else reversed(calls)))
    assert max(codes) < 500, codes
    assert len(await db.db.query("SELECT id FROM move_changes WHERE state = 'open'")) <= 1
