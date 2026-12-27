import re
from datetime import date
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.shared.time import format_date_time
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _setup(api: httpx.AsyncClient, move: bool) -> dict:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    camp = await world.camp(
        teacher,
        title="Winter Junior Camp",
        audience="all",
        methods=["card"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    event_id = camp["event"]["id"]
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    made = await world.registered(parent, camp, playerId=noah["id"], method="card")
    reg_id = made["registration"]["id"]
    [pay] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1", [reg_id])
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": pay["id"]})
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3
    if move:
        await db.db.query(
            "UPDATE event_days SET starts_at = $2 + interval '6 hours', ends_at = $2 + interval '7 hours',"
            " date = (($2 + interval '6 hours') AT TIME ZONE 'America/Los_Angeles')::date,"
            " moved_from_start = $3 WHERE id = $1",
            [days[0]["id"], days[2]["starts_at"], days[0]["starts_at"]],
        )
    return {"coach": coach, "dave": await on_the_phone(parent), "event_id": event_id, "parent": parent}


async def _cancel(api: httpx.AsyncClient, coach: dict[str, str], event_id: str, day_id: str) -> None:
    seen = await api.get(f"/v1/host/events/{event_id}/days/{day_id}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    done = await api.post(
        f"/v1/host/events/{event_id}/days/{day_id}/cancel", headers=keyed(coach), json={"version": seen.json()["question"]["version"], "reasonKey": "weather"}
    )
    assert done.status_code == 200, done.text[:400]


async def _texts(api: httpx.AsyncClient, ctx: dict) -> tuple[str, str, str, str, str]:
    [msg] = await db.db.query("SELECT body FROM messages WHERE event_key LIKE 'camp_day_cancelled:%' AND audience = 'others' ORDER BY created_at DESC LIMIT 1")
    [note] = await db.db.query(
        "SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.day_cancelled' ORDER BY created_at DESC LIMIT 1",
        [ctx["parent"]["userId"]],
    )
    ledger = await api.get("/v1/money/ledger", headers=ctx["dave"])
    rows = [r for m in ledger.json().get("completed", []) for r in m.get("rows", []) if r.get("state") == "refunded"]
    assert len(rows) == 1
    return msg["body"], note["title"], note["body"], rows[0]["forText"], rows[0]["whenText"]


def _dated(day_id: str, tz: str, days: list[dict]) -> str:
    [day] = [d for d in days if d["id"] == day_id]
    return format_date_time(day["starts_at"], tz, {"hour": None, "minute": None})


async def test_cancelled_second_session_names_its_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, True)
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [ctx["event_id"]])
    [moved] = [d for d in days if d["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).hour == 15]
    await _cancel(api, ctx["coach"], ctx["event_id"], moved["id"])
    [tz] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [ctx["event_id"]])
    dated = _dated(moved["id"], tz["timezone"], days)
    weekday = date.fromisoformat(world.in_days(4)).strftime("%A")
    chat, title, body, for_text, when_text = await _texts(api, ctx)
    assert chat == f"Alex cancelled Winter Junior Camp on {weekday} at 3 PM."
    assert title == f"Winter Junior Camp: {dated} at 3 PM is cancelled"
    assert body == f"Noah Kim · {dated} at 3 PM (Weather). $51.59 is on its way back to you."
    assert for_text == f"For {dated} at 3 PM"
    assert when_text == f"{dated} at 3 PM"


async def test_cancelled_first_session_names_its_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, True)
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [ctx["event_id"]])
    [first] = [d for d in days if d["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).hour == 9 and d["starts_at"] > days[0]["starts_at"]]
    await _cancel(api, ctx["coach"], ctx["event_id"], first["id"])
    [tz] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [ctx["event_id"]])
    dated = _dated(first["id"], tz["timezone"], days)
    weekday = date.fromisoformat(world.in_days(4)).strftime("%A")
    chat, title, body, for_text, when_text = await _texts(api, ctx)
    assert chat == f"Alex cancelled Winter Junior Camp on {weekday} at 9 AM."
    assert title == f"Winter Junior Camp: {dated} at 9 AM is cancelled"
    assert body.startswith(f"Noah Kim · {dated} at 9 AM (Weather).")
    assert for_text == f"For {dated} at 9 AM"
    assert when_text == f"{dated} at 9 AM"


async def test_cancelled_lone_session_names_no_time(api: httpx.AsyncClient) -> None:
    ctx = await _setup(api, False)
    days = await db.db.query("SELECT id, starts_at FROM event_days WHERE event_id = $1 ORDER BY starts_at", [ctx["event_id"]])
    await _cancel(api, ctx["coach"], ctx["event_id"], days[1]["id"])
    [tz] = await db.db.query("SELECT timezone FROM events WHERE id = $1", [ctx["event_id"]])
    dated = _dated(days[1]["id"], tz["timezone"], days)
    weekday = date.fromisoformat(world.in_days(3)).strftime("%A")
    chat, title, body, for_text, when_text = await _texts(api, ctx)
    assert chat == f"Alex cancelled Winter Junior Camp on {weekday}."
    assert title == f"Winter Junior Camp: {dated} is cancelled"
    assert body.startswith(f"Noah Kim · {dated} (Weather).")
    assert for_text == f"For {dated}"
    assert when_text == dated
