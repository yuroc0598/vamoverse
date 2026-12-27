import datetime
from typing import Any

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup
from tests.stories.test_day_move import _camp_with_regs, _no_swallowed_alias_failure  # noqa: F401


def _wish(days: int, start: str = "15:00") -> dict[str, str]:
    return {"date": (datetime.date.today() + datetime.timedelta(days=days)).isoformat(), "startTime": start, "endTime": f"{int(start[:2]) + 3}:00"}


async def _ask(api: httpx.AsyncClient, coach: dict[str, str], day: str, wish: dict[str, str], **more: Any) -> httpx.Response:
    look = await api.post(f"{day}/move-preview", headers=coach, json={"wish": wish})
    assert look.is_success, look.text[:300]
    return await api.post(f"{day}/move-requests", headers=keyed(coach), json={"wish": wish, "version": look.json()["version"], "reasonKey": "weather", **more})


async def _seen(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    event = (await api.get(f"/v1/host/events/{event_id}", headers=coach)).json()
    [day] = [d for d in event["days"] if d["id"] == day_id]
    page = await api.get(f"/v1/coach/sessions/{day_id}", headers=coach)
    return day.get("moveRequest"), page.json()["moveRequest"] if page.is_success else None


async def test_a_coach_takes_back_the_request_for_a_camp_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, maya, *_ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    day = f"/v1/host/events/{event_id}/days/{day_id}"
    assert await _seen(api, coach, event_id, day_id) == (None, None)
    asked = await _ask(api, coach, day, _wish(9))
    assert asked.status_code == 201, asked.text[:300]
    change_id = asked.json()["card"]["changeId"]
    for card in await _seen(api, coach, event_id, day_id):
        assert card is not None
        assert (card["changeId"], card["state"], card["allowed"]) == (change_id, "open", ["move_now", "change", "retract"])
    twice = await _ask(api, coach, day, _wish(10))
    assert (twice.status_code, twice.json()["error"]["details"]["reason"]) == (409, "request_open")
    card, _ = await _seen(api, coach, event_id, day_id)
    assert card is not None
    kept = await api.post(f"/v1/coach/move-requests/{change_id}/retract", headers=keyed(coach), json={"version": card["version"]})
    assert kept.is_success, kept.text[:300]
    assert (kept.json()["state"], kept.json()["endReason"]) == ("ended", "kept")
    assert await _seen(api, coach, event_id, day_id) == (None, None)
    [row] = await db.db.query("SELECT starts_at AS at FROM event_days WHERE id = $1", [day_id])
    assert row["at"].isoformat()[:16] == camp["days"][0]["startsAt"][:16]
    theirs = (await api.get(f"/v1/move-requests/{change_id}", headers=maya)).json()
    assert (theirs["state"], theirs["allowed"]) == ("ended", [])
    assert (await _ask(api, coach, day, _wish(10))).status_code == 201


async def test_a_coach_changes_the_request_for_a_camp_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, *_ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    day = f"/v1/host/events/{event_id}/days/{day_id}"
    first = (await _ask(api, coach, day, _wish(9))).json()["card"]["changeId"]
    second = await _ask(api, coach, day, _wish(10), supersedes=first)
    assert second.status_code == 201, second.text[:300]
    for card in await _seen(api, coach, event_id, day_id):
        assert card is not None and card["changeId"] == second.json()["card"]["changeId"] != first


async def test_a_co_host_sees_the_request_but_no_button_that_would_be_refused(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, *_ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    friend = await onboard_coach(api, await signup(api, fresh_phone(), "Omar Haddad"), "Omar Haddad")
    [user] = await db.db.query("SELECT id FROM users WHERE display_name = 'Omar Haddad'")
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(coach), json={"userId": user["id"]})
    assert invited.status_code == 201, invited.text[:300]
    joined = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(friend), json={"accept": True})
    assert joined.status_code == 204, joined.text[:300]
    change_id = (await _ask(api, coach, f"/v1/host/events/{event_id}/days/{day_id}", _wish(9))).json()["card"]["changeId"]
    seen = (await api.get(f"/v1/host/events/{event_id}", headers=friend)).json()
    [card] = [d["moveRequest"] for d in seen["days"] if d["id"] == day_id]
    assert (card["changeId"], card["state"], card["allowed"]) == (change_id, "open", [])
    refused = await api.post(f"/v1/coach/move-requests/{change_id}/retract", headers=keyed(friend), json={"version": card["version"]})
    assert refused.status_code == 404


async def test_a_request_nobody_answered_in_time_is_gone_from_the_day(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, camp, *_ = await _camp_with_regs(api)
    event_id, day_id = camp["event"]["id"], camp["days"][0]["id"]
    change_id = (await _ask(api, coach, f"/v1/host/events/{event_id}/days/{day_id}", _wish(9))).json()["card"]["changeId"]
    await db.db.query("UPDATE move_changes SET answer_by = now() - interval '1 minute' WHERE id = $1", [change_id])
    assert await _seen(api, coach, event_id, day_id) == (None, None)
