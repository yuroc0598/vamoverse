import re
from uuid import uuid4

import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict[str, str]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', charges_enabled = true, stripe_account_id = 'acct_test' WHERE id = $1",
        [teacher["providerId"]],
    )
    return teacher, await on_the_phone(teacher)


async def _paid_class(api: httpx.AsyncClient, capacity: int = 4) -> tuple[dict, dict[str, str], dict, dict[str, str], str, list[str]]:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=capacity, priceCents=5500, methods=["card"], audience="juniors", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    parent = await world.player("Dave Kim")
    juniors = [await world.junior(parent, name, year) for name, year in (("Noah Kim", 2014), ("Leo Kim", 2016))]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    mine = await on_the_phone(parent)
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [j["id"] for j in juniors], "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    checkout = await api.post(f"/v1/bookings/{made.json()['booking']['id']}/checkout", headers=keyed(mine), json={})
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    return teacher, coach_headers, parent, mine, session["id"], [j["id"] for j in juniors]


async def test_family_page_shows_the_session_reason_when_the_coach_cancels(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _ = await _paid_class(api)
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_name = 'Noah Kim'", [session_id])
    [leo] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_name = 'Leo Kim'", [session_id])
    first = await api.post(f"/v1/bookings/{leo['id']}/cancel", headers=keyed(mine), json={"reasonKey": "sick"})
    assert first.status_code == 200, first.text[:300]
    seen = await api.get(f"/v1/coach/sessions/{session_id}/cancel-preview", headers=coach_headers)
    gone = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel",
        headers=keyed(coach_headers),
        json={"version": seen.json()["version"], "reasonKey": "weather", "note": "Courts are wet"},
    )
    assert gone.status_code == 200, gone.text[:300]
    noah_page = await api.get(f"/v1/bookings/{noah['id']}", headers=mine)
    assert noah_page.status_code == 200, noah_page.text[:300]
    assert (noah_page.json()["booking"]["cancelReasonKey"], noah_page.json()["booking"]["cancelNote"]) == ("weather", "Courts are wet")
    leo_page = await api.get(f"/v1/bookings/{leo['id']}", headers=mine)
    assert (leo_page.json()["booking"]["cancelReasonKey"], leo_page.json()["booking"]["cancelNote"]) == ("sick", "Courts are wet")


async def test_session_preview_lists_money_and_names(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _ = await _paid_class(api)
    seen = await api.get(f"/v1/coach/sessions/{session_id}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    preview = seen.json()
    assert (preview["empty"], preview["reasonNeeded"]) == (False, True)
    assert (preview["told"]["count"], preview["told"]["unit"], preview["told"]["names"]) == (1, "family", ["Dave"])
    assert (preview["waitlistCount"], preview["invitesClose"], preview["invitesStay"]) == (0, 0, 0)
    assert (preview["cardCents"], preview["coachCents"]) == (11360, 0)
    assert len(preview["sessions"]) == 1 and preview["sessions"][0]["id"] == session_id
    assert preview["reportedPayments"] == []
    [family] = preview["families"]
    assert family["name"] == "Dave · Noah and Leo"
    assert [(line["way"], line["amountCents"]) for line in family["lines"]] == [("card", 11360)]
    assert preview["version"]


async def test_preview_open_line_names_the_true_drop(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=9000, methods=["card"], audience="juniors", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    parent = await world.player("Dave Kim")
    juniors = [await world.junior(parent, name, year) for name, year in (("Noah Kim", 2014), ("Leo Kim", 2016))]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(await on_the_phone(parent)), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [j["id"] for j in juniors], "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    seen = await api.get(f"/v1/coach/sessions/{session['id']}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    [family] = seen.json()["families"]
    assert family["name"] == "Dave · Noah and Leo"
    assert [(line["way"], line["amountCents"]) for line in family["lines"]] == [("card_later", 18569)]


async def test_roster_shows_the_session_reason_when_the_coach_cancels(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, mine, session_id, _ = await _paid_class(api)
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_name = 'Noah Kim'", [session_id])
    first = await api.post(f"/v1/bookings/{noah['id']}/cancel", headers=keyed(mine), json={"reasonKey": "sick"})
    assert first.status_code == 200, first.text[:300]
    seen = await api.get(f"/v1/coach/sessions/{session_id}/cancel-preview", headers=coach_headers)
    gone = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel",
        headers=keyed(coach_headers),
        json={"version": seen.json()["version"], "reasonKey": "weather", "note": "Courts are wet"},
    )
    assert gone.status_code == 200, gone.text[:300]
    listed = await api.get(f"/v1/coach/sessions/{session_id}/roster", headers=coach_headers)
    assert listed.status_code == 200, listed.text[:300]
    by_name = {e["playerName"]: e for e in listed.json()["items"]}
    assert (by_name["Noah Kim"]["cancelReasonKey"], by_name["Noah Kim"]["cancelNote"]) == ("sick", "Courts are wet")
    assert (by_name["Leo Kim"]["cancelReasonKey"], by_name["Leo Kim"]["cancelNote"]) == ("weather", "Courts are wet")


async def test_preview_names_a_self_playing_adult_once_and_merges_each_way(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=6, priceCents=4000, methods=["cash"], audience="all", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    ana = await world.player("Ana Ruiz")
    [herself] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND guardian_user_id IS NULL", [ana["userId"]])
    mine = await on_the_phone(ana)
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [herself["id"]], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    parent = await world.player("Dave Kim")
    juniors = [await world.junior(parent, name, year) for name, year in (("Noah Kim", 2014), ("Leo Kim", 2016))]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[j["id"] for j in juniors]])
    theirs = await on_the_phone(parent)
    kids = await api.post(
        "/v1/bookings",
        headers={**keyed(theirs), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [j["id"] for j in juniors], "method": "cash"},
    )
    assert kids.status_code == 201, kids.text[:300]
    [mine_row] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session["id"], ana["userId"]])
    kids_rows = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND booked_by_user_id = $2", [session["id"], parent["userId"]])
    for row in [mine_row, *kids_rows]:
        paid = await api.post(f"/v1/coach/bookings/{row['id']}/mark-paid", headers=await on_the_phone(teacher), json={"method": "cash"})
        assert paid.status_code == 200, paid.text[:300]
    seen = await api.get(f"/v1/coach/sessions/{session['id']}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    by_name = {f["name"]: f["lines"] for f in seen.json()["families"]}
    assert by_name["Ana"] == [{"way": "direct", "method": "cash", "amountCents": 4000, "priceCents": None, "cardFeeCents": None, "lessons": None}]
    assert [(line["way"], line["amountCents"]) for line in by_name["Dave · Noah and Leo"]] == [("direct", 8000)]


async def test_session_cancel_with_a_stale_preview_cancels_nothing(api: httpx.AsyncClient) -> None:
    _, coach_headers, parent, mine, session_id, kids = await _paid_class(api)
    first = (await api.get(f"/v1/coach/sessions/{session_id}/cancel-preview", headers=coach_headers)).json()
    extra = await world.junior(parent, "Ann Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [extra["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [extra["id"]], "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    stale = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel",
        headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex},
        json={"version": first["version"], "reasonKey": "weather"},
    )
    assert stale.status_code == 409, stale.text[:300]
    assert stale.json()["error"]["details"]["reason"] == "version_changed"
    fresh = stale.json()["error"]["details"]["preview"]
    assert fresh["version"] != first["version"]
    [session] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session_id])
    assert session["status"] == "scheduled"
    done = await api.post(
        f"/v1/coach/sessions/{session_id}/cancel",
        headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex},
        json={"version": fresh["version"], "reasonKey": "weather"},
    )
    assert done.status_code == 200, done.text[:300]
    assert (done.json()["cardCents"], done.json()["coachCents"]) == (11360, 0)
    assert kids


async def test_remove_preview_shows_the_split_and_the_next_waiter(api: httpx.AsyncClient) -> None:
    _, coach_headers, parent, mine, session_id, kids = await _paid_class(api, capacity=2)
    kate = await world.junior(parent, "Kate Kim", 2017)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kate["id"]])
    waiting = await api.post(
        "/v1/bookings",
        headers={**keyed(mine), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session_id, "playerIds": [kate["id"]], "method": "card"},
    )
    assert waiting.status_code == 201, waiting.text[:300]
    [noah] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, kids[0]])
    seen = await api.get(f"/v1/coach/bookings/{noah['id']}/remove-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    preview = seen.json()
    assert (preview["playerName"], preview["offeredName"], preview["reasonNeeded"]) == ("Noah Kim", "Kate", True)
    assert (preview["refund"]["priceCents"], preview["refund"]["cardFeeCents"], preview["refund"]["totalCents"]) == (5500, 180, 5680)
    removed = await api.post(
        f"/v1/bookings/{noah['id']}/cancel",
        headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex},
        json={"playerIds": [kids[0]], "version": preview["version"], "reasonKey": "sick"},
    )
    assert removed.status_code == 200, removed.text[:400]


async def test_day_preview_covers_every_session(api: httpx.AsyncClient) -> None:
    teacher, coach_headers, _, _, session_id, _ = await _paid_class(api)
    [first] = await db.db.query(
        "SELECT (s.starts_at AT TIME ZONE p.timezone)::date AS day FROM sessions s JOIN providers p ON p.id = s.provider_id WHERE s.id = $1",
        [session_id],
    )
    day = first["day"] if isinstance(first["day"], str) else first["day"].isoformat()
    second = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="juniors", startTime="19:00")
    [second_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [second["offering"]["id"]])
    assert second_session
    seen = await api.get(f"/v1/coach/days/{day}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    preview = seen.json()
    assert {s["id"] for s in preview["question"]["sessions"]} >= {session_id}
    assert preview["question"]["cardCents"] == 11360
    assert (preview["lessons"], preview["campDays"], preview["told"]) == (len(preview["question"]["sessions"]), 0, 1)
    keys = keyed(coach_headers)
    stale = await api.post(f"/v1/coach/days/{day}/cancel", headers=keys, json={"version": "old", "reasonKey": "weather"})
    assert (stale.status_code, stale.json()["error"]["details"]["reason"]) == (409, "version_changed"), stale.text[:300]
    assert stale.json()["error"]["details"]["preview"]["version"] == preview["version"]
    unsaid = await api.post(f"/v1/coach/days/{day}/cancel", headers=keyed(coach_headers), json={"version": preview["version"]})
    assert (unsaid.status_code, unsaid.json()["error"]["details"]["reason"]) == (422, "reason_required"), unsaid.text[:300]
    [still] = await db.db.query("SELECT count(*)::int AS n FROM sessions WHERE id = $1 AND status = 'scheduled'", [session_id])
    assert still["n"] == 1
    done = await api.post(
        f"/v1/coach/days/{day}/cancel", headers=keyed(coach_headers), json={"version": preview["version"], "reasonKey": "weather", "note": "Courts are wet"}
    )
    assert (done.status_code, done.json()["lessons"], done.json()["notified"]) == (200, preview["lessons"], 1), done.text[:300]
    [closed] = await db.db.query("SELECT status, cancel_reason_key, cancel_note FROM sessions WHERE id = $1", [session_id])
    assert (closed["status"], closed["cancel_reason_key"], closed["cancel_note"]) == ("cancelled", "weather", "Courts are wet")


async def test_empty_session_needs_no_reason(api: httpx.AsyncClient) -> None:
    teacher, coach_headers = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=4, priceCents=4000, methods=["cash"], audience="juniors", startTime="18:00")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    seen = await api.get(f"/v1/coach/sessions/{session['id']}/cancel-preview", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    preview = seen.json()
    assert (preview["empty"], preview["reasonNeeded"]) == (True, False)
    done = await api.post(f"/v1/coach/sessions/{session['id']}/cancel", headers={**keyed(coach_headers), "Idempotency-Key": uuid4().hex}, json={})
    assert done.status_code == 200, done.text[:300]


async def test_the_page_reads_what_absent_does_before_saving(api: httpx.AsyncClient) -> None:
    _, coach_headers, _, _, session_id, _ = await _paid_class(api)
    await db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session_id])
    await db.db.query("UPDATE bookings SET no_show_fee_pct = 0 WHERE session_id = $1", [session_id])
    seen = await api.get(f"/v1/coach/sessions/{session_id}/attendance", headers=coach_headers)
    assert seen.status_code == 200, seen.text[:300]
    assert [(p["came"], p["ifAbsent"] is not None) for p in seen.json()["players"]] == [(None, True), (None, True)]
    saved = await api.post(
        f"/v1/coach/sessions/{session_id}/everyone-came",
        headers=keyed(coach_headers),
        json={"version": seen.json()["version"], "absentPlayerIds": [], "pastPage": True},
    )
    assert saved.status_code == 200, saved.text[:300]
    again = await api.get(f"/v1/coach/sessions/{session_id}/attendance", headers=coach_headers)
    assert [p["came"] for p in again.json()["players"]] == [True, True]
