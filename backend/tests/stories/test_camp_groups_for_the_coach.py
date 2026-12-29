import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import camp_with_two_groups, coach_who_takes_cash


async def test_camp_move_into_full_group_keeps_limit(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1)
    await c["join"]("Bo Lee", c["two"])
    _, ann_id = await c["join"]("Ann Ray", c["whole"])
    targets = await api.get(f"/v1/host/registrations/{ann_id}/move-targets", headers=headers)
    assert targets.status_code == 200, targets.text[:200]
    target = next(t for t in targets.json()["targets"] if t["optionId"] == c["two"])
    assert target["allowed"] is True and target["full"] is True
    assert re.fullmatch(r"Two days is full \(1 spot\)\. Move Ann anyway\? That makes 2 players\. .+", target["confirm"])
    moved = await api.post(f"/v1/host/registrations/{ann_id}/move", headers=headers, json={"toOptionId": c["two"]})
    assert moved.status_code in (200, 201), moved.text[:200]
    assert moved.json()["message"] == "Ann moved to Two days. Ann Ray was told and asked to pay $200."
    [option] = await _db.db.query("SELECT capacity FROM event_options WHERE id = $1", [c["two"]])
    assert option["capacity"] == 1


async def test_camp_group_details_and_money_names_payer(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1, "juniors")
    view = await api.get(f"/v1/host/events/{c['eventId']}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    two = next(o for o in view.json()["options"] if o["id"] == c["two"])
    assert two["seatsText"] == "1 spot left"
    assert re.fullmatch(
        r"[A-Z][a-z]{2}–[A-Z][a-z]{2} · [A-Z][a-z]{2} \d{1,2}–\d{1,2} · \$200 · 1 spot left"
        r"|[A-Z][a-z]{2}–[A-Z][a-z]{2} · [A-Z][a-z]{2} \d{1,2} – [A-Z][a-z]{2} \d{1,2} · \$200 · 1 spot left",
        two["summary"],
    )
    dave, _ = await help.player("Dave Kim")
    [mia] = await help.kids(dave, ("Mia Kim",), tier="orange_ball")
    await help.make_client(api, teacher, dave)
    signed = await api.post(
        f"/v1/events/{c['eventId']}/registrations",
        headers=await on_the_phone(dave),
        json={
            "optionId": c["whole"],
            "playerId": mia["id"],
            "entries": [{"playerId": mia["id"], "optionId": c["whole"]}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    reg_id = signed.json()["registrations"][0]["id"]
    marked = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=headers, json={"method": "cash"})
    assert marked.status_code == 200, marked.text[:200]
    removed = await api.post(f"/v1/host/registrations/{reg_id}/remove", headers=headers, json={"refund": "full"})
    assert removed.status_code in (200, 201), removed.text[:200]
    assert removed.json()["message"] == "Removed Mia Kim. Send Dave Kim $300 back in cash."
    rows = await api.get(f"/v1/host/events/{c['eventId']}/registrations", headers=headers)
    assert rows.status_code == 200, rows.text[:200]
    row = next(r for r in rows.json()["items"] if r["registrationId"] == reg_id)
    assert row["whoText"] == "Mia Kim · parent Dave Kim"
    assert row["paymentText"] == "$300 to send back in cash"
    assert row["refundDirect"]["confirm"] == "Did you send Dave Kim $300 in cash?"


async def test_week_card_camp_hours_after_signup(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    start = world.in_days(1)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Holiday Mini Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [{"label": "All days", "priceCents": 30000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]

    start_weekday = world.api_weekday(world.in_days(0))

    async def week() -> dict:
        weeks = await api.get("/v1/coach/calendar/weeks", headers=headers, params={"from": world.in_days(0), "count": 1, "weekStart": start_weekday})
        assert weeks.status_code == 200, weeks.text[:200]
        return weeks.json()["weeks"][0]

    assert (await week())["notBooked"] == "Not booked yet: Holiday Mini Camp (no sign-ups yet)"
    assert (await week())["hours"] is None
    assert (await week())["events"] is None
    assert (await week())["emptyText"] is None
    ann, _ = await help.player("Ann Ray")
    [ann_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ann["userId"]])
    option = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"][0]["id"]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(ann),
        json={
            "optionId": option,
            "playerId": ann_player["id"],
            "entries": [{"playerId": ann_player["id"], "optionId": option}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    filled = await week()
    assert filled["hours"] == "9 h on court"
    assert re.fullmatch(
        r"Holiday Mini Camp · [A-Z][a-z]{2} [0-9]{1,2}(, [0-9]{4})?(–[0-9]{1,2}| – [A-Z][a-z]{2} [0-9]{1,2}(, [0-9]{4})?)",
        filled["events"],
    )
    assert filled["notBooked"] is None


async def test_camp_edit_keeps_group_limits_and_days(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    start = world.in_days(10)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Junior Camp",
            "audience": "adults",
            "capacity": 12,
            "schedule": {"startDate": start, "endDate": world.in_days(14), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [
                {"label": "Whole week", "priceCents": 42500},
                {"label": "Mon–Wed", "priceCents": 27000, "capacity": 1, "dates": [start, world.in_days(11), world.in_days(12)]},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    options = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"]
    assert [o["groupCapacity"] for o in options] == [None, 1]
    mia, _ = await help.player("Mia Kim")
    ava, _ = await help.player("Ava Patel")
    for person in (mia, ava):
        [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=await on_the_phone(person),
            json={
                "optionId": options[1]["id"],
                "playerId": mine["id"],
                "entries": [{"playerId": mine["id"], "optionId": options[1]["id"]}],
                "photoConsent": True,
                "method": "cash",
            },
        )
        assert signed.status_code == 201, signed.text[:300]
    [ava_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [ava["userId"]])

    async def state() -> list:
        return await _db.db.query("SELECT capacity, cardinality(day_ids) AS days FROM event_options WHERE event_id = $1 ORDER BY position", [event_id])

    async def ava_status() -> str:
        [row] = await _db.db.query("SELECT status FROM event_registrations WHERE player_id = $1", [ava_player["id"]])
        return row["status"]

    assert [(r["capacity"], r["days"]) for r in await state()] == [(None, 5), (1, 3)]
    assert await ava_status() == "waitlisted"
    updated = await api.patch(f"/v1/host/events/{event_id}", headers=headers, json={"description": "Bring water and a hat."})
    assert updated.status_code in (200, 201), updated.text[:200]
    assert [(r["capacity"], r["days"]) for r in await state()] == [(None, 5), (1, 3)]
    stripped = [{"id": o["id"], "label": o["label"], "priceCents": o["priceCents"]} for o in options]
    updated = await api.patch(f"/v1/host/events/{event_id}", headers=headers, json={"description": "Bring water.", "options": stripped})
    assert updated.status_code in (200, 201), updated.text[:200]
    assert [(r["capacity"], r["days"]) for r in await state()] == [(None, 5), (1, 3)]
    assert await ava_status() == "waitlisted"
    nulled = [{"id": o["id"], "label": o["label"], "priceCents": o["priceCents"], "capacity": None} for o in options]
    updated = await api.patch(f"/v1/host/events/{event_id}", headers=headers, json={"options": nulled})
    assert updated.status_code in (200, 201), updated.text[:200]
    assert (await state())[1]["capacity"] is None
    assert await ava_status() != "waitlisted"


async def test_camp_limit_cannot_drop_below_taken(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 2)
    await c["join"]("Bo Lee", c["two"])
    await c["join"]("Cy Park", c["two"])

    def options(patch):
        return [
            {"id": c["whole"], "label": "Whole camp", "priceCents": 30000},
            {"id": c["two"], "label": "Two days", "priceCents": 20000, **patch},
        ]

    bad = await api.patch(f"/v1/host/events/{c['eventId']}", headers=headers, json={"options": options({"capacity": 1})})
    assert bad.status_code == 409, bad.text[:200]
    assert bad.json()["error"]["message"] == "2 people are in Two days; its limit can’t go below that."
    assert bad.json()["error"]["details"]["reason"] == "capacity_below_taken"
    good = await api.patch(f"/v1/host/events/{c['eventId']}", headers=headers, json={"options": options({"capacity": 2})})
    assert good.status_code in (200, 201), good.text[:200]


async def test_edit_with_gaps_keeps_exact_days(api: httpx.AsyncClient) -> None:
    _teacher, headers = await coach_who_takes_cash(api)
    made = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Camp",
            "audience": "adults",
            "capacity": 12,
            "schedule": {"startDate": world.in_days(20), "endDate": world.in_days(32), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["cash"],
            "options": [
                {"label": "Week 1", "priceCents": 30000, "dates": [world.in_days(20), world.in_days(21), world.in_days(22), world.in_days(32)]},
                {"label": "Week 2", "priceCents": 30000, "dates": [world.in_days(27), world.in_days(28), world.in_days(29)]},
            ],
        },
    )
    assert made.status_code in (200, 201), made.text[:300]
    event_id = made.json()["event"]["id"]

    async def dates() -> list[list[str]]:
        rows = await _db.db.query(
            "SELECT ARRAY(SELECT d.date::text FROM event_days d WHERE d.id = ANY(o.day_ids) ORDER BY d.date) AS dates "
            "FROM event_options o WHERE o.event_id = $1 ORDER BY o.position",
            [event_id],
        )
        return [r["dates"] for r in rows]

    was = await dates()
    assert was[0] == [world.in_days(20), world.in_days(21), world.in_days(22), world.in_days(32)]
    view = await api.get(f"/v1/host/events/{event_id}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    edited = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=headers,
        json={"title": "Summer Camp 2", "options": [{"id": o["id"], "label": o["label"], "priceCents": o["priceCents"]} for o in view.json()["options"]]},
    )
    assert edited.status_code == 200, edited.text[:200]
    assert await dates() == was


async def test_camp_signup_and_student_page_use_group_dates(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1)
    bo_person, bo_id = await c["join"]("Bo Lee", c["two"])
    detail = await api.get(f"/v1/registrations/{bo_id}", headers=await on_the_phone(bo_person))
    assert detail.status_code == 200, detail.text[:200]
    assert re.fullmatch(r"Camp · Two days · [A-Z][a-z]{2} [0-9]{1,2}(–[0-9]{1,2}| – [A-Z][a-z]{2} [0-9]{1,2})", detail.json()["groupLine"])
    clients = await api.get("/v1/coach/clients", headers=headers)
    assert clients.status_code == 200, clients.text[:200]
    student = next((x for x in clients.json()["items"] if x["playerName"] == "Bo Lee"), None)
    if student is not None:
        page = await api.get(f"/v1/coach/clients/{student['playerId']}", headers=headers)
        assert page.status_code == 200, page.text[:200]
        assert page.json()["camps"][0]["title"] == "Camp"
