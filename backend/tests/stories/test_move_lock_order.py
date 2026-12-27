import asyncio

import httpx
import pytest

from app.core import db
from app.domains.bookings.service import move_decide
from tests import world
from tests.stories.test_same_moment import _book, _once, on_the_phone


async def _asked(api: httpx.AsyncClient, families: list[tuple[str, str]]) -> tuple[str, str, list[tuple[dict[str, str], str, str]]]:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=4,
        priceCents=500,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(3),
        startTime="10:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    people = []
    for parent_name, kid_name in families:
        parent = await world.player(parent_name)
        kid = await world.junior(parent, kid_name, 2015)
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
        phone = await on_the_phone(parent)
        made = await _book(api, phone, row["id"], kid["id"], "cash")
        people.append((phone, kid["id"], made["booking"]["id"]))
    wish = {"sessionId": row["id"], "startTime": "11:00"}
    glimpse = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    asked = await api.post(
        "/v1/coach/move-requests", headers=_once(coach), json={"wish": wish, "version": glimpse.json()["version"], "reasonKey": "court_availability"}
    )
    assert asked.status_code == 201, asked.text[:300]
    return row["id"], asked.json()["card"]["changeId"], people


async def _yes(api: httpx.AsyncClient, change_id: str, phone: dict[str, str], kid: str, version: str) -> httpx.Response:
    return await api.post(
        f"/v1/move-requests/{change_id}/answers", headers=_once(phone), json={"version": version, "answers": [{"playerId": kid, "choice": "yes"}]}
    )


async def _cancel(api: httpx.AsyncClient, phone: dict[str, str], booking_id: str) -> httpx.Response:
    detail = (await api.get(f"/v1/bookings/{booking_id}", headers=phone)).json()
    return await api.post(f"/v1/bookings/{booking_id}/cancel", headers=_once(phone), json={"version": detail["cancelQuote"]["version"], "reasonKey": "sick"})


async def _state(session_id: str, change_id: str) -> tuple[str, int]:
    [change] = await db.db.query("SELECT state FROM move_changes WHERE id = $1", [change_id])
    [session] = await db.db.query("SELECT extract(hour from starts_at AT TIME ZONE 'America/Los_Angeles')::int AS h FROM sessions WHERE id = $1", [session_id])
    return change["state"], session["h"]


@pytest.mark.parametrize("same_moment", [False, True])
async def test_the_last_open_answer_is_a_cancellation(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch, same_moment: bool) -> None:
    session_id, change_id, [(dave, noah, _), (priya, _, priyas)] = await _asked(api, [("Dave Kim", "Noah Kim"), ("Priya Shah", "Asha Shah")])
    version = (await api.get(f"/v1/move-requests/{change_id}", headers=dave)).json()["version"]
    if not same_moment:
        assert (await _yes(api, change_id, dave, noah, version)).status_code == 200
        assert (await _cancel(api, priya, priyas)).status_code == 200
    else:
        decided, go_on, real = asyncio.Event(), asyncio.Event(), move_decide.decide_open_dates

        async def slow(*args, **more):
            out = await real(*args, **more)
            if not decided.is_set():
                decided.set()
                await asyncio.wait_for(go_on.wait(), 3)
            return out

        monkeypatch.setattr(move_decide, "decide_open_dates", slow)
        answer = asyncio.create_task(_yes(api, change_id, dave, noah, version))
        await decided.wait()
        cancel = asyncio.create_task(_cancel(api, priya, priyas))
        await asyncio.wait({cancel}, timeout=2)
        go_on.set()
        assert ((await answer).status_code, (await cancel).status_code) == (200, 200)
    assert await _state(session_id, change_id) == ("applied", 11)


async def test_the_only_family_cancels_while_its_yes_is_being_saved(api: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch) -> None:
    session_id, change_id, [(dave, noah, daves)] = await _asked(api, [("Dave Kim", "Noah Kim")])
    version = (await api.get(f"/v1/move-requests/{change_id}", headers=dave)).json()["version"]
    has_lock, go_on, real = asyncio.Event(), asyncio.Event(), move_decide._check_time

    async def slow(*args, **more):
        has_lock.set()
        await asyncio.wait_for(go_on.wait(), 3)
        return await real(*args, **more)

    monkeypatch.setattr(move_decide, "_check_time", slow)
    answer = asyncio.create_task(_yes(api, change_id, dave, noah, version))
    await has_lock.wait()
    cancel = asyncio.create_task(_cancel(api, dave, daves))
    await asyncio.wait({cancel}, timeout=2)
    go_on.set()
    assert (await answer).status_code in (200, 409) and (await cancel).status_code == 200
    assert (await _state(session_id, change_id))[0] != "open"
