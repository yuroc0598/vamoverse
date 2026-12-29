import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _match(api: httpx.AsyncClient, method: str, name: str = "Maya Chen") -> tuple[dict, dict, str, str]:
    teacher = await money.coach()
    group = await world.lesson(
        teacher, title="Match Play", kind="group", capacity=4, priceCents=3000, methods=["cash", "venmo"], audience="all", startTime="10:00"
    )
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    person = await world.player(name)
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(person)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": method}
    )
    assert made.status_code == 201, made.text[:300]
    return teacher, person, session["id"], made.json()["booking"]["id"]


async def _summary(api: httpx.AsyncClient, teacher: dict) -> dict:
    got = await api.get("/v1/coach/money/summary", headers=keyed(await on_the_phone(teacher)))
    assert got.status_code == 200, got.text[:200]
    return got.json()


async def test_cash_banner_matches_money(api: httpx.AsyncClient) -> None:
    _teacher, maya, _sid, bid = await _match(api, "cash")
    due = (await api.get("/v1/payments/to-pay", headers=keyed(await on_the_phone(maya)))).json()
    [bill] = [i for i in due["items"] if i.get("bookingId") == bid]
    detail = (await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(maya)))).json()
    assert bill["dueText"].startswith("Bring $30 cash to the lesson (")
    assert "10 AM" in bill["dueText"]
    assert detail["headline"]["body"] == f"{bill['dueText']}."


async def test_venmo_keeps_deadline_before_lesson(api: httpx.AsyncClient) -> None:
    _teacher, maya, _sid, bid = await _match(api, "venmo")
    detail = (await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(maya)))).json()
    assert "Please pay by" in detail["headline"]["body"]
    assert "pay Alex Rivera by" in detail["headline"]["title"]


async def test_cash_owed_only_once_started(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    group = await world.lesson(teacher, title="Match Play", kind="group", capacity=4, priceCents=3000, methods=["cash", "venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player("Maya Cash")
    sam = await world.player("Sam Venmo")
    bids = {}
    for person, method in ((maya, "cash"), (sam, "venmo")):
        [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [person["userId"]])
        made = await api.post(
            "/v1/bookings", headers=keyed(await on_the_phone(person)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": method}
        )
        assert made.status_code == 201, made.text[:300]
        bids[method] = made.json()["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() + interval '3 hours', ends_at = now() + interval '4 hours' WHERE id = $1", [session["id"]])
    early = await _summary(api, teacher)
    assert [o["bookingId"] for o in early["owed"]] == [bids["venmo"]]
    assert [r["bookingId"] for r in (early.get("comingUp") or {}).get("rows", [])] == [bids["cash"]]
    roster = (await api.get(f"/v1/coach/sessions/{session['id']}/roster", headers=keyed(await on_the_phone(teacher)))).json()
    flags = {r["bookingId"]: [r["canRemind"], r["actions"]["remind"]] for r in roster["items"]}
    assert flags[bids["cash"]] == [False, False]
    assert flags[bids["venmo"]] == [True, True]
    denied = await api.post("/v1/coach/money/reminders", headers=keyed(await on_the_phone(teacher)), json={"bookingId": bids["cash"]})
    assert denied.status_code != 200
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '50 minutes' WHERE id = $1", [session["id"]])
    late = await _summary(api, teacher)
    assert sorted(o["bookingId"] for o in late["owed"]) == sorted(bids.values())


async def test_sent_method_reads_back_until_answered(api: httpx.AsyncClient) -> None:
    teacher, maya, _sid, bid = await _match(api, "cash")
    detail = (await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(maya)))).json()
    assert detail["priceText"] == "$30 · Cash"
    sent = await api.post(f"/v1/bookings/{bid}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    assert (await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(maya)))).json()["priceText"] == "$30 · Venmo"
    claims = (await _summary(api, teacher))["claims"]["rows"]
    assert any("Venmo" in r["text"] for r in claims if r["bookingId"] == bid)
    await _db.db.query(
        "UPDATE bookings SET sent_method = NULL, sent_at = NULL, sent_cents = NULL, sent_back_cents = 0, not_received_at = now() WHERE id = $1", [bid]
    )
    assert (await api.get(f"/v1/bookings/{bid}", headers=keyed(await on_the_phone(maya)))).json()["priceText"] == "$30 · Cash"
