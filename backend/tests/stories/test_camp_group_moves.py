import asyncio
import re

import httpx

from app.core import db as _db
from tests.api.people import on_the_phone
from tests.stories import people as help
from tests.stories.coach_worlds import camp_with_two_groups, coach_who_takes_cash


async def test_camp_move_out_names_waiting_spot_winner(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1)
    _bo_person, bo_id = await c["join"]("Bo Lee", c["two"])
    await c["join"]("Ann Ray", c["two"])
    targets = await api.get(f"/v1/host/registrations/{bo_id}/move-targets", headers=headers)
    assert targets.status_code == 200, targets.text[:200]
    target = next(t for t in targets.json()["targets"] if t["optionId"] == c["whole"])
    assert target["confirm"] == (
        "Bo’s Two days spot is cancelled. Nothing was paid for Two days, so there’s nothing to refund. "
        "Then Bo Lee pays $300 for Whole camp. Ann Ray, who is waiting for Two days, is offered the spot."
    )
    rows = await api.get(f"/v1/host/events/{c['eventId']}/registrations", headers=headers)
    assert rows.status_code == 200, rows.text[:200]
    row = next(r for r in rows.json()["items"] if r["registrationId"] == bo_id)
    assert row["freedText"] == "Ann Ray, who is waiting for Two days, is offered the spot."
    summary = await api.get("/v1/coach/money/summary", headers=headers)
    assert summary.status_code == 200, summary.text[:200]
    assert next(o for o in summary.json()["owedEvents"] if o["playerName"] == "Bo Lee")["methodText"] == "Cash"


async def test_camp_move_messages_and_waitlist_opening(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1)
    bo_person, bo_id = await c["join"]("Bo Lee", c["two"])
    ann_person, _ = await c["join"]("Ann Ray", c["two"])
    moved = await api.post(f"/v1/host/registrations/{bo_id}/move", headers=headers, json={"toOptionId": c["whole"]})
    assert moved.status_code in (200, 201), moved.text[:200]
    assert moved.json()["message"] == "Bo moved to Whole camp. Bo Lee was told and asked to pay $300."
    [note] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.moved'", [bo_person["userId"]])
    assert note["title"] == "Alex moved Bo from Two days to Whole camp."
    [opened] = await _db.db.query("SELECT title, body FROM notifications WHERE user_id = $1 AND kind = 'event.waitlist_offered'", [ann_person["userId"]])
    assert opened["title"] == "A spot opened: Camp"
    assert "$200. Sign up by " in opened["body"]
    view = await api.get(f"/v1/host/events/{c['eventId']}", headers=headers)
    assert view.status_code == 200, view.text[:200]
    assert re.fullmatch(
        r"Two days · [A-Z][a-z]{2} [0-9]{1,2}–[0-9]{1,2} · \$200 · Full, join the waitlist|Two days · .+ · \$200 · Full, join the waitlist",
        view.json()["options"][1]["publicLine"],
    )
    summary = await api.get("/v1/coach/money/summary", headers=headers)
    assert summary.status_code == 200, summary.text[:200]
    assert all(o["methodText"] == "Cash" for o in summary.json()["owedEvents"])


async def test_kids_camp_waitlist_names_and_lines(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1, "juniors")
    dave, _ = await help.player("Dave Kim")
    [noah, mia] = await help.kids(dave, ("Noah Kim", "Mia Kim"), tier="green_ball")
    await _db.db.query("UPDATE players SET tier = 'orange_ball' WHERE id = $1", [mia["id"]])
    await _db.db.query("UPDATE players SET tier = NULL WHERE id = $1", [noah["id"]])
    await help.make_client(api, teacher, dave)
    mia_signed = await api.post(
        f"/v1/events/{c['eventId']}/registrations",
        headers=await on_the_phone(dave),
        json={"optionId": c["two"], "playerId": mia["id"], "entries": [{"playerId": mia["id"], "optionId": c["two"]}], "photoConsent": True, "method": "cash"},
    )
    assert mia_signed.status_code == 201, mia_signed.text[:300]
    mia_id = mia_signed.json()["registrations"][0]["id"]
    waiting = await api.post(
        f"/v1/events/{c['eventId']}/registrations",
        headers=await on_the_phone(dave),
        json={
            "optionId": c["two"],
            "playerId": noah["id"],
            "entries": [{"playerId": noah["id"], "optionId": c["two"]}],
            "photoConsent": True,
            "method": "cash",
        },
    )
    assert waiting.status_code == 201, waiting.text[:300]
    assert "Nothing is charged unless a spot opens" in waiting.json()["message"]
    [told] = await _db.db.query("SELECT title FROM notifications WHERE user_id = $1 AND kind = 'event.waitlisted'", [teacher["userId"]])
    assert told["title"] == "Noah Kim is waiting for Two days in Camp."
    detail = await api.get(f"/v1/registrations/{waiting.json()['registrations'][0]['id']}", headers=await on_the_phone(dave))
    assert detail.status_code == 200, detail.text[:200]
    assert detail.json()["headline"]["title"] == "On the waitlist · Nothing is charged unless a spot opens"
    signed = await api.get(f"/v1/registrations/{mia_id}", headers=await on_the_phone(dave))
    assert signed.status_code == 200, signed.text[:200]
    assert signed.json()["headline"]["title"] == "Signed up · pay Alex Rivera"
    targets = await api.get(f"/v1/host/registrations/{mia_id}/move-targets", headers=headers)
    assert targets.status_code == 200, targets.text[:200]
    assert "Full · 1 waiting" in [t["seatsText"] for t in targets.json()["targets"]]


async def test_two_moves_into_full_group_both_land(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 1)
    await c["join"]("Bo Lee", c["two"])
    _, ann_id = await c["join"]("Ann Ray", c["whole"])
    _, cy_id = await c["join"]("Cy Park", c["whole"])
    moved = await asyncio.gather(
        api.post(f"/v1/host/registrations/{ann_id}/move", headers=headers, json={"toOptionId": c["two"]}),
        api.post(f"/v1/host/registrations/{cy_id}/move", headers=headers, json={"toOptionId": c["two"]}),
    )
    assert [r.status_code for r in moved] == [200, 200]
    [row] = await _db.db.query(
        "SELECT capacity, (SELECT count(*)::int FROM event_registrations r WHERE r.option_id = o.id AND r.status = 'confirmed') AS taken "
        "FROM event_options o WHERE o.id = $1",
        [c["two"]],
    )
    assert row == {"capacity": 1, "taken": 3}


async def test_over_limit_move_and_admit_name_coach_limit(api: httpx.AsyncClient) -> None:
    teacher, headers = await coach_who_takes_cash(api)
    c = await camp_with_two_groups(api, teacher, headers, 3)
    for name in ("Bo Lee", "Cy Park", "Dee Fox"):
        await c["join"](name, c["two"])
    _, leo_id = await c["join"]("Leo Kim", c["whole"])
    targets = await api.get(f"/v1/host/registrations/{leo_id}/move-targets", headers=headers)
    assert targets.status_code == 200, targets.text[:200]
    target = next(t for t in targets.json()["targets"] if t["optionId"] == c["two"])
    assert re.fullmatch(r"Two days is full \(3 spots\)\. Move Leo anyway\? That makes 4 players\. .+", target["confirm"])
    await _db.db.query("UPDATE event_options SET capacity = 2 WHERE id = $1", [c["two"]])
    targets = await api.get(f"/v1/host/registrations/{leo_id}/move-targets", headers=headers)
    assert targets.status_code == 200, targets.text[:200]
    target = next(t for t in targets.json()["targets"] if t["optionId"] == c["two"])
    assert re.fullmatch(r"Two days is full: 3 signed up, limit 2\. Move Leo anyway\? That makes 4 players\. .+", target["confirm"])
    _, ava_id = await c["join"]("Ava Patel", c["two"])
    roster = await api.get(f"/v1/host/events/{c['eventId']}/registrations", headers=headers)
    assert roster.status_code == 200, roster.text[:200]
    row = next(r for r in roster.json()["items"] if r["registrationId"] == ava_id)
    assert row["admitConfirm"] == "Two days is full: 3 signed up, limit 2. Admit Ava anyway? That makes 4 players."
