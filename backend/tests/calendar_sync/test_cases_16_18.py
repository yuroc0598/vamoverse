from __future__ import annotations

from uuid import uuid4

import httpx

from app.core import db, settings
from app.domains.calendar.service.feed import feed_items
from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_05_10 import lesson_on, move_to, setup_pair, setup_private

GOOGLE_TENNIS = "tennis-g1"


async def test_16_provider_side_edits_never_come_back(api: httpx.AsyncClient, double: str) -> None:
    teacher, person, headers, booking_id, want = await setup_private(api, double)
    assert want > 0
    before = await feed_items(db.db, person["userId"])
    [first] = flows.page_events(double)[("google", GOOGLE_TENNIS)][:1]
    fields = {"summary": "Changed at the provider"}
    flows.admin(double, "/admin/event", {"provider": "google", "calendar": GOOGLE_TENNIS, "id": first["ref"], "op": "patch", "fields": fields})
    for event in flows.page_events(double)[("google", GOOGLE_TENNIS)]:
        flows.admin(double, "/admin/event", {"provider": "google", "calendar": GOOGLE_TENNIS, "id": event["ref"], "op": "delete"})
    assert flows.page_events(double).get(("google", GOOGLE_TENNIS), []) == []
    extra = await lesson_on(api, teacher, 8, "11:00", "Court C", "Spare clinic")
    made = await api.post("/v1/bookings", headers={**headers, "Idempotency-Key": uuid4().hex}, json={"sessionId": extra})
    assert made.status_code == 201, made.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, 1)
    assert all("Changed at the provider" not in e["title"] for e in seen)
    after = await feed_items(db.db, person["userId"])
    assert [(i["uid"], i["title"]) for i in after if i["uid"] in {b["uid"] for b in before}] == [(i["uid"], i["title"]) for i in before]
    await move_to(api, teacher, booking_id, 6, "10:00")
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)


async def setup_family(api: httpx.AsyncClient, double: str):
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah", 2016)
    leo = await world.junior(dave, "Leo", 2018)
    group = await world.lesson(teacher, audience="all", capacity=8, title="Family clinic")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    await world.booked(dave, session["id"], playerIds=[noah["id"]])
    await world.booked(dave, session["id"], playerIds=[leo["id"]])
    solo = await world.lesson(teacher, kind="private", audience="all", capacity=1, title="Solo hour", startDate=world.in_days(4))
    [solo_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [solo["offering"]["id"]])
    await world.booked(dave, solo_session["id"], playerIds=[leo["id"]])
    stranger = await world.player("Zoe Hall")
    await world.booked(stranger, session["id"])
    headers = await on_the_phone(dave)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    return teacher, dave, noah, leo, headers, str(session["id"])


async def test_17_two_children_share_one_entry_with_names_first(api: httpx.AsyncClient, double: str) -> None:
    _teacher, _dave, _noah, _leo, _headers, _session = await setup_family(api, double)
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    assert {e["title"] for e in seen} == {"Noah and Leo · Family clinic", "Leo · Solo hour"}
    notes = " ".join(e["note"] for e in seen)
    assert "Coach Alex Rivera" in notes, notes
    assert all("Zoe" not in e["title"] and "Zoe" not in e["note"] for e in seen)


async def test_17b_cancelling_one_place_keeps_one_entry(api: httpx.AsyncClient, double: str) -> None:
    _teacher, _dave, noah, _leo, headers, session_id = await setup_family(api, double)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    [booking] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_name LIKE 'Noah%'", [session_id])
    cancelled = await api.post(
        f"/v1/bookings/{booking['id']}/cancel",
        headers={**headers, "Idempotency-Key": uuid4().hex},
        json={"playerIds": [noah["id"]], "reasonKey": "sick"},
    )
    assert cancelled.status_code == 200, cancelled.text[:300]
    seen = await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    assert {e["title"] for e in seen} == {"Leo · Family clinic", "Leo · Solo hour"}


async def test_18_without_keys_nothing_is_offered(api: httpx.AsyncClient, double: str) -> None:
    settings.override({})
    person = await world.player()
    headers = await on_the_phone(person)
    answered = await api.get("/v1/calendar/connections", headers=headers)
    assert answered.status_code == 200, answered.text[:300]
    rows = {row["provider"]: row for row in answered.json()["providers"]}
    assert [rows[p]["available"] for p in ("google", "outlook")] == [False, False]
    assert [rows[p]["state"] for p in ("google", "outlook")] == ["not_connected", "not_connected"]
    denied = await api.post("/v1/calendar/connections/google/authorization", headers=headers, json={"client": "web"})
    assert denied.status_code == 503, denied.text[:300]
    assert denied.json()["error"]["details"]["reason"] == "calendar_not_configured"
    assert flows.provider_hits(double, "google") == 0
    assert flows.provider_hits(double, "outlook") == 0


async def test_delete_account_forgets_tokens_links_and_jobs(api: httpx.AsyncClient, double: str) -> None:
    from app.domains.calendar_sync.service import forget

    _teacher, person, headers, _booking, want = await setup_pair(api, double)
    assert want > 0
    await forget(person["userId"])
    assert (await flows.row_of(api, headers, "google"))["state"] == "not_connected"
    assert any(c["path"] == "/google/revoke" for c in flows.calls(double))
    await forget(person["userId"])
