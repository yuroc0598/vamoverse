from datetime import date, timedelta

import httpx
import pytest

from app.core import db
from app.domains.events.service import cohost_invites as cards_svc
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, signup


async def _camp(api: httpx.AsyncClient, coach_headers: dict) -> str:
    start = (date.today() + timedelta(days=9)).isoformat()
    end = (date.today() + timedelta(days=10)).isoformat()
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Camp",
            "capacity": 20,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    return created.json()["event"]["id"]


async def _coaches(api: httpx.AsyncClient) -> tuple[dict, dict, dict, str, str]:
    alex = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    casey = await onboard_coach(api, await signup(api, fresh_phone(), "Casey Lee"), "Casey Lee")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")
    [me] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    return alex, casey, friend, me["id"], friend["id"]


@pytest.fixture
def posted(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, str | None]]:
    calls: list[tuple[str, str, str | None]] = []

    async def stand_in(t: object, host_id: str, by_user_id: str, to_user_id: str | None) -> None:
        calls.append((host_id, by_user_id, to_user_id))

    monkeypatch.setattr(cards_svc, "post_invite_card", stand_in)
    return calls


async def test_invite_posts_card_once(api: httpx.AsyncClient, posted: list) -> None:
    alex, _casey, _friend, alex_id, casey_id = await _coaches(api)
    event_id = await _camp(api, alex)
    assert posted == []
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    assert invited.status_code == 201, invited.text[:300]
    host_id = invited.json()["hostId"]
    assert posted == [(host_id, alex_id, casey_id)]
    again = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    assert again.status_code == 409, again.text[:200]
    assert posted == [(host_id, alex_id, casey_id)]
    [card] = await cards_svc.cards(db.db, [host_id], casey_id)
    assert card["hostId"] == host_id and card["eventId"] == event_id
    assert card["title"] == "Summer Camp" and card["kind"] == "camp"
    assert len(card["days"]) == 2 and card["days"][0]["startsAt"] is not None
    assert card["timezone"] and card["place"] == "Central Park Courts"
    assert card["inviter"]["userId"] == alex_id and card["inviter"]["name"] == "Alex Rivera"
    assert card["invitee"]["userId"] == casey_id and card["invitee"]["name"] == "Casey Lee"
    assert card["invitee"]["photoUrl"] is None
    [only] = await cards_svc.cards(db.db, [host_id, "eho_missing00000000000000000000"], casey_id)
    assert only["hostId"] == host_id
    assert card["powersText"].startswith("You can see")
    assert card["powersShort"] == "See sign-ups, take attendance and message everyone"
    assert card["state"] == "open" and card["canAnswer"] is True
    assert card["path"] == f"/events/{event_id}"
    [mine] = await cards_svc.cards(db.db, [host_id], alex_id)
    assert mine["state"] == "open" and mine["canAnswer"] is False
    assert await cards_svc.cards(db.db, [host_id], "usr_thirdparty") == []
    assert await cards_svc.cards(db.db, [], casey_id) == []


async def test_reinvite_after_no_posts_new_card(api: httpx.AsyncClient, posted: list) -> None:
    alex, casey, _friend, _alex_id, casey_id = await _coaches(api)
    event_id = await _camp(api, alex)
    first = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    first_id = first.json()["hostId"]
    declined = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": False})
    assert declined.status_code == 204, declined.text[:200]
    [card] = await cards_svc.cards(db.db, [first_id], casey_id)
    assert card["state"] == "declined" and card["canAnswer"] is False
    second = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    assert second.status_code == 201, second.text[:300]
    assert second.json()["hostId"] != first_id
    assert [c[0] for c in posted] == [first_id, second.json()["hostId"]]
    [card] = await cards_svc.cards(db.db, [second.json()["hostId"]], casey_id)
    assert card["state"] == "open" and card["canAnswer"] is True


async def test_takeback_accept_cancel_states(api: httpx.AsyncClient, posted: list) -> None:
    alex, casey, _friend, _alex_id, casey_id = await _coaches(api)
    event_id = await _camp(api, alex)
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    host_id = invited.json()["hostId"]
    removed = await api.delete(f"/v1/host/events/{event_id}/hosts/{host_id}", headers=keyed(alex))
    assert removed.status_code == 204, removed.text[:200]
    [card] = await cards_svc.cards(db.db, [host_id], casey_id)
    assert card["state"] == "withdrawn" and card["canAnswer"] is False
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    host_id = invited.json()["hostId"]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    [card] = await cards_svc.cards(db.db, [host_id], casey_id)
    assert card["state"] == "accepted" and card["canAnswer"] is False
    await db.db.query("UPDATE events SET status = 'published' WHERE id = $1", [event_id])
    cancelled = await api.post(f"/v1/host/events/{event_id}/cancel", headers=keyed(alex), json={"reason": "rain"})
    assert cancelled.is_success, cancelled.text[:300]
    [card] = await cards_svc.cards(db.db, [host_id], casey_id)
    assert card["state"] == "event_cancelled"


async def test_phone_invite_attaches_and_waits(api: httpx.AsyncClient, posted: list) -> None:
    alex = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    [me] = await db.db.query("SELECT id FROM users WHERE display_name = 'Alex Rivera'")
    event_id = await _camp(api, alex)
    phone = fresh_phone()
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"phone": phone})
    assert invited.status_code == 201, invited.text[:300]
    host_id = invited.json()["hostId"]
    assert posted == []
    casey = await onboard_coach(api, await signup(api, phone, "Casey Lee"), "Casey Lee")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")
    assert posted == [(host_id, me["id"], friend["id"])]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    [card] = await cards_svc.cards(db.db, [host_id], friend["id"])
    assert card["state"] == "waiting" and card["canAnswer"] is False


async def test_blocked_invite_posts_nothing(api: httpx.AsyncClient, posted: list) -> None:
    alex, _casey, _friend, alex_id, casey_id = await _coaches(api)
    event_id = await _camp(api, alex)
    await db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [alex_id, casey_id])
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    assert invited.status_code == 201, invited.text[:300]
    assert posted == []
    [card] = await cards_svc.cards(db.db, [invited.json()["hostId"]], alex_id)
    assert card["state"] == "open"


async def test_ended_as_names_who_ended_it(api: httpx.AsyncClient, posted: list) -> None:
    alex = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    event_id = await _camp(api, alex)
    phone = fresh_phone()
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"phone": phone})
    host_id = invited.json()["hostId"]
    casey = await onboard_coach(api, await signup(api, phone, "Casey Lee"), "Casey Lee")
    [friend] = await db.db.query("SELECT id FROM users WHERE display_name = 'Casey Lee'")
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    denied = await api.post(f"/v1/host/events/{event_id}/hosts/{host_id}/deny", headers=keyed(alex))
    assert denied.status_code == 204, denied.text[:200]
    [card] = await cards_svc.cards(db.db, [host_id], friend["id"])
    assert card["state"] == "denied" and card["canAnswer"] is False
    await db.db.query("UPDATE event_hosts SET ended_as = NULL WHERE id = $1", [host_id])
    [card] = await cards_svc.cards(db.db, [host_id], friend["id"])
    assert card["state"] == "ended"
    second = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": friend["id"]})
    assert second.status_code == 201, second.text[:300]
    second_id = second.json()["hostId"]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    [card] = await cards_svc.cards(db.db, [second_id], friend["id"])
    assert card["state"] == "accepted"
    removed = await api.delete(f"/v1/host/events/{event_id}/hosts/{second_id}", headers=keyed(alex))
    assert removed.status_code == 204, removed.text[:200]
    [card] = await cards_svc.cards(db.db, [second_id], friend["id"])
    assert card["state"] == "taken_off"
    third = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": friend["id"]})
    third_id = third.json()["hostId"]
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    left = await api.post(f"/v1/host/events/{event_id}/leave", headers=keyed(casey))
    assert left.status_code == 204, left.text[:200]
    [card] = await cards_svc.cards(db.db, [third_id], friend["id"])
    assert card["state"] == "left"


async def test_the_card_names_a_court_of_the_coachs_own_list(api: httpx.AsyncClient, posted: list) -> None:
    alex, _casey, _friend, alex_id, casey_id = await _coaches(api)
    event_id = await _camp(api, alex)
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    await db.db.query("INSERT INTO courts (id, provider_id, name) SELECT 'crt_mission1', id, 'Mission Hills Park' FROM providers WHERE user_id = $1", [alex_id])
    await db.db.query("UPDATE events SET court_id = 'crt_mission1', location_name = NULL WHERE id = $1", [event_id])
    for viewer in (alex_id, casey_id):
        [card] = await cards_svc.cards(db.db, [invited.json()["hostId"]], viewer)
        assert card["place"] == "Mission Hills Park"


async def test_whoever_is_invited_reads_a_draft_and_nobody_else(api: httpx.AsyncClient, posted: list) -> None:
    alex, casey, _friend, _alex_id, casey_id = await _coaches(api)
    stranger = await onboard_coach(api, await signup(api, fresh_phone(), "Nina Alvarez"), "Nina Alvarez")
    phone = fresh_phone()
    event_id = await _camp(api, alex)
    [event] = await db.db.query("SELECT status FROM events WHERE id = $1", [event_id])
    assert event["status"] == "draft"
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"userId": casey_id})
    by_phone = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(alex), json={"phone": phone})
    assert (invited.status_code, by_phone.status_code) == (201, 201)
    page = await api.get(f"/v1/host/events/{event_id}", headers=casey)
    assert page.status_code == 200, page.text[:200]
    assert (page.json()["myRole"], page.json()["invitedBy"], page.json().get("missing")) == ("invited", "Alex Rivera", None)
    assert page.json()["powersText"].startswith("You can see")
    refused = await api.get(f"/v1/host/events/{event_id}", headers=stranger)
    assert refused.status_code == 404
    late = await onboard_coach(api, await signup(api, phone, "Sam Okafor"), "Sam Okafor")
    accepted = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(late), json={"accept": True})
    assert accepted.status_code == 204, accepted.text[:200]
    waits = await api.get(f"/v1/host/events/{event_id}", headers=late)
    assert (waits.status_code, waits.json()["myRole"], waits.json().get("missing")) == (200, "pending_host_approval", None)
    declined = await api.post(f"/v1/host/events/{event_id}/host-invite/respond", headers=keyed(casey), json={"accept": False})
    assert declined.status_code == 204, declined.text[:200]
    gone = await api.get(f"/v1/host/events/{event_id}", headers=casey)
    assert gone.status_code == 404 and "Summer Camp" not in gone.text and "Alex" not in gone.text
