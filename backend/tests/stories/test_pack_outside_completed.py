from datetime import UTC, datetime

import httpx

from app.core import clock, db
from app.shared.time import format_date_time
from tests import world
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _accept_outside(database: db.Db, phone: str) -> None:
    await database.query(
        "UPDATE providers p SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' FROM users u WHERE p.user_id = u.id AND u.phone = $1",
        [phone],
    )


async def _pack(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> str:
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "Three privates", "credits": 3, "priceCents": 8000, "durationMinutes": 60, "kinds": ["private"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    return pack.json()["id"]


async def _buy(api: httpx.AsyncClient, package_id: str, player_headers: dict[str, str], method: str) -> str:
    bought = await api.post(f"/v1/packages/{package_id}/purchases", headers=keyed(player_headers), json={"method": method})
    assert bought.status_code == 201, bought.text[:300]
    return bought.json()["purchase"]["id"]


def _completed(rows: list[dict], ref: str) -> dict:
    found = [r for m in rows for r in m["rows"] if r["kind"] == "purchase" and r["ref"] == ref]
    assert len(found) == 1, rows
    return found[0]


async def test_pack_got_it_asks_received_form(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_phone = fresh_phone()
    coach_headers = await onboard_coach(api, await signup(api, coach_phone, "Alex Rivera"), "Alex Rivera")
    await _accept_outside(database, coach_phone)
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    package_id = await _pack(api, coach_headers)
    cash = await _buy(api, package_id, player_headers, "cash")
    venmo = await _buy(api, package_id, player_headers, "venmo")
    ledger = await api.get("/v1/money/ledger", headers=coach_headers)
    assert ledger.status_code == 200, ledger.text[:300]
    rows = {r["ref"]: r for r in ledger.json()["pending"] if r["kind"] == "purchase"}
    cash_got_it = next(a for a in rows[cash]["actions"] if a["key"] == "gotIt")
    assert cash_got_it["confirm"] == "Received $80 from Maya in cash for Three privates?"
    venmo_got_it = next(a for a in rows[venmo]["actions"] if a["key"] == "gotIt")
    assert venmo_got_it["confirm"] == "Received $80 from Maya by Venmo for Three privates?"


async def test_cash_pack_leaves_completed_line_sums_and_chat(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    purchase_id = await _buy(api, await _pack(api, coach_headers), player_headers, "cash")
    marked = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers=keyed(coach_headers), json={})
    assert marked.status_code == 200, marked.text[:300]

    mine = await api.get("/v1/money/ledger", headers=player_headers)
    assert mine.status_code == 200, mine.text[:300]
    pay = _completed(mine.json()["completed"], purchase_id)
    assert (pay["side"], pay["amountCents"], pay["method"]) == ("pay", -8000, "cash")
    assert (pay["person"], pay["title"], pay["lessonsLeft"]) == ("Alex", "Three privates", 3)
    assert pay["dateText"] in (
        format_date_time(clock.now(), "UTC", {"hour": None, "minute": None}),
        format_date_time(datetime.now(UTC).isoformat(), "UTC", {"hour": None, "minute": None}),
    )

    coach = await api.get("/v1/money/ledger", headers=coach_headers)
    assert coach.status_code == 200, coach.text[:300]
    got = _completed(coach.json()["completed"], purchase_id)
    assert (got["side"], got["amountCents"], got["person"]) == ("receive", 8000, "Maya")

    month = await api.get(f"/v1/coach/money/months/{world.in_days(0)[:7]}", headers=coach_headers)
    assert month.status_code == 200, month.text[:300]
    assert (month.json()["paidOutsideCents"], month.json()["paidOutsideCount"]) == (8000, 1)

    lines = await database.query(
        "SELECT audience, body FROM messages WHERE update_kind = 'payment_received' AND subject_type = 'purchase' AND subject_id = $1 ORDER BY audience",
        [purchase_id],
    )
    assert [(r["audience"], r["body"]) for r in lines] == [
        ("coach", "You got $80 from Maya for Three privates (3 lessons)."),
        ("others", "Alex got your $80 for Three privates (3 lessons)."),
    ]


async def test_outside_pack_second_tap_keeps_single_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_phone = fresh_phone()
    coach_headers = await onboard_coach(api, await signup(api, coach_phone, "Alex Rivera"), "Alex Rivera")
    await _accept_outside(database, coach_phone)
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    purchase_id = await _buy(api, await _pack(api, coach_headers), player_headers, "venmo")
    first = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers=keyed(coach_headers), json={})
    assert first.status_code == 200, first.text[:300]
    second = await api.post(f"/v1/coach/package-purchases/{purchase_id}/mark-paid", headers=keyed(coach_headers), json={})
    assert second.status_code == 409, second.text[:300]

    mine = await api.get("/v1/money/ledger", headers=player_headers)
    pay = _completed(mine.json()["completed"], purchase_id)
    assert (pay["amountCents"], pay["method"], pay["label"]) == (-8000, "venmo", "Paid by Venmo")
    lines = await database.query("SELECT count(*)::int AS n FROM messages WHERE event_key = $1", [f"payment_received:{purchase_id}:confirmed"])
    assert lines[0]["n"] == 2


async def test_zelle_pack_completed_and_unreceived_pack_has_none(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_phone = fresh_phone()
    coach_headers = await onboard_coach(api, await signup(api, coach_phone, "Alex Rivera"), "Alex Rivera")
    await _accept_outside(database, coach_phone)
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), "Maya Chen"), "Maya Chen")
    package_id = await _pack(api, coach_headers)
    zelle = await _buy(api, package_id, player_headers, "zelle")
    marked = await api.post(f"/v1/coach/package-purchases/{zelle}/mark-paid", headers=keyed(coach_headers), json={})
    assert marked.status_code == 200, marked.text[:300]
    mine = await api.get("/v1/money/ledger", headers=player_headers)
    assert _completed(mine.json()["completed"], zelle)["method"] == "zelle"

    missing = await _buy(api, package_id, player_headers, "cash")
    denied = await api.post(f"/v1/coach/package-purchases/{missing}/mark-not-received", headers=keyed(coach_headers), json={})
    assert denied.status_code == 200, denied.text[:300]
    mine = await api.get("/v1/money/ledger", headers=player_headers)
    assert [r for m in mine.json()["completed"] for r in m["rows"] if r["ref"] == missing] == []
    lines = await database.query(
        "SELECT count(*)::int AS n FROM messages WHERE subject_type = 'purchase' AND subject_id = $1 AND update_kind = 'payment_received'", [missing]
    )
    assert lines[0]["n"] == 0
