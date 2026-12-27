import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _teacher() -> tuple[dict, dict[str, str]]:
    teacher = await world.coach()
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera', zelle_contact = 'alex@example.com',"
        " charges_enabled = true, stripe_account_id = 'acct_rep' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _camp(teacher: dict, methods: list[str]) -> tuple[str, str]:
    start = (date.today() + timedelta(days=5)).isoformat()
    end = (date.today() + timedelta(days=6)).isoformat()
    made = await world.camp(
        teacher,
        locationName="Central Park Courts",
        title="Winter Junior Camp",
        audience="all",
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        methods=methods,
        options=[{"label": "Whole camp", "priceCents": 20000}],
    )
    return made["event"]["id"], made["options"][0]["id"]


async def _dave() -> tuple[dict[str, str], str, str]:
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2014)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    return await on_the_phone(parent), noah["id"], leo["id"]


async def _register(api: httpx.AsyncClient, dave: dict[str, str], event_id: str, option_id: str, player_id: str, method: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(dave), json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": method}
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["registration"]["id"]


async def _report(api: httpx.AsyncClient, dave: dict[str, str], reg_id: str) -> None:
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(dave), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]


async def _pay_card(api: httpx.AsyncClient, dave: dict[str, str], event_id: str, option_id: str, player_id: str) -> None:
    made = await api.post(
        f"/v1/events/{event_id}/registrations", headers=keyed(dave), json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"}
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]


async def _day_preview(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> dict:
    [day] = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    seen = await api.get(f"/v1/host/events/{event_id}/days/{day['id']}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


async def test_reported_camp_day_shows_one_joined_line(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    event_id, option_id = await _camp(teacher, ["venmo"])
    dave, noah_id, leo_id = await _dave()
    for kid in (noah_id, leo_id):
        await _report(api, dave, await _register(api, dave, event_id, option_id, kid, "venmo"))
    preview = await _day_preview(api, coach, event_id)
    assert preview["question"]["reportedPayments"] == [{"name": "Dave", "amountCents": 20000}]
    [dave_row] = [f for f in preview["question"]["families"] if f["name"].startswith("Dave")]
    assert dave_row["lines"] == [
        {"way": "direct", "method": "venmo", "amountCents": 20000, "priceCents": None, "cardFeeCents": None, "lessons": None, "ifArrived": True}
    ]
    assert preview["question"]["coachCents"] == 0


async def test_reported_plus_card_paid_shows_two_lines(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    event_id, option_id = await _camp(teacher, ["venmo", "card"])
    dave, noah_id, leo_id = await _dave()
    await _report(api, dave, await _register(api, dave, event_id, option_id, noah_id, "venmo"))
    await _pay_card(api, dave, event_id, option_id, leo_id)
    preview = await _day_preview(api, coach, event_id)
    [dave_row] = [f for f in preview["question"]["families"] if f["name"].startswith("Dave")]
    assert len(dave_row["lines"]) == 2, dave_row["lines"]
    assert [line.get("ifArrived", False) for line in dave_row["lines"]] == [False, True]
    assert {line["way"] for line in dave_row["lines"]} == {"card", "direct"}


async def test_reported_lesson_line_marks_if_arrived(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    parent = await world.player("Maya Chen")
    [me] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [parent["userId"]])
    day = (date.today() + timedelta(days=5)).isoformat()
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=3500, methods=["venmo"], audience="adults", startDate=day, startTime="09:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    mine = await on_the_phone(parent)
    made = await api.post("/v1/bookings", headers=keyed(mine), json={"sessionId": session["id"], "playerIds": [me["id"]], "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    sent = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/mark-sent", headers=keyed(mine), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    seen = await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=coach)
    assert seen.status_code == 200, seen.text[:300]
    [maya_row] = [f for f in seen.json()["question"]["families"] if "Maya" in f["name"]]
    [line] = [line for line in maya_row["lines"] if line["way"] == "direct"]
    assert line["ifArrived"] is True
    assert line["amountCents"] == 3500


async def test_reported_day_uses_claim_method(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    for method in ("venmo", "zelle"):
        event_id, option_id = await _camp(teacher, ["cash", "venmo", "zelle"])
        parent = await world.player(f"Clara {method}")
        kid = await world.junior(parent, f"Kid {method}", 2015)
        await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
        mine = await on_the_phone(parent)
        reg_id = await _register(api, mine, event_id, option_id, kid["id"], "cash")
        sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(mine), json={"method": method})
        assert sent.is_success, sent.text[:300]
        preview = await _day_preview(api, coach, event_id)
        [row] = [f for f in preview["question"]["families"] if f["name"].startswith("Clara")]
        [line] = [line for line in row["lines"] if line.get("ifArrived")]
        assert line["method"] == method, line
        assert line["amountCents"] == 10000


async def test_unreported_day_keeps_open_bill(api: httpx.AsyncClient) -> None:
    teacher, coach = await _teacher()
    event_id, option_id = await _camp(teacher, ["cash"])
    parent = await world.player("Nina Cash")
    kid = await world.junior(parent, "Kid Cash", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(parent)
    await _register(api, mine, event_id, option_id, kid["id"], "cash")
    preview = await _day_preview(api, coach, event_id)
    [row] = [f for f in preview["question"]["families"] if "Nina" in f["name"]]
    assert [line for line in row["lines"] if line.get("ifArrived")] == []
    assert [line["way"] for line in row["lines"]] == ["open"]
