import re
import zoneinfo

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    sarah, _ = await help.player("Sarah Patel")
    return {"teacher": teacher, "headers": headers, "sarah": sarah}


async def _cards(api: httpx.AsyncClient, person: dict) -> list:
    seen = await api.get("/v1/todo", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["cards"]


async def _rows(api: httpx.AsyncClient, person: dict) -> list:
    thread = await api.get("/v1/todo/thread", headers=await on_the_phone(person))
    assert thread.status_code == 200, thread.text[:200]
    return thread.json()["open"]


async def _lesson_date(session_id: str) -> str:
    [s] = await _db.db.query(
        "SELECT s.starts_at AS starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id]
    )
    la = s["starts_at"].astimezone(zoneinfo.ZoneInfo(s["timezone"]))
    return la.strftime("%a, %b %-d")


async def _weekday(session_id: str) -> str:
    [s] = await _db.db.query(
        "SELECT s.starts_at AS starts_at, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = $1", [session_id]
    )
    return s["starts_at"].astimezone(zoneinfo.ZoneInfo(s["timezone"])).strftime("%A")


async def test_claim_row_carries_lesson_date(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await help.series(
        w["teacher"], title="Saturday Match Play", capacity=4, priceCents=3000, methods=["venmo"], audience="all", startDate=world.in_days(3)
    )
    made = await help.book(api, w["sarah"], match, method="venmo")
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(w["sarah"]), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    card = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim")
    assert card["text"] == f"Sarah Patel says they paid $30 by Venmo for Saturday Match Play on {await _lesson_date(match)}."
    row = next(r for r in await _rows(api, w["teacher"]) if r["kind"] == "claim")
    assert row["context"] == f"Saturday Match Play · {await _lesson_date(match)}"


async def test_same_price_claims_disambiguate_by_date(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, w["teacher"], dave)
    a = await help.series(
        w["teacher"], title="JD", capacity=4, priceCents=3500, methods=["venmo"], audience="all", startDate=world.in_days(2), startTime="17:00"
    )
    b = await help.series(
        w["teacher"], title="JD", capacity=4, priceCents=3500, methods=["venmo"], audience="all", startDate=world.in_days(4), startTime="18:00"
    )
    for session in (a, b):
        made = await help.book(api, dave, session, playerIds=[leo["id"]], method="venmo")
        sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(dave), json={"method": "venmo"})
        assert sent.status_code == 200, sent.text[:200]
    found = [c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim" and "JD" in c["text"]]
    assert len(found) == 2
    assert found[0]["text"] != found[1]["text"]
    for card in found:
        assert re.fullmatch(r".+ on \w+, \w+ \d{1,2}\.", card["text"])
    threads = [r for r in await _rows(api, w["teacher"]) if r["kind"] == "claim" and r["context"].startswith("Leo’s JD · ")]
    assert sorted(t["context"] for t in threads) == sorted([f"Leo’s JD · {await _lesson_date(a)}", f"Leo’s JD · {await _lesson_date(b)}"])


async def test_group_move_row_shows_old_new_and_date(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    await help.make_client(api, w["teacher"], dave)
    group = await help.series(
        w["teacher"], title="Kim Group", capacity=4, priceCents=9000, methods=["cash"], audience="all", startDate=world.in_days(5), startTime="16:30"
    )
    await help.book(api, dave, group, playerIds=[leo["id"]], method="cash")
    moved = await api.post(f"/v1/coach/sessions/{group}/move", headers=w["headers"], json={"startTime": "17:30"})
    assert moved.status_code in (200, 201), moved.text[:200]
    card = next(c for c in await _cards(api, dave) if c["kind"] == "move_ok")
    assert card["text"] == f"Alex moved Leo’s Kim Group. 4:30 → 5:30 PM {await _lesson_date(group)}"
    row = next(r for r in await _rows(api, dave) if r["kind"] == "move_ok")
    assert row["context"] == f"4:30 → 5:30 PM {await _lesson_date(group)}"


async def test_private_move_row_shows_old_new_and_date(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    maya, _ = await help.player("Maya Chen")
    solo = await help.series(
        w["teacher"],
        title="Private",
        kind="private",
        capacity=1,
        priceCents=9000,
        methods=["cash"],
        audience="all",
        startDate=world.in_days(5),
        startTime="17:00",
    )
    await help.book(api, maya, solo, method="cash")
    moved = await api.post(f"/v1/coach/sessions/{solo}/move", headers=w["headers"], json={"startTime": "18:00"})
    assert moved.status_code in (200, 201), moved.text[:200]
    card = next(c for c in await _cards(api, maya) if c["kind"] == "move_ok")
    assert card["text"] == f"Alex moved your Private. 5 → 6 PM {await _lesson_date(solo)}"
    row = next(r for r in await _rows(api, maya) if r["kind"] == "move_ok")
    assert row["context"] == f"5 → 6 PM {await _lesson_date(solo)}"


async def test_pay_row_carries_lesson_date(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await help.series(
        w["teacher"], title="Saturday Match Play", capacity=4, priceCents=3000, methods=["venmo"], audience="all", startDate=world.in_days(3)
    )
    await help.book(api, w["sarah"], match, method="venmo")
    row = next(r for r in await _rows(api, w["sarah"]) if r["kind"] == "pay")
    assert await _lesson_date(match) in row["context"]
