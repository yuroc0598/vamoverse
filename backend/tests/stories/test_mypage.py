import datetime

import httpx

from app.core import db
from tests import world
from tests.stories.conftest import keyed
from tests.stories.people import coach, player


async def page(api: httpx.AsyncClient, headers: dict) -> dict:
    got = await api.get("/v1/coach/page", headers=headers)
    assert got.status_code == 200, got.text[:300]
    return got.json()


async def update(api: httpx.AsyncClient, headers: dict, **changes) -> httpx.Response:
    return await api.patch("/v1/coach/page", headers=headers, json=changes)


async def settings(api: httpx.AsyncClient, headers: dict) -> dict:
    got = await api.get("/v1/coach/settings", headers=headers)
    assert got.status_code == 200, got.text[:200]
    return got.json()


async def test_mypage_defaults_and_settings_flags(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    body = await page(api, headers)
    assert body["showCredentials"] is True
    assert body["showUpcoming"] is True
    assert body["hiddenSessionIds"] == []
    flags = await settings(api, headers)
    assert flags["showCredentials"] is True
    assert flags["showUpcoming"] is True


async def test_mypage_toggles_sections_independently(api: httpx.AsyncClient, database: db.Db) -> None:
    _, headers = await coach("Alex Rivera")
    assert (await update(api, headers, showCredentials=False)).status_code == 200
    body = await page(api, headers)
    assert body["showCredentials"] is False and body["showUpcoming"] is True
    assert (await update(api, headers, showUpcoming=False)).status_code == 200
    body = await page(api, headers)
    assert body["showCredentials"] is False and body["showUpcoming"] is False
    assert (await update(api, headers, showCredentials=True, showUpcoming=True)).status_code == 200
    body = await page(api, headers)
    assert body["showCredentials"] is True and body["showUpcoming"] is True


async def test_mypage_hide_unhide_session(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    _, other_headers = await coach("Coach Sam")
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [group["offering"]["id"]])
    target = row["id"]
    [first] = [s for s in (await page(api, headers))["upcoming"] if s["id"] == target]
    assert first["hidden"] is False
    assert (await update(api, headers, hideSessionId=target)).status_code == 200
    body = await page(api, headers)
    assert body["hiddenSessionIds"] == [target]
    [hidden] = [s for s in body["upcoming"] if s["id"] == target]
    assert hidden["hidden"] is True
    assert (await update(api, headers, hideSessionId=target)).status_code == 200
    assert (await page(api, headers))["hiddenSessionIds"] == [target]
    assert (await update(api, headers, unhideSessionId=target)).status_code == 200
    body = await page(api, headers)
    assert body["hiddenSessionIds"] == []
    [shown] = [s for s in body["upcoming"] if s["id"] == target]
    assert shown["hidden"] is False
    refused = await update(api, other_headers, hideSessionId=target)
    assert refused.status_code == 404, refused.text[:200]
    refused = await update(api, headers, hideSessionId="ses_missing")
    assert refused.status_code == 404, refused.text[:200]
    refused = await update(api, other_headers, unhideSessionId=target)
    assert refused.status_code == 404, refused.text[:200]
    assert teacher["providerId"] is not None


async def test_mypage_upcoming_never_past(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    first = await world.lesson(teacher, capacity=4)
    await world.lesson(teacher, capacity=4)
    [past] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [first["offering"]["id"]])
    await db.db.query(
        "UPDATE sessions SET starts_at = now() - make_interval(days => 2),"
        " ends_at = now() - make_interval(days => 2) + make_interval(hours => 1) WHERE id = $1",
        [past["id"]],
    )
    body = await page(api, headers)
    assert len(body["upcoming"]) > 0
    assert past["id"] not in [s["id"] for s in body["upcoming"]]

    now = world.now_utc().timestamp()
    for s in body["upcoming"]:
        assert datetime.datetime.fromisoformat(s["startsAt"]).timestamp() > now - 60


async def test_mypage_flags_gate_public_page(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    [slug] = await db.db.query("SELECT slug FROM providers WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, capacity=4)
    saved = await api.post("/v1/coach/certifications", headers=keyed(headers), json={"name": "USPTA Elite", "yearEarned": 2020})
    assert saved.status_code == 201, saved.text[:300]

    async def public() -> dict:
        got = await api.get(f"/v1/coaches/{slug['slug']}/schedule")
        assert got.status_code == 200, got.text[:300]
        return got.json()

    before = await public()
    assert len(before["sessions"]) > 0
    assert len(before["provider"]["certifications"]) == 1
    first = before["sessions"][0]["id"]
    assert (await update(api, headers, hideSessionId=first)).status_code == 200
    hidden = await public()
    assert first not in [s["id"] for s in hidden["sessions"]]
    assert len(hidden["sessions"]) == len(before["sessions"]) - 1
    assert (await update(api, headers, showUpcoming=False)).status_code == 200
    assert (await public())["sessions"] == []
    assert (await update(api, headers, showUpcoming=True, showCredentials=False)).status_code == 200
    gated = await public()
    assert gated["provider"]["certifications"] == []
    assert len(gated["sessions"]) == len(before["sessions"]) - 1
    assert (await update(api, headers, showCredentials=True)).status_code == 200
    restored = await public()
    assert len(restored["provider"]["certifications"]) == 1
    assert len(restored["sessions"]) == len(before["sessions"]) - 1


async def test_mypage_hide_unhide_offering(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, title="Evening Clinic", visibility="public")
    offering_id = group["offering"]["id"]
    before = await page(api, headers)
    assert offering_id in [u["offeringId"] for u in before["upcoming"]]
    hid = await update(api, headers, hideOfferingId=offering_id)
    assert hid.json()["hiddenOfferingIds"] == [offering_id]
    during = await page(api, headers)
    assert offering_id not in [u["offeringId"] for u in during["upcoming"]]
    unhid = await update(api, headers, unhideOfferingId=offering_id)
    assert unhid.json()["hiddenOfferingIds"] == []
    after = await page(api, headers)
    assert offering_id in [u["offeringId"] for u in after["upcoming"]]


async def test_mypage_hide_offering_refusals(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, capacity=4)
    _, other_headers = await coach("Coach Blake")
    refused = await update(api, other_headers, hideOfferingId=group["offering"]["id"])
    assert refused.status_code == 404, refused.text[:200]
    assert "ffering" in refused.text
    refused = await update(api, headers, hideOfferingId="off_missing")
    assert refused.status_code == 404, refused.text[:200]
    assert "ffering" in refused.text


async def test_mypage_needs_a_coach(api: httpx.AsyncClient, database: db.Db) -> None:

    _, headers = await player("Page Visitor")
    assert (await api.get("/v1/coach/page", headers=headers)).status_code == 403
    assert (await update(api, headers, showUpcoming=False)).status_code == 403


async def test_mypage_hide_unhide_event(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, headers = await coach("Alex Rivera")
    made = await world.camp(teacher, title="Hidden camp")
    event_id = made["event"]["id"]
    hid = await update(api, headers, hideEventId=event_id)
    assert hid.status_code == 200, hid.text[:200]
    assert hid.json()["hiddenEventIds"] == [event_id]
    unhid = await update(api, headers, unhideEventId=event_id)
    assert unhid.json()["hiddenEventIds"] == []
    _, other_headers = await coach("Coach Blake")
    refused = await update(api, other_headers, hideEventId=event_id)
    assert refused.status_code == 404, refused.text[:200]
    refused = await update(api, headers, unhideEventId="evt_missing")
    assert refused.status_code == 404, refused.text[:200]
    refused = await update(api, headers, unhideOfferingId="off_missing")
    assert refused.status_code == 404, refused.text[:200]
