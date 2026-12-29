from uuid import uuid4

import httpx

from app.core import db, settings
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import base_env, keyed


async def _join(api: httpx.AsyncClient, coach_headers: dict, who: dict) -> None:
    page = await api.get("/v1/coach/invite-page", headers=coach_headers, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post("/v1/me/coaches", headers={**keyed(await on_the_phone(who)), "Idempotency-Key": uuid4().hex}, json={"code": code}, timeout=120.0)
    assert joined.status_code == 201, joined.text[:300]


def _sorted(groups: list) -> list:
    return sorted([(g["offeringId"], g["title"]) for g in groups])


async def _page(api: httpx.AsyncClient, thead: dict, player_id: str) -> dict:
    response = await api.get(f"/v1/coach/clients/{player_id}", headers=thead, timeout=120.0)
    assert response.status_code == 200, response.text[:200]
    return response.json()


async def test_lists_current_groups_omits_private(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    maya, _ = await people.player("Maya Chen")
    await _join(api, thead, maya)
    group = await people.series(teacher, title="Wednesday Clinic", capacity=4, priceCents=0, methods=[], audience="all", startTime="18:00")
    solo = await people.series(teacher, kind="private", title="Solo", capacity=1, priceCents=0, methods=[], audience="all", startTime="07:00")
    for session_id in (group, solo):
        booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id}, timeout=120.0)
        assert booked.status_code == 201, booked.text[:300]
    [offering] = await database.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [group])
    assert _sorted((await _page(api, thead, maya["playerId"]))["groups"]) == [(offering["id"], "Wednesday Clinic")]
    [row] = (await api.get("/v1/coach/clients", headers=thead, timeout=120.0)).json()["items"]
    assert _sorted(row["groups"]) == [(offering["id"], "Wednesday Clinic")]


async def test_wall_past_fixture_future_counts(api: httpx.AsyncClient, database: db.Db) -> None:

    settings.override({**base_env(), "VAMO_FIXTURE_BUSINESS_NOW": "2026-12-01T00:25:00.000Z"})
    try:
        teacher, thead = await people.coach()
        await people.pay_methods(api, keyed(await on_the_phone(teacher)))
        maya, _ = await people.player("Maya Chen")
        await _join(api, thead, maya)
        session_id = await people.series(
            teacher, title="December Clinic", capacity=4, priceCents=0, methods=[], audience="all", startDate="2026-12-25", startTime="18:00"
        )
        booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": session_id}, timeout=120.0)
        assert booked.status_code == 201, booked.text[:300]
        await database.query("UPDATE sessions SET starts_at = starts_at - interval '4 days', ends_at = ends_at - interval '4 days' WHERE id = $1", [session_id])
        [offering] = await database.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [session_id])
        assert _sorted((await _page(api, thead, maya["playerId"]))["groups"]) == [(offering["id"], "December Clinic")]
    finally:
        settings.override(None)


async def test_excludes_ended_cancelled_invited_others(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, thead = await people.coach()
    await people.pay_methods(api, keyed(await on_the_phone(teacher)))
    other, _ = await people.coach("Sam Okafor")
    await people.pay_methods(api, keyed(await on_the_phone(other)))
    maya, _ = await people.player("Maya Chen")
    await _join(api, thead, maya)
    ended = await people.series(teacher, title="Old Group", capacity=4, priceCents=0, methods=[], audience="all", startTime="18:00")
    booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": ended}, timeout=120.0)
    assert booked.status_code == 201, booked.text[:300]
    cancelled = await api.post(
        f"/v1/coach/sessions/{ended}/cancel", headers={**thead, "Idempotency-Key": uuid4().hex}, json={"reasonKey": "weather"}, timeout=120.0
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    invited = await people.series(teacher, title="Invite Group", capacity=4, priceCents=0, methods=[], audience="all", startTime="19:00")
    added = await api.post(
        f"/v1/coach/sessions/{invited}/players",
        headers={**thead, "Idempotency-Key": uuid4().hex},
        json={"playerId": maya["playerId"]},
        timeout=120.0,
    )
    assert added.status_code == 201, added.text[:300]
    theirs = await people.series(other, title="Their Group", capacity=4, priceCents=0, methods=[], audience="all", startTime="18:00")
    await _join(api, keyed(await on_the_phone(other)), maya)
    other_booked = await api.post("/v1/bookings", headers=await on_the_phone(maya), json={"sessionId": theirs}, timeout=120.0)
    assert other_booked.status_code == 201, other_booked.text[:300]
    assert (await _page(api, thead, maya["playerId"]))["groups"] == []
    [row] = (await api.get("/v1/coach/clients", headers=thead, timeout=120.0)).json()["items"]
    assert row["groups"] == []
    [their_offering] = await database.query("SELECT offering_id AS id FROM sessions WHERE id = $1", [theirs])
    other_headers = keyed(await on_the_phone(other))
    assert _sorted((await _page(api, other_headers, maya["playerId"]))["groups"]) == [(their_offering["id"], "Their Group")]
