import re
from datetime import date, timedelta

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers, provider


async def _family_one(api: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    parent = await world.player("Dave Kim")
    [kid] = [await world.junior(parent, "Noah Kim", 2015)]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    return await on_the_phone(parent), kid["id"]


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str]) -> tuple[str, str]:
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "title": "Winter Junior Camp",
            "audience": "all",
            "capacity": 20,
            "locationName": "Central Park Courts",
            "schedule": {"startDate": _in(9), "endDate": _in(11), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Whole camp", "priceCents": 15000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    assert (await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))).is_success
    return event_id, created.json()["options"][0]["id"]


async def _paid_reg(api: httpx.AsyncClient, parent: dict[str, str], event_id: str, option_id: str, player_id: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return made.json()["registration"]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def test_takeoff_days_preview_and_confirm(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id = await _family_one(api)
    reg_id = await _paid_reg(api, parent, event_id, option_id, noah_id)
    [first, second, _third] = await _day_ids(event_id)
    preview = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [first, second]})
    assert preview.is_success, preview.text[:300]
    body = preview.json()
    assert [d["dayId"] for d in body["days"]] == [first, second]
    assert all(d["shareCents"] == 5000 and d["refundedCents"] > 5000 and d["back"]["totalCents"] > 0 for d in body["days"])
    assert body["version"]
    done = await api.post(
        f"/v1/host/registrations/{reg_id}/days/takeoff", headers=keyed(coach), json={"dayIds": [first, second], "version": body["version"], "reasonKey": "sick"}
    )
    assert done.is_success, done.text[:300]
    out = done.json()
    assert [r["dayId"] for r in out["results"]] == [first, second]
    assert out["wholeRemoved"] is False
    assert out["registration"]["priceCents"] == 5000
    assert "Noah Kim is off" in out["message"]
    [row] = await db.db.query("SELECT day_ids FROM event_registrations WHERE id = $1", [reg_id])
    assert row["day_ids"] == [_third]


async def test_takeoff_days_needs_reason_and_version(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id = await _family_one(api)
    reg_id = await _paid_reg(api, parent, event_id, option_id, noah_id)
    [first, *_] = await _day_ids(event_id)
    bare = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff", headers=keyed(coach), json={"dayIds": [first]})
    assert bare.status_code in (400, 422), bare.text[:300]
    stale = await api.post(
        f"/v1/host/registrations/{reg_id}/days/takeoff", headers=keyed(coach), json={"dayIds": [first], "version": "stale", "reasonKey": "sick"}
    )
    assert stale.status_code == 409, stale.text[:300]
    [row] = await db.db.query("SELECT day_ids FROM event_registrations WHERE id = $1", [reg_id])
    assert sorted(row["day_ids"]) == sorted(await _day_ids(event_id))


async def _took_lines() -> list[dict]:
    return await db.db.query(
        "SELECT audience, body, update_detail AS detail FROM messages WHERE kind = 'update' AND update_kind = 'camp_took_off' ORDER BY audience, body"
    )


async def test_281_takeoff_day_writes_chat_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id = await _family_one(api)
    reg_id = await _paid_reg(api, parent, event_id, option_id, noah_id)
    [first, *_] = await _day_ids(event_id)
    preview = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [first]})
    done = await api.post(
        f"/v1/host/registrations/{reg_id}/days/takeoff",
        headers=keyed(coach),
        json={"dayIds": [first], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    lines = await _took_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    bodies = {line["audience"]: line["body"] for line in lines}
    assert bodies["coach"].startswith("You took Noah off Winter Junior Camp on ") and bodies["coach"].endswith(" at 9 AM."), bodies
    assert bodies["others"].startswith("Alex took Noah off Winter Junior Camp on ") and bodies["others"].endswith(" at 9 AM."), bodies
    assert all("Sick" in (line["detail"] or "") for line in lines), lines
    seen = await db.db.query(
        "SELECT m.body FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE m.kind = 'update' AND m.update_kind = 'camp_took_off' AND c.kind <> 'direct'"
    )
    assert seen == []


async def test_281_takeoff_days_write_one_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id = await _family_one(api)
    reg_id = await _paid_reg(api, parent, event_id, option_id, noah_id)
    [first, second, _third] = await _day_ids(event_id)
    preview = await api.post(f"/v1/host/registrations/{reg_id}/days/takeoff-preview", headers=keyed(coach), json={"dayIds": [first, second]})
    done = await api.post(
        f"/v1/host/registrations/{reg_id}/days/takeoff",
        headers=keyed(coach),
        json={"dayIds": [first, second], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.is_success, done.text[:300]
    lines = await _took_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    assert all("off Winter Junior Camp on " in line["body"] for line in lines), lines


async def test_281_takeoff_whole_camp_writes_chat_line(api: httpx.AsyncClient, database: db.Db) -> None:
    coach, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    parent, noah_id = await _family_one(api)
    reg_id = await _paid_reg(api, parent, event_id, option_id, noah_id)
    done = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers=keyed(coach), json={"refund": "full"})
    assert done.is_success, done.text[:300]
    lines = await _took_lines()
    assert [line["audience"] for line in lines] == ["coach", "others"], lines
    assert all("off Winter Junior Camp on " in line["body"] for line in lines), lines
