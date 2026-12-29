import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone

ZONE = "America/Los_Angeles"


async def _camp(api: httpx.AsyncClient, kind: str = "camp") -> dict:
    coach = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [coach["providerId"]])
    await db.db.query(
        "UPDATE providers SET stripe_account_id = 'acct_view1', charges_enabled = true, payouts_enabled = true WHERE id = $1", [coach["providerId"]]
    )
    start = world.in_days(10)
    camp = await world.camp(
        coach,
        title="Winter Junior Camp" if kind == "camp" else "Saturday Showdown",
        kind=kind,
        audience="juniors" if kind == "camp" else "all",
        methods=["card", "venmo"],
        capacity=10,
        ageMin=8 if kind == "camp" else None,
        ageMax=14 if kind == "camp" else None,
        schedule={"startDate": start, "endDate": world.in_days(12), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[
            {"label": "All three days", "priceCents": 24000}
            if kind == "camp"
            else {"label": "Open singles", "priceCents": 3000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}
        ],
    )
    dave = await world.player("Dave View")
    if kind == "camp":
        junior = await world.junior(dave, "Noah View", world.now_utc().year - 10)
        await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [junior["id"]])
        player_id = junior["id"]
    else:
        player_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [dave["userId"]]))[0]["id"]
    signed = await world.registered(dave, camp, optionId=camp["options"][0]["id"], playerId=player_id, photoConsent=True, method="venmo")
    return {"coach": coach, "dave": dave, "event": camp["event"]["id"], "registrations": signed["registrations"]}


async def _event_dests(api: httpx.AsyncClient, person) -> list:
    page = await api.get("/v1/money/ledger", headers=await on_the_phone(person), params={"timezone": ZONE})
    assert page.status_code == 200, page.text[:200]
    return [r["destination"] for r in page.json()["pending"] if (r["destination"] or {}).get("kind") == "event"]


async def test_camp_day_page_for_organizer_signup_for_family(api: httpx.AsyncClient) -> None:
    f = await _camp(api)
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1", [f["event"]])
    coach_dests = await _event_dests(api, f["coach"])
    assert len(coach_dests) > 0
    assert all(d["path"] == f"/events/{f['event']}/days/{day['id']}" for d in coach_dests)
    await db.db.query(
        "UPDATE event_days SET starts_at = starts_at - interval '11 days', ends_at = ends_at - interval '11 days' WHERE event_id = $1", [f["event"]]
    )
    [coming] = await db.db.query(
        "SELECT id FROM event_days WHERE event_id = $1 AND status = 'scheduled' AND ends_at > now() ORDER BY starts_at LIMIT 1", [f["event"]]
    )
    moved = await _event_dests(api, f["coach"])
    assert len(moved) > 0
    assert all(d["path"] == f"/events/{f['event']}/days/{coming['id']}" for d in moved)
    dave_dests = await _event_dests(api, f["dave"])
    assert len(dave_dests) > 0
    assert all(d["path"].startswith("/r/") for d in dave_dests)


async def test_to_pay_keeps_signup_link(api: httpx.AsyncClient) -> None:
    f = await _camp(api)
    found = await api.get("/v1/payments/to-pay", headers=await on_the_phone(f["dave"]))
    assert found.status_code == 200
    items = (found.json() or {}).get("items") or []
    assert len(items) > 0
    assert all(i["link"].startswith("/r/") for i in items)


async def test_match_links_without_day_page(api: httpx.AsyncClient) -> None:
    f = await _camp(api, kind="match")
    coach_dests = await _event_dests(api, f["coach"])
    assert len(coach_dests) > 0
    assert all(d["path"] == f"/events/{f['event']}" for d in coach_dests)
    dave_dests = await _event_dests(api, f["dave"])
    assert len(dave_dests) > 0
    assert all(d["path"].startswith("/r/") and not d["path"].startswith("/sessions/") for d in dave_dests)


async def test_day_less_camp_falls_back(api: httpx.AsyncClient) -> None:
    f = await _camp(api)
    await db.db.query("DELETE FROM event_days WHERE event_id = $1", [f["event"]])
    dests = await _event_dests(api, f["coach"])
    assert len(dests) > 0
    assert all(d["path"] == f"/events/{f['event']}" for d in dests)
