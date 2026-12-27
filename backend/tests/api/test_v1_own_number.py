from __future__ import annotations

from itertools import count
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.accounts.copy import SHARE_COPY
from tests import world
from tests.api.people import on_the_phone

UNUSED = "+12025550143"
SPELLINGS = ["+1{0}{1}{2}", "({0}) {1}-{2}", "1-{0}-{1}-{2}", "{0}.{1}.{2}"]
BOOKKEEPING = ("api_requests", "rate_limits")
KINDS = {
    "camp": {"kind": "camp", "options": [{"label": "Whole camp", "priceCents": 0}]},
    "tournament": {"kind": "match", "options": [{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}]},
}


@pytest.fixture(params=["next in line", "the hundredth"])
def in_turn(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> None:
    if request.param == "the hundredth":
        monkeypatch.setattr(world, "_numbers", count(100))


async def _coach() -> dict:
    teacher = await world.coach()
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    [me] = await db.db.query("SELECT phone FROM users WHERE id = $1", [teacher["userId"]])
    return {"actor": teacher, "phone": me["phone"], "headers": await on_the_phone(teacher)}


def _spelled(phone: str, spelling: str) -> str:
    return spelling.format(phone[2:5], phone[5:8], phone[8:])


async def _rows() -> dict[str, int]:
    names = [r["name"] for r in await db.db.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'")]
    return {name: (await db.db.query(f'SELECT count(*)::int AS n FROM "{name}"'))[0]["n"] for name in names if name not in BOOKKEEPING}


async def _send(api: httpx.AsyncClient, coach: dict, path: str, body: dict) -> httpx.Response:
    return await api.post(path, headers={**coach["headers"], "Idempotency-Key": uuid4().hex}, json=body)


async def _class(coach: dict) -> str:
    made = await world.lesson(coach["actor"], kind="group", capacity=6)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [made["offering"]["id"]])
    return session["id"]


def _private(phone: str) -> dict:
    when = {"startDate": world.in_days(5), "startTime": "16:00", "durationMinutes": 60}
    return {"kind": "private", "title": "Private lesson", "audience": "all", "capacity": 1, "priceCents": 0, "forPhone": phone, "forName": "Me", **when}


async def _refused(api: httpx.AsyncClient, coach: dict, path: str, body: dict) -> None:
    before = await _rows()
    answer = await _send(api, coach, path, body)
    assert answer.status_code == 409, answer.text[:300]
    assert answer.json()["error"]["message"] == SHARE_COPY["ownNumber"]
    assert answer.json()["error"]["details"]["reason"] == "cannot_text_self"
    assert await _rows() == before


@pytest.mark.parametrize("spelling", SPELLINGS)
async def test_the_own_number_is_refused_for_a_class_a_lesson_and_a_text(api: httpx.AsyncClient, in_turn: None, spelling: str) -> None:
    coach = await _coach()
    mine = _spelled(coach["phone"], spelling)
    session_id = await _class(coach)
    await _refused(api, coach, f"/v1/coach/sessions/{session_id}/phone-invites", {"phone": mine, "name": "Me"})
    await _refused(api, coach, "/v1/coach/offerings", _private(mine))
    await _refused(api, coach, "/v1/coach/text-invites", {"people": [{"name": "Jo", "phone": UNUSED}, {"name": "Me", "phone": mine}]})


@pytest.mark.parametrize("kind", KINDS)
async def test_the_own_number_is_refused_for_a_camp_and_a_tournament(api: httpx.AsyncClient, in_turn: None, kind: str) -> None:
    coach = await _coach()
    made = await world.camp(coach["actor"], **KINDS[kind])
    path = f"/v1/host/events/{made['event']['id']}"
    invites = f"{path}/options/{made['options'][0]['id']}/phone-invites"
    for spelling in SPELLINGS:
        await _refused(api, coach, invites, {"phone": _spelled(coach["phone"], spelling), "name": "Me"})
    before = await _rows()
    host = await _send(api, coach, f"{path}/hosts", {"phone": coach["phone"]})
    assert (host.status_code, host.json()["error"]["details"]["reason"]) == (409, "already_host")
    assert await _rows() == before
    other = await _send(api, coach, invites, {"phone": UNUSED, "name": "Jo"})
    assert other.status_code == 201, other.text[:300]
    assert other.json()["inviteId"]


async def test_the_own_card_in_a_list_of_contacts_is_left_out(api: httpx.AsyncClient, in_turn: None) -> None:
    coach = await _coach()
    contacts = [{"name": "Me", "phone": _spelled(coach["phone"], SPELLINGS[1])}, {"name": "Jo", "phone": UNUSED}]
    added = await _send(api, coach, "/v1/coach/client-invites", {"contacts": contacts})
    assert added.status_code == 201, added.text[:300]
    assert (added.json()["added"], added.json()["failed"]) == (1, [{"name": "Me", "reason": "That’s you."}])
    assert [r["phone"] for r in await db.db.query("SELECT phone FROM client_invites")] == [UNUSED]


async def test_another_number_is_invited_as_before(api: httpx.AsyncClient, in_turn: None) -> None:
    coach = await _coach()
    session_id = await _class(coach)
    sent = await _send(api, coach, f"/v1/coach/sessions/{session_id}/phone-invites", {"phone": UNUSED, "name": "Jo"})
    assert sent.status_code == 201, sent.text[:300]
    assert sent.json()["seriesScoped"] is False
    assert await db.db.query("SELECT session_id AS s FROM session_phone_invites") == [{"s": session_id}]
    lesson = await _send(api, coach, "/v1/coach/offerings", _private(UNUSED))
    assert lesson.status_code == 201, lesson.text[:300]
