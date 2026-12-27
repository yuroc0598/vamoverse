from __future__ import annotations

import httpx

from tests import world
from tests.api.people import on_the_phone
from tests.calendar_sync import flows
from tests.calendar_sync.test_cases_01_04 import booked_private
from tests.calendar_sync.test_cases_05_10 import move_to

GOOGLE_TENNIS = "tennis-g1"
FOREIGN = {"dentist-f1", "meeting-f1", "EVT-DENTIST", "EVT-MEETING"}


def own(events: list[dict[str, str]]) -> list[dict[str, str]]:
    return [e for e in events if e["ref"] not in FOREIGN]


def collections(calls: list[dict]) -> list[dict]:
    found = []
    for call in calls:
        if call["method"] != "GET":
            continue
        path = call["path"]
        if path.startswith("/google/calendar/v3/calendars/") and path.endswith("/events") and path.count("/") == 5:
            found.append(call)
        if path.startswith("/outlook/v1.0/me/calendars/") and path.endswith("/events") and path.count("/") == 6:
            found.append(call)
    return found


async def test_19_never_reads_other_events(api: httpx.AsyncClient, double: str) -> None:
    flows.admin(double, "/admin/seed-foreign", {})
    before = flows.page_events(double)
    assert {e["ref"] for e in before[("google", "primary")]} == {"dentist-f1"}
    assert {e["ref"] for e in before[("google", GOOGLE_TENNIS)]} == {"meeting-f1"}
    teacher, person = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    booking_id = await booked_private(api, teacher, person)
    headers = await on_the_phone(person)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    await move_to(api, teacher, booking_id, 6, "10:00")
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    switched = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": "primary"})
    assert switched.json()["state"] == "connected", switched.text[:300]
    await flows.wait_events(double, "google", "primary", 2)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 1)
    back = await api.put("/v1/calendar/connections/google", headers=headers, json={"calendar": GOOGLE_TENNIS})
    assert back.json()["state"] == "connected", back.text[:300]
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    removed = await api.delete("/v1/calendar/connections/google", headers=headers)
    assert removed.json()["state"] == "not_connected", removed.text[:300]
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 1)
    await flows.connect(api, headers, double, "google", GOOGLE_TENNIS)
    await flows.wait_events(double, "google", GOOGLE_TENNIS, 2)
    seen = flows.calls(double)
    assert collections(seen) == []
    touched = [c for c in seen if any(foreign in c["path"] for foreign in FOREIGN)]
    assert touched == []
    after = flows.page_events(double)
    for key in (("google", "primary"), ("google", GOOGLE_TENNIS), ("outlook", "cal-default"), ("outlook", "cal-tennis")):
        assert [e for e in after.get(key, []) if e["ref"] in FOREIGN] == [e for e in before.get(key, []) if e["ref"] in FOREIGN]
    assert len(own(after[("google", GOOGLE_TENNIS)])) == 1
