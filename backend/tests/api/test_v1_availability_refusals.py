import httpx

from app.core import clock, db
from app.shared import time as time_
from tests import world
from tests.api.people import on_the_phone, refusal


async def _coach() -> tuple[dict, dict[str, str]]:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET private_minutes = 60 WHERE id = $1", [coach["providerId"]])
    return coach, await on_the_phone(coach)


def _span(date: str, zone: str) -> dict:
    starts = time_.zoned_to_utc(date, "09:00", zone)
    ends = time_.zoned_to_utc(date, "10:00", zone)
    return {"startsAt": clock.iso(starts), "endsAt": clock.iso(ends)}


async def _read(api: httpx.AsyncClient, phone: dict[str, str], day: str) -> dict:
    read = await api.get("/v1/coach/availability", headers=phone, params={"from": day, "to": day})
    assert read.status_code == 200, read.text[:200]
    return read.json()


async def test_add_stale_revision_conflicts(api: httpx.AsyncClient) -> None:
    _, phone = await _coach()
    day = world.in_days(3)
    read = await _read(api, phone, day)
    span = _span(day, read["timezone"])
    body = {"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": read["revision"] + 1, "range": {"from": day, "to": day}, **span}
    assert refusal(await api.post("/v1/coach/availability", headers={**phone, "Idempotency-Key": "add-stale"}, json=body)) == (
        409,
        "conflict",
        "stale_revision",
    )


async def test_add_without_court_needs_calendar_settings(api: httpx.AsyncClient) -> None:
    _, phone = await _coach()
    day = world.in_days(3)
    read = await _read(api, phone, day)
    span = _span(day, read["timezone"])
    body = {"date": day, "recurrence": "once", "court": {"mode": "default"}, "revision": read["revision"], "range": {"from": day, "to": day}, **span}
    assert refusal(await api.post("/v1/coach/availability", headers={**phone, "Idempotency-Key": "add-nocourt"}, json=body)) == (
        422,
        "invalid_input",
        "courts_none_listed",
    )


async def test_edit_garbage_ref_is_bad_request(api: httpx.AsyncClient) -> None:
    _, phone = await _coach()
    day = world.in_days(3)
    read = await _read(api, phone, day)
    span = _span(day, read["timezone"])
    body = {"scope": "once", "visible": span, "next": span, "court": {"mode": "default"}, "revision": read["revision"]}
    assert refusal(await api.patch("/v1/coach/availability/zzz", headers=phone, json=body)) == (422, "invalid_input", "target_not_active_on_date")


async def test_edit_unknown_rule_conflicts(api: httpx.AsyncClient) -> None:
    _, phone = await _coach()
    day = world.in_days(3)
    read = await _read(api, phone, day)
    span = _span(day, read["timezone"])
    body = {"scope": "once", "visible": span, "next": span, "court": {"mode": "default"}, "revision": read["revision"]}
    assert refusal(await api.patch(f"/v1/coach/availability/r:{'0' * 32}@{day}", headers=phone, json=body)) == (
        409,
        "conflict",
        "target_not_active_on_date",
    )


async def test_set_gap_same_value_keeps_revision(api: httpx.AsyncClient) -> None:
    _, phone = await _coach()
    day = world.in_days(3)
    read = await _read(api, phone, day)
    out = await api.put("/v1/coach/lesson-gap", headers=phone, json={"gapMinutes": read["gapMinutes"], "revision": read["revision"]})
    assert out.status_code == 200
    assert (out.json()["unchanged"], out.json()["revision"]) == (True, read["revision"])


async def test_open_for_player_signed_out_is_unauthorized(api: httpx.AsyncClient) -> None:
    coach, _ = await _coach()
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    assert refusal(await api.get(f"/v1/coaches/{row['slug']}/open-times", params={"forPlayerId": "plr_00000000000000000000000000000000"})) == (
        401,
        "unauthorized",
        None,
    )


async def test_open_both_offers_needs_role(api: httpx.AsyncClient) -> None:
    coach, _ = await _coach()
    await db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [coach["providerId"]])
    [row] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [coach["providerId"]])
    assert refusal(await api.get(f"/v1/coaches/{row['slug']}/open-times")) == (422, "invalid_input", "role_required")
