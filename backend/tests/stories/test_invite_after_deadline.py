from datetime import UTC, datetime, timedelta

import httpx
import pytest

from app.core import db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import business_at, keyed
from tests.stories.test_camp_billed_freeze import _coach
from tests.stories.test_camp_invites import _connect


async def _family() -> tuple[dict, dict, dict]:
    dave = await world.player("Dave Kim")
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2017)
    return dave, noah, leo


async def _camp(teacher: dict, deadline: str) -> dict:
    return await world.camp(
        teacher,
        methods=["card", "cash", "venmo"],
        audience="juniors",
        signup_deadline=deadline,
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(11), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        options=[
            {"label": "Whole camp", "priceCents": 15000},
            {"label": "One day", "priceCents": 7500},
        ],
    )


async def _setup(api: httpx.AsyncClient) -> tuple[dict, dict, dict, dict, dict, str, str, str]:
    teacher, alex = await _coach(api)
    dave, noah, leo = await _family()
    phone = await on_the_phone(dave)
    await _connect(api, alex, phone, noah["id"])
    await _connect(api, alex, phone, leo["id"])
    past = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    camp = await _camp(teacher, past)
    return teacher, alex, phone, noah, leo, camp["event"]["id"], camp["options"][0]["id"], camp["options"][1]["id"]


async def _invite(api: httpx.AsyncClient, alex: dict[str, str], event_id: str, option_id: str, player_id: str) -> dict:
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(alex), json={"playerId": player_id})
    assert invited.status_code == 201, invited.text[:300]
    return invited.json()


def _iso(at: datetime) -> str:
    return at.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _choices(page: dict, player_id: str) -> list[dict]:
    [row] = [r for r in page["family"] if r["id"] == player_id]
    return row["options"]


@pytest.mark.parametrize("method", ["venmo", "cash", "card"])
async def test_invited_child_signs_up_after_the_deadline(api: httpx.AsyncClient, database: db.Db, method: str) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"inv-{method}-{noah['id']}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    [reg] = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, noah["id"]])
    if method == "card":
        assert reg["status"] == "held"
        [payment] = await db.db.query(
            "SELECT id FROM payments WHERE registration_id = (SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2 LIMIT 1)"
            " AND status = 'pending'",
            [event_id, noah["id"]],
        )
        assert (await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment["id"]})).is_success
        [paid] = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, noah["id"]])
        assert paid["status"] == "confirmed"
    else:
        assert reg["status"] == "confirmed"


async def test_page_names_the_invite_window_for_the_family(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, leo, event_id, option_id, other_id = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    page = (await api.get(f"/v1/events/{event_id}", headers=phone)).json()
    assert page["open"] is False
    [mine] = [c for c in _choices(page, noah["id"]) if c["optionId"] == option_id]
    assert mine["eligible"] is True
    assert mine["inviteOpen"] is True
    assert mine["inviteUntil"] == sent["expiresAt"]
    [sib] = [c for c in _choices(page, leo["id"]) if c["optionId"] == option_id]
    assert sib["eligible"] is False
    assert sib["inviteOpen"] is False
    [other] = [c for c in _choices(page, noah["id"]) if c["optionId"] == other_id]
    assert other["eligible"] is False
    assert other["inviteOpen"] is False
    visitor = (await api.get(f"/v1/events/{event_id}")).json()
    assert visitor["open"] is False
    assert visitor["closedReason"] == "Sign-ups have closed."


async def test_a_camp_that_has_begun_offers_nothing_even_while_the_invite_still_runs(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    await db.db.query(
        "UPDATE event_days SET starts_at = now() - interval '2 hours', ends_at = now() + interval '1 hour'"
        " WHERE id = (SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at LIMIT 1)",
        [event_id],
    )
    page = (await api.get(f"/v1/events/{event_id}", headers=phone)).json()
    [mine] = [c for c in _choices(page, noah["id"]) if c["optionId"] == option_id]
    assert (mine["inviteOpen"], mine["inviteUntil"], mine["eligible"]) == (False, None, False)
    assert (page["viewer"]["eligible"], page["viewer"]["reason"]) == (False, "started")


async def test_an_invite_that_has_just_run_out_gives_way_to_an_ordinary_sign_up(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await db.db.query("UPDATE events SET signup_deadline = NULL WHERE id = $1", [event_id])
    await _invite(api, alex, event_id, option_id, noah["id"])
    await db.db.query("UPDATE event_registrations SET offer_expires_at = now() - interval '2 minutes' WHERE event_id = $1", [event_id])
    page = (await api.get(f"/v1/events/{event_id}", headers=phone)).json()
    [mine] = [c for c in _choices(page, noah["id"]) if c["optionId"] == option_id]
    assert (mine["inviteOpen"], mine["eligible"], mine["waitlist"]) == (False, True, False)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    rows = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1 ORDER BY status", [event_id])
    assert [row["status"] for row in rows] == ["confirmed", "expired"]


async def _seats(event_id: str, option_id: str, capacity: int, *, deadline_ahead: bool) -> None:
    await db.db.query("UPDATE event_options SET capacity = $2 WHERE id = $1", [option_id, capacity])
    if deadline_ahead:
        await db.db.query("UPDATE events SET signup_deadline = now() + interval '3 days' WHERE id = $1", [event_id])


async def _statuses(event_id: str) -> dict[str, str]:
    rows = await db.db.query("SELECT player_name, status FROM event_registrations WHERE event_id = $1", [event_id])
    return {row["player_name"]: row["status"] for row in rows}


@pytest.mark.parametrize("deadline_ahead", [True, False])
@pytest.mark.parametrize("invited", [1, 2])
async def test_the_spots_held_by_invites_are_open_to_exactly_these_children(
    api: httpx.AsyncClient, database: db.Db, deadline_ahead: bool, invited: int
) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    await _seats(event_id, option_id, invited, deadline_ahead=deadline_ahead)
    children = [noah, leo][:invited]
    for child in children:
        await _invite(api, alex, event_id, option_id, child["id"])
    page = (await api.get(f"/v1/events/{event_id}", headers=phone)).json()
    [option] = [o for o in page["options"] if o["id"] == option_id]
    assert (option["seatsLeft"], option["full"]) == (0, True)
    for child in children:
        [mine] = [c for c in _choices(page, child["id"]) if c["optionId"] == option_id]
        assert (mine["eligible"], mine["waitlist"], mine["message"], mine["inviteOpen"]) == (True, False, None, True)
    if invited == 1:
        [other] = [c for c in _choices(page, leo["id"]) if c["optionId"] == option_id]
        assert (other["eligible"], other["waitlist"], other["inviteOpen"]) == (deadline_ahead, deadline_ahead, False)
    entries = [{"playerId": child["id"], "optionId": option_id} for child in children]
    quoted = await api.post("/v1/quotes", headers=keyed(phone), json={"eventId": event_id, "entries": entries, "method": "venmo"})
    assert quoted.is_success, quoted.text[:300]
    assert "full" not in [p["status"] for p in quoted.json()["players"]]
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(phone), json={"entries": entries, "photoConsent": True, "method": "venmo"})
    assert made.status_code == 201, made.text[:300]
    assert set((await _statuses(event_id)).values()) == {"confirmed"}


@pytest.mark.parametrize("public", [0, 1])
async def test_an_invited_child_and_another_one_share_only_the_public_spots(api: httpx.AsyncClient, database: db.Db, public: int) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    await _seats(event_id, option_id, 1 + public, deadline_ahead=True)
    await _invite(api, alex, event_id, option_id, noah["id"])
    page = (await api.get(f"/v1/events/{event_id}", headers=phone)).json()
    assert [o["seatsLeft"] for o in page["options"] if o["id"] == option_id] == [public]
    [other] = [c for c in _choices(page, leo["id"]) if c["optionId"] == option_id]
    assert (other["eligible"], other["waitlist"]) == (True, public == 0)
    both = [{"playerId": child["id"], "optionId": option_id} for child in (noah, leo)]
    made = await api.post(f"/v1/events/{event_id}/registrations", headers=keyed(phone), json={"entries": both, "photoConsent": True, "method": "venmo"})
    if public:
        assert made.status_code == 201, made.text[:300]
        assert await _statuses(event_id) == {"Noah Kim": "confirmed", "Leo Kim": "confirmed"}
    else:
        assert (made.status_code, made.json()["error"]["details"]["reason"]) == (409, "not_enough_spots")
        assert await _statuses(event_id) == {"Noah Kim": "invited"}


async def test_sibling_and_other_option_stay_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, leo, event_id, option_id, other_id = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    sib = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"sib-{leo['id']}"},
        json={"entries": [{"playerId": leo["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert sib.status_code == 403, sib.text[:300]
    assert sib.json()["error"]["details"]["reason"] == "deadline_passed"
    other = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"other-{noah['id']}"},
        json={"entries": [{"playerId": noah["id"], "optionId": other_id}], "photoConsent": True, "method": "venmo"},
    )
    assert other.status_code == 403, other.text[:300]
    assert other.json()["error"]["details"]["reason"] == "deadline_passed"


async def test_mixed_cart_books_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"mixed-{event_id}"},
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert made.status_code == 403, made.text[:300]
    rows = await db.db.query("SELECT status FROM event_registrations WHERE event_id = $1", [event_id])
    assert [r["status"] for r in rows] == ["invited"]


async def test_taken_back_and_declined_invites_stay_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, leo, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    assert (await api.post(f"/v1/host/registrations/{sent['registrationId']}/cancel-invite", headers=keyed(alex), json={})).is_success
    gone = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"gone-{noah['id']}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert gone.status_code == 403, gone.text[:300]
    sent_leo = await _invite(api, alex, event_id, option_id, leo["id"])
    assert (await api.post(f"/v1/registrations/{sent_leo['registrationId']}/decline", headers=keyed(phone), json={})).is_success
    left = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"left-{leo['id']}"},
        json={"entries": [{"playerId": leo["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert left.status_code == 403, left.text[:300]
    assert left.json()["error"]["details"]["reason"] == "deadline_passed"


async def test_expired_invite_stays_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    _, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    sent = await _invite(api, alex, event_id, option_id, noah["id"])
    business_at(_iso(datetime.fromisoformat(sent["expiresAt"]) + timedelta(seconds=60)))
    try:
        late = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers={**phone, "Idempotency-Key": f"late-{noah['id']}"},
            json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
        )
        assert late.status_code == 403, late.text[:300]
    finally:
        business_at(_iso(datetime.now(UTC)))


async def test_cancelled_and_started_camps_stay_closed(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, alex, phone, noah, _, event_id, option_id, _ = await _setup(api)
    await _invite(api, alex, event_id, option_id, noah["id"])
    preview = (await api.get(f"/v1/host/events/{event_id}/cancel-preview", headers=alex)).json()
    assert (
        await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(alex), json={"reasonKey": "weather", "version": preview["question"]["version"]})
    ).is_success
    gone = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"cx-{event_id}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert gone.status_code == 403, gone.text[:300]
    assert gone.json()["error"]["details"]["reason"] == "cancelled"
    camp2 = await _camp(teacher, (datetime.now(UTC) - timedelta(hours=1)).isoformat())
    event2, option2 = camp2["event"]["id"], camp2["options"][0]["id"]
    await _invite(api, alex, event2, option2, noah["id"])
    business_at(_iso(datetime.now(UTC) + timedelta(days=10)))
    try:
        late = await api.post(
            f"/v1/events/{event2}/registrations",
            headers={**phone, "Idempotency-Key": f"st-{event2}"},
            json={"entries": [{"playerId": noah["id"], "optionId": option2}], "photoConsent": True, "method": "venmo"},
        )
        assert late.status_code == 403, late.text[:300]
        assert late.json()["error"]["details"]["reason"] == "started"
    finally:
        business_at(_iso(datetime.now(UTC)))


async def test_tournament_invite_is_unchanged_after_the_deadline(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, alex = await _coach(api)
    dave, noah, _ = await _family()
    phone = await on_the_phone(dave)
    await _connect(api, alex, phone, noah["id"])
    past = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    event = await world.camp(
        teacher,
        kind="match",
        methods=["venmo"],
        audience="juniors",
        signup_deadline=past,
        schedule={"startDate": world.in_days(9), "endDate": world.in_days(9), "startTime": "09:00", "endTime": "12:00"},
        refund={"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Singles", "priceCents": 5000, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
    )
    event_id, option_id = event["event"]["id"], event["options"][0]["id"]
    await _invite(api, alex, event_id, option_id, noah["id"])
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers={**phone, "Idempotency-Key": f"tny-{event_id}"},
        json={"entries": [{"playerId": noah["id"], "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 403, made.text[:300]
    assert made.json()["error"]["details"]["reason"] == "deadline_passed"
