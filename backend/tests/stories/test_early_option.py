import httpx

from app.core import db as _db
from app.domains.payments.service.order_status import pending_groups
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money, people
from tests.stories.conftest import keyed


async def _world(api: httpx.AsyncClient) -> tuple[dict, dict, str, str]:
    teacher, coach_headers = await people.coach()
    patched = await api.patch("/v1/coach/pay-methods", headers=keyed(coach_headers), json={"venmoHandle": "alex-tennis", "takesCash": True})
    assert patched.status_code == 200, patched.text[:200]
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", int(world.today()[:4]) - 10)
    leo = await world.junior(dave, "Leo Kim", int(world.today()[:4]) - 10)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    open_group = await world.lesson(
        teacher, title="Private lesson", kind="private", capacity=1, priceCents=9000, methods=["venmo", "cash"], audience="all", startTime="08:00"
    )
    future_group = await world.lesson(
        teacher,
        title="Private lesson",
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["venmo", "cash"],
        audience="all",
        startTime="11:00",
        startDate=world.in_days(6),
    )
    [open_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [open_group["offering"]["id"]])
    [future_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [future_group["offering"]["id"]])
    first = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(dave)), json={"sessionId": open_session["id"], "playerIds": [noah["id"]], "method": "venmo"}
    )
    assert first.status_code == 201, first.text[:300]
    second = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(dave)), json={"sessionId": future_session["id"], "playerIds": [leo["id"]], "method": "cash"}
    )
    assert second.status_code == 201, second.text[:300]
    await _db.db.query(
        "UPDATE sessions SET starts_at = now() - interval '30 minutes', ends_at = now() + interval '30 minutes' WHERE id = $1", [open_session["id"]]
    )
    return teacher, dave, first.json()["booking"]["id"], second.json()["booking"]["id"]


async def test_early_option_adds_exactly_the_early_booking(api: httpx.AsyncClient) -> None:
    teacher, dave, open_bid, future_bid = await _world(api)
    payer = {"userId": dave["userId"], "providerId": None}
    payer_off = await pending_groups(_db.db, payer)
    payer_on = await pending_groups(_db.db, payer, None, early=True)
    assert payer_on == payer_off
    coach = {"userId": teacher["userId"], "providerId": teacher["providerId"]}
    off = await pending_groups(_db.db, coach)
    on = await pending_groups(_db.db, coach, None, early=True)
    assert off["omitted"] == on["omitted"]
    assert [g["status"]["ref"] for g in off["groups"]] == [open_bid]
    added = [g for g in on["groups"] if all(o["status"]["ref"] != g["status"]["ref"] for o in off["groups"])]
    assert [g["status"]["ref"] for g in added] == [future_bid]
    assert len(on["groups"]) - len(off["groups"]) == 1


async def test_calendar_matches_ledger_without_early(api: httpx.AsyncClient) -> None:
    teacher, dave, open_bid, _future = await _world(api)
    window = {"from": world.in_days(0), "to": world.in_days(8)}
    coach_cal = (await api.get("/v1/calendar", headers=keyed(await on_the_phone(teacher)), params={**window, "timezone": "America/Los_Angeles"})).json()
    payer_cal = (await api.get("/v1/calendar", headers=keyed(await on_the_phone(dave)), params={**window, "timezone": "America/Los_Angeles"})).json()
    coach_rows = coach_cal["items"]
    payer_rows = payer_cal["items"]
    assert len(coach_rows) > 0 and len(payer_rows) > 0
    ledger = await money.read(api, teacher)
    assert any(r.get("ref") == open_bid for r in ledger["pending"])
    ledger_payer = await money.read(api, dave)
    assert any(r.get("ref") == open_bid for r in ledger_payer["pending"])
