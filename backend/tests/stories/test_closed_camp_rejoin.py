from __future__ import annotations

from datetime import datetime, timedelta

import httpx
import pytest

from app.core import db
from app.domains.events.service.waitlist import expire_registration_holds
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed
from tests.stories.test_camp_invites import _connect
from tests.stories.test_invite_after_deadline import _invite, _iso, _setup

OPEN_AGAIN = "UPDATE events SET signup_deadline = NULL WHERE id = $1"


async def _held(
    api: httpx.AsyncClient, *, deadline: bool, others: tuple[dict[str, str], str] | None = None
) -> tuple[dict[str, str], dict[str, str], str, str, str, datetime]:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    if others:
        await _connect(api, alex, *others)
    if not deadline:
        await db.db.query(OPEN_AGAIN, [event_id])
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    ends = datetime.fromisoformat(sent["expiresAt"])
    business_at(_iso(ends - timedelta(minutes=10)))
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    return alex, phone, event_id, option_id, made.json()["registration"]["id"], ends


async def _end(api: httpx.AsyncClient, how: str, registration_id: str, ends: datetime) -> None:
    business_at(_iso(ends + timedelta(minutes=1)))
    if how == "the job":
        await expire_registration_holds(db.db)
        return
    [payment] = await db.db.query("SELECT id FROM payments WHERE registration_id = $1", [registration_id])
    assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success


async def _counts(event_id: str) -> tuple:
    statuses = await db.db.query("SELECT status, count(*)::int AS n FROM event_registrations WHERE event_id = $1 GROUP BY status ORDER BY status", [event_id])
    [notices] = await db.db.query("SELECT count(*)::int AS n FROM notifications")
    [lines] = await db.db.query("SELECT count(*)::int AS n FROM messages")
    [charged] = await db.db.query("SELECT count(*)::int AS n FROM payments WHERE status = 'succeeded'")
    return [(row["status"], row["n"]) for row in statuses], notices["n"], lines["n"], charged["n"]


async def _page(api: httpx.AsyncClient, phone: dict[str, str], registration_id: str) -> dict:
    seen = await api.get(f"/v1/registrations/{registration_id}", headers=phone)
    assert seen.status_code == 200, seen.text[:300]
    return seen.json()


@pytest.mark.parametrize("how", ["paying too late", "the job"])
async def test_after_the_last_day_an_ended_invite_opens_no_way_back_in(api: httpx.AsyncClient, database: db.Db, how: str) -> None:
    _alex, phone, event_id, _option, registration_id, ends = await _held(api, deadline=True)
    await _end(api, how, registration_id, ends)
    page = await _page(api, phone, registration_id)
    assert (page["registration"]["status"], page["canJoinWaitlist"]) == ("expired", False)
    if how == "paying too late":
        assert "Nothing was booked or charged." in " ".join(page["paymentStopped"]["lines"])
    before = await _counts(event_id)
    assert before[0] == [("expired", 1)] and before[3] == 0
    for _ in range(2):
        refused = await api.post(f"/v1/registrations/{registration_id}/join-waitlist", headers=keyed(phone))
        assert (refused.status_code, refused.json()["error"]["message"]) == (403, "Sign-ups have closed.")
        assert refused.json()["error"]["details"]["reason"] == "deadline_passed"
    assert await _counts(event_id) == before


@pytest.mark.parametrize("how", ["paying too late", "the job"])
async def test_while_sign_ups_are_open_joining_again_works_as_before(api: httpx.AsyncClient, database: db.Db, how: str) -> None:
    _alex, phone, event_id, option_id, registration_id, ends = await _held(api, deadline=False)
    await _end(api, how, registration_id, ends)
    assert (await _page(api, phone, registration_id))["canJoinWaitlist"] is True
    joined = await api.post(f"/v1/registrations/{registration_id}/join-waitlist", headers=keyed(phone))
    assert joined.is_success, joined.text[:300]
    assert (await _counts(event_id))[0] == [("invited", 1)]
    page = await _page(api, phone, registration_id)
    assert (page["canJoinWaitlist"], page["headline"]["title"]) == (False, "A spot opened: take it")
    [child] = await db.db.query("SELECT player_id AS id FROM event_registrations WHERE id = $1", [registration_id])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": child["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [row] = await db.db.query("SELECT status, pay_method, payment_status, price_cents FROM event_registrations WHERE id = $1", [registration_id])
    assert tuple(row.values()) == ("confirmed", "venmo", "due", 15000)


async def test_the_answer_changes_between_the_page_and_the_tap(api: httpx.AsyncClient, database: db.Db) -> None:
    _alex, phone, event_id, _option, registration_id, ends = await _held(api, deadline=False)
    await _end(api, "the job", registration_id, ends)
    assert (await _page(api, phone, registration_id))["canJoinWaitlist"] is True
    await db.db.query("UPDATE events SET signup_deadline = $2::timestamptz WHERE id = $1", [event_id, _iso(ends)])
    before = await _counts(event_id)
    refused = await api.post(f"/v1/registrations/{registration_id}/join-waitlist", headers=keyed(phone))
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "deadline_passed")
    assert await _counts(event_id) == before
    assert (await _page(api, phone, registration_id))["canJoinWaitlist"] is False


async def test_people_already_waiting_still_get_the_spot_after_the_last_day(api: httpx.AsyncClient, database: db.Db) -> None:
    eve = await world.player("Eve Park")
    mia = await world.junior(eve, "Mia Park", 2016)
    eve_phone = await on_the_phone(eve)
    _alex, phone, event_id, option_id, registration_id, ends = await _held(api, deadline=False, others=(eve_phone, mia["id"]))
    await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
    waits = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(eve_phone),
        json={"entries": [{"playerId": mia["id"], "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert waits.json()["registration"]["status"] == "waitlisted", waits.text[:300]
    await db.db.query("UPDATE events SET signup_deadline = $2::timestamptz WHERE id = $1", [event_id, _iso(ends - timedelta(minutes=5))])
    await _end(api, "the job", registration_id, ends)
    assert (await _counts(event_id))[0] == [("expired", 1), ("invited", 1)]
    assert (await _page(api, eve_phone, waits.json()["registration"]["id"]))["headline"]["title"] == "A spot opened: take it"
    taken = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(eve_phone),
        json={"entries": [{"playerId": mia["id"], "optionId": option_id}], "photoConsent": True, "method": "cash"},
    )
    assert (taken.status_code, taken.json()["registration"]["status"]) == (201, "confirmed"), taken.text[:300]
    refused = await api.post(f"/v1/registrations/{registration_id}/join-waitlist", headers=keyed(phone))
    assert refused.status_code == 403


async def test_a_new_invite_after_the_end_counts_again(api: httpx.AsyncClient, database: db.Db) -> None:
    alex, phone, event_id, option_id, registration_id, ends = await _held(api, deadline=True)
    await _end(api, "the job", registration_id, ends)
    [child] = await db.db.query("SELECT player_id AS id FROM event_registrations WHERE id = $1", [registration_id])
    business_at(_iso(ends - timedelta(days=2)))
    await _invite(api, alex, event_id, option_id, child["id"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": child["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    assert (await _counts(event_id))[0] == [("confirmed", 1), ("expired", 1)]


OPEN_ROWS = "SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2 AND status <> 'expired' ORDER BY created_at"


@pytest.mark.parametrize("newer", ["signed up", "waiting", "a spot opened", "the coach invited"])
async def test_an_old_sign_up_opens_no_second_way_in_beside_a_newer_one(api: httpx.AsyncClient, database: db.Db, newer: str) -> None:
    eve = await world.player("Eve Park")
    mia = await world.junior(eve, "Mia Park", 2016)
    eve_phone = await on_the_phone(eve)
    alex, phone, event_id, option_id, registration_id, ends = await _held(api, deadline=False, others=(eve_phone, mia["id"]))
    await _end(api, "the job", registration_id, ends)
    [child] = await db.db.query("SELECT player_id AS id FROM event_registrations WHERE id = $1", [registration_id])

    async def signs(who: dict[str, str], player_id: str) -> httpx.Response:
        entry = {"entries": [{"playerId": player_id, "optionId": option_id}], "photoConsent": True, "method": "cash"}
        return await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(who), json=entry)

    assert (await _page(api, phone, registration_id))["canJoinWaitlist"] is True
    if newer in ("waiting", "a spot opened"):
        await db.db.query("UPDATE event_options SET capacity = 1 WHERE id = $1", [option_id])
        taken = await signs(eve_phone, mia["id"])
        assert (await signs(phone, child["id"])).json()["registration"]["status"] == "waitlisted"
        if newer == "a spot opened":
            left = await api.post(f"/v1/registrations/{taken.json()['registration']['id']}/cancel", headers=keyed(eve_phone), json={})
            assert left.is_success, left.text[:300]
    elif newer == "signed up":
        assert (await signs(phone, child["id"])).json()["registration"]["status"] == "confirmed"
    else:
        business_at(_iso(ends - timedelta(days=2)))
        await _invite(api, alex, event_id, option_id, child["id"])
    [now] = await db.db.query(OPEN_ROWS, [event_id, child["id"]])
    assert now["status"] == {"signed up": "confirmed", "waiting": "waitlisted"}.get(newer, "invited")
    before = await _counts(event_id)
    assert (await _page(api, phone, registration_id))["canJoinWaitlist"] is False
    refused = await api.post(f"/v1/registrations/{registration_id}/join-waitlist", headers=keyed(phone))
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "already_registered")
    assert refused.json()["error"]["message"] == "Noah already has a newer sign-up here."
    assert await _counts(event_id) == before and [dict(row) for row in await db.db.query(OPEN_ROWS, [event_id, child["id"]])] == [dict(now)]
    if now["status"] == "invited":
        assert (await signs(phone, child["id"])).status_code == 201
        [taken_up] = await db.db.query(OPEN_ROWS, [event_id, child["id"]])
        assert taken_up["status"] == "confirmed"
