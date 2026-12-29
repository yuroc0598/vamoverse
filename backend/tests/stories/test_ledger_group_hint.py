import httpx
import pytest

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money
from tests.stories.conftest import keyed


async def _book_kind(api: httpx.AsyncClient, kind: str, title: str, capacity: int) -> tuple[dict, dict, str]:
    teacher = await money.coach()
    if kind == "hitting":
        await _db.db.query("UPDATE providers SET offers_hitting = true WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title=title, kind=kind, capacity=capacity, priceCents=5000, methods=["venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player(f"Maya {kind}")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(maya)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    sent = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/mark-sent", headers=keyed(await on_the_phone(maya)), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    return teacher, maya, title


async def _hints(api: httpx.AsyncClient, viewer: dict, what: str) -> list[dict]:
    page = await money.read(api, viewer)
    rows = list(page["pending"]) + [r for m in page["completed"] for r in m["rows"]]
    return [{"id": r.get("id"), "group": r.get("group"), "has": "group" in r} for r in rows if r.get("what") == what]


@pytest.mark.parametrize(
    "kind,title,capacity,want",
    [
        ("group", "Group lesson", 4, True),
        ("semi_private", "Semi lesson", 2, True),
        ("private", "Private lesson", 1, False),
        ("hitting", "Paid hitting", 1, False),
    ],
)
async def test_hint_marks_group_rows(api: httpx.AsyncClient, kind: str, title: str, capacity: int, want: bool) -> None:
    teacher, maya, what = await _book_kind(api, kind, title, capacity)
    for viewer in (teacher, maya):
        hints = await _hints(api, viewer, what)
        assert len(hints) > 0
        for hint in hints:
            assert hint["group"] is (True if want else None)
            assert hint["has"] is want


async def test_hint_marks_camp_rows(api: httpx.AsyncClient) -> None:
    teacher, _headers, _dave, _eid, _oid, _ord, _rids = await money.camp_order(api, methods=["venmo"], price_cents=24000)
    page = await money.read(api, teacher)
    rows = list(page["pending"]) + [r for m in page["completed"] for r in m["rows"]]
    got = [r for r in rows if "Junior" in (r.get("what") or "") or "Camp" in (r.get("what") or "")]
    assert len(got) > 0
    for row in got:
        assert row.get("group") is True
    keys = {k for r in rows for k in r}
    assert [k for k in keys if "participant" in k.lower() or "counterpart" in k.lower()] == []


async def test_hint_marks_cash_completed_and_refund(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    group = await world.lesson(teacher, title="Group lesson", kind="group", capacity=4, priceCents=10000, methods=["cash", "venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player("Maya Chen")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(maya)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' WHERE id = $1", [session["id"]])
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    for viewer in (teacher, maya):
        rows = [r for r in await _hints(api, viewer, "Group lesson") if (r["id"] or "").startswith("outside:")]
        assert len(rows) > 0
        for row in rows:
            assert row["group"] is True


async def test_hint_marks_direct_refund(api: httpx.AsyncClient) -> None:
    teacher = await money.coach()
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 25 WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Group lesson", kind="group", capacity=4, priceCents=10000, methods=["cash", "venmo"], audience="all")
    session = (await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]]))[0]
    maya = await world.player("Maya Chen")
    [player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [maya["userId"]])
    made = await api.post(
        "/v1/bookings", headers=keyed(await on_the_phone(maya)), json={"sessionId": session["id"], "playerIds": [player["id"]], "method": "cash"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["booking"]["id"]
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '3 hours', ends_at = now() - interval '1 minute' WHERE id = $1", [session["id"]])
    marked = await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers=keyed(await on_the_phone(teacher)), json={})
    assert marked.status_code == 200, marked.text[:200]
    missed = await api.put(f"/v1/coach/bookings/{bid}/attendance", headers=keyed(await on_the_phone(teacher)), json={"outcome": "no_show", "waiveFee": False})
    assert missed.status_code == 200, missed.text[:200]
    sent = await api.post(f"/v1/coach/bookings/{bid}/refund-sent", headers=keyed(await on_the_phone(teacher)), json={})
    assert sent.status_code == 200, sent.text[:200]
    for viewer in (teacher, maya):
        refunds = [r for r in await _hints(api, viewer, "Group lesson") if (r["id"] or "").startswith("directRefund:")]
        assert len(refunds) > 0
        for row in refunds:
            assert row["group"] is True
