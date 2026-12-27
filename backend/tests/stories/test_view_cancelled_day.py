from typing import Any

import httpx

from app.core import db
from app.domains.events.service.event_internals import insert_day
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _camp() -> tuple[Any, Any, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    schedule = {"startDate": world.in_days(10), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"}
    made = await world.camp(teacher, title="Winter Junior Camp", audience="all", schedule=schedule)
    [zone] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [made["event"]["id"]])
    await insert_day(db.db, made["event"]["id"], zone["timezone"], world.in_days(11), "15:00", "18:00")
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [made["event"]["id"]])
    days = dict(zip(("monday", "morning", "afternoon"), [row["id"] for row in rows], strict=True))
    await db.db.query("UPDATE event_options SET day_ids = $2 WHERE event_id = $1", [made["event"]["id"], list(days.values())])
    return teacher, made, days


async def _signed_up(parent: Any, made: Any, player_id: str | None = None, days: list[str] | None = None) -> str:
    who = {"playerId": player_id} if player_id else {}
    sign_up = (await world.registered(parent, made, **who))["registration"]["id"]
    if days:
        await db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [sign_up, days])
    return sign_up


async def _cancel(api: httpx.AsyncClient, teacher: Any, made: Any, day_id: str) -> None:
    gone = await api.post(
        f"/v1/host/events/{made['event']['id']}/days/{day_id}/cancel", headers=keyed(await on_the_phone(teacher)), json={"reasonKey": "weather"}
    )
    assert gone.status_code == 200, gone.text[:300]


async def _buttons(api: httpx.AsyncClient, person: Any) -> list[dict[str, str] | None]:
    me = await on_the_phone(person)
    threads = (await api.get("/v1/threads", headers=me)).json()["items"]
    [camp] = [t["id"] for t in threads if t["kind"] == "event"]
    seen = await api.get(f"/v1/threads/{camp}/messages", headers=me)
    assert seen.status_code == 200, seen.text[:300]
    return [m["update"]["action"] for m in seen.json()["messages"] if m["update"] and m["update"]["kind"] == "camp_day_cancelled"]


async def _days_seen(api: httpx.AsyncClient, person: Any, sign_up: str) -> dict[str, str]:
    seen = await api.get(f"/v1/registrations/{sign_up}", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:300]
    return {day["id"]: day["status"] for day in seen.json()["days"]}


async def test_each_role_opens_the_cancelled_session_not_its_date(api: httpx.AsyncClient) -> None:
    teacher, made, days = await _camp()
    dave, sarah = await world.player("Dave Kim"), await world.player("Sarah Patel")
    all_days = await _signed_up(dave, made)
    await _signed_up(sarah, made, days=[days["monday"], days["morning"]])
    await _cancel(api, teacher, made, days["afternoon"])
    assert await _buttons(api, teacher) == [{"label": "View day", "path": f"/events/{made['event']['id']}/days/{days['afternoon']}"}]
    assert await _buttons(api, dave) == [{"label": "View day", "path": f"/r/{all_days}?day={days['afternoon']}"}]
    assert await _days_seen(api, dave, all_days) == {days["monday"]: "scheduled", days["morning"]: "scheduled", days["afternoon"]: "cancelled"}
    assert await _buttons(api, sarah) == []


async def test_with_two_children_it_opens_the_one_who_had_that_day(api: httpx.AsyncClient) -> None:
    teacher, made, days = await _camp()
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2015), await world.junior(dave, "Leo Kim", 2016)
    noahs = await _signed_up(dave, made, noah["id"], [days["monday"]])
    leos = await _signed_up(dave, made, leo["id"], [days["monday"], days["morning"]])
    await _cancel(api, teacher, made, days["morning"])
    assert await _buttons(api, dave) == [{"label": "View day", "path": f"/r/{leos}?day={days['morning']}"}]
    await _cancel(api, teacher, made, days["monday"])
    assert (await _buttons(api, dave))[1] == {"label": "View day", "path": f"/r/{noahs}?day={days['monday']}"}
    assert await _days_seen(api, dave, noahs) == {days["monday"]: "cancelled"}


async def test_a_child_who_had_left_before_is_never_the_one_that_opens(api: httpx.AsyncClient) -> None:
    teacher, made, days = await _camp()
    dave = await world.player("Dave Kim")
    noah, leo = await world.junior(dave, "Noah Kim", 2015), await world.junior(dave, "Leo Kim", 2016)
    left_before = await _signed_up(dave, made, noah["id"], [days["morning"]])
    left = await api.post(f"/v1/registrations/{left_before}/cancel", headers=keyed(await on_the_phone(dave)), json={})
    assert left.is_success, left.text[:300]
    stayed = await _signed_up(dave, made, leo["id"], [days["morning"]])
    await _cancel(api, teacher, made, days["morning"])
    assert await _buttons(api, dave) == [{"label": "View day", "path": f"/r/{stayed}?day={days['morning']}"}]
    assert await _days_seen(api, dave, stayed) == {days["morning"]: "cancelled"}
