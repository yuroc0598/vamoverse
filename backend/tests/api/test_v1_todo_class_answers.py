from __future__ import annotations

import httpx

from app.core import db
from app.domains.bookings.service.move_expire import expire_now
from tests import world
from tests.api.people import on_the_phone
from tests.api.test_v1_move_partial_cancel import _book, _coach, _new, _series


async def _class(api: httpx.AsyncClient) -> dict:
    teacher = await _coach()
    coach = await on_the_phone(teacher)
    first, second = await world.player("Dave Kim"), await world.player("Sam Park")
    dave, sam = await on_the_phone(first), await on_the_phone(second)
    day = (await _series(api, coach, kind="group", capacity=8))[0]
    kids = {
        "Noah": await world.junior(first, "Noah Kim", 2014),
        "Leo": await world.junior(first, "Leo Kim", 2014),
        "Max": await world.junior(second, "Max Park", 2014),
    }
    for name, phone in (("Noah", dave), ("Leo", dave), ("Max", sam)):
        await _book(api, phone, day, kids[name]["id"])
    wish = {"sessionId": day, "startTime": "18:00"}
    look = await api.post("/v1/coach/move-preview", headers=coach, json={"wish": wish})
    asked = await api.post(
        "/v1/coach/move-requests", headers=_new(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "court_availability"}
    )
    assert asked.status_code == 201, asked.text[:300]
    return {"coach": coach, "dave": dave, "sam": sam, "day": day, "change": asked.json()["card"]["changeId"], "kids": {n: k["id"] for n, k in kids.items()}}


async def _say(api: httpx.AsyncClient, at: dict, who: str, **choices: str) -> None:
    seen = await api.get(f"/v1/move-requests/{at['change']}", headers=at[who])
    answers = [{"playerId": at["kids"][name], "choice": choice} for name, choice in choices.items()]
    done = await api.post(f"/v1/move-requests/{at['change']}/answers", headers=_new(at[who]), json={"version": seen.json()["version"], "answers": answers})
    assert done.status_code == 200, done.text[:300]


async def _done(api: httpx.AsyncClient, at: dict, who: str = "dave") -> dict[str, str]:
    seen = await api.get("/v1/todo/thread?includeDone=true", headers=at[who])
    assert seen.status_code == 200, seen.text[:300]
    names = {v: k for k, v in at["kids"].items()}
    rows = [i for i in seen.json()["done"] if i["id"].startswith(f"move_request:{at['change']}")]
    return {names.get(i["id"].rpartition(":")[2], "all"): i["outcome"] for i in rows}


async def test_while_others_still_answer_nothing_has_moved_and_nobody_is_off(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _class(api)
    await _say(api, at, "dave", Noah="no", Leo="yes")
    assert await _done(api, at) == {"Noah": "You declined. Waiting for others.", "Leo": "You accepted. Waiting for others."}
    thread = (await api.get("/v1/todo/thread?includeDone=true", headers=at["dave"])).text
    assert "is off this class" not in thread and "The class is now" not in thread
    for row in [i for i in (await api.get("/v1/todo/thread?includeDone=true", headers=at["dave"])).json()["done"] if at["change"] in i["id"]]:
        alone = await api.get(f"/v1/todo/items/{row['id']}", headers=at["dave"])
        assert alone.status_code == 200 and alone.json()["outcome"].endswith("Waiting for others.")


async def test_once_everybody_has_answered_it_says_what_became_of_it(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _class(api)
    await _say(api, at, "dave", Noah="no", Leo="yes")
    await _say(api, at, "sam", Max="yes")
    said = await _done(api, at)
    assert said["Noah"] == "You declined. Noah is off this class."
    assert said["Leo"].startswith("You accepted. The class is now ") and "6–7 PM" in said["Leo"]


async def test_the_coach_keeps_the_old_time(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _class(api)
    await _say(api, at, "dave", Noah="no", Leo="yes")
    seen = await api.get(f"/v1/coach/move-requests/{at['change']}", headers=at["coach"])
    kept = await api.post(f"/v1/coach/move-requests/{at['change']}/retract", headers=_new(at["coach"]), json={"version": seen.json()["version"]})
    assert kept.status_code == 200, kept.text[:300]
    said = await _done(api, at)
    assert list(said) == ["all"] and said["all"].startswith("Alex kept ") and said["all"].endswith(" at 5 PM.")


async def test_no_answer_in_time_and_nobody_can(api: httpx.AsyncClient, database: db.Db) -> None:
    late = await _class(api)
    await _say(api, late, "dave", Noah="no", Leo="yes")
    await expire_now(db.db, late["change"])
    said = await _done(api, late)
    assert said["Noah"].startswith("You declined. It stays at ") and said["Leo"].startswith("You accepted. It stays at ")
    nobody = await _class(api)
    await _say(api, nobody, "dave", Noah="no", Leo="no")
    await _say(api, nobody, "sam", Max="no")
    for line in (await _done(api, nobody)).values():
        assert line.startswith("No one could make the new time. The class stays at ") and line.endswith(" at 5 PM.")


async def test_the_date_is_cancelled_while_the_request_waits(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _class(api)
    await _say(api, at, "dave", Noah="yes", Leo="yes")
    preview = await api.get(f"/v1/coach/sessions/{at['day']}/cancel-preview", headers=at["coach"])
    gone = await api.post(
        f"/v1/coach/sessions/{at['day']}/cancel", headers=_new(at["coach"]), json={"version": preview.json()["version"], "reasonKey": "weather"}
    )
    assert gone.status_code == 200, gone.text[:300]
    assert set((await _done(api, at)).values()) == {"This class was cancelled. Nothing changed."}
