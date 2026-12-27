import json
import os
import re
from pathlib import Path
from typing import Any

import httpx
import pytest

from app.core import db
from app.core.ids import new_id
from app.domains.chat.service.lessons import post_lesson_request
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed

KEPT = Path(__file__).parents[3] / "ios-native/VamoKit/Tests/VamoKitTests/Fixtures/chat.updateCards.json"
DAY = {"startDate": world.in_days(20), "endDate": world.in_days(20), "startTime": "09:00", "endTime": "12:00"}
DOUBLES = {"format": "doubles", "gender": "open", "level": {"system": "ntrp", "min": 2, "max": 5}}
OPTIONS: dict[str, dict[str, Any]] = {
    "camp": {"label": "Whole camp", "priceCents": 0},
    "match": {"label": "Doubles", "priceCents": 0, "capacity": 16, "division": DOUBLES},
}


async def _update(api: httpx.AsyncClient, person: Any, wanted: str) -> dict[str, Any]:
    phone = await on_the_phone(person)
    [thread] = (await api.get("/v1/threads", headers=phone)).json()["items"]
    rows = (await api.get(f"/v1/threads/{thread['id']}/messages", headers=phone)).json()["messages"]
    [update] = [row["update"] for row in rows if row["update"] and row["update"]["kind"] == wanted]
    return update


async def _cohost(api: httpx.AsyncClient, kind: str) -> dict[str, Any]:
    maria, alex = await world.coach("Maria Lopez"), await world.coach("Alex Rivera")
    phone = await on_the_phone(maria)
    wish = {
        "kind": kind,
        "title": {"camp": "Winter Junior Camp", "match": "Winter Doubles Clinic"}[kind],
        "locationName": "Mission Hills Park",
        "capacity": 16,
        "schedule": DAY,
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [OPTIONS[kind]],
    }
    made = await api.post("/v1/host/events", headers=keyed(phone), json=wish)
    assert made.status_code == 201, made.text[:300]
    event_id = made.json()["event"]["id"]
    await db.db.query(
        "UPDATE event_days SET starts_at = '2026-12-20T17:00:00Z', ends_at = '2026-12-20T20:00:00Z' WHERE event_id = $1",
        [event_id],
    )
    invited = await api.post(f"/v1/host/events/{event_id}/hosts", headers=keyed(phone), json={"userId": alex["userId"]})
    assert invited.status_code == 201, invited.text[:300]
    return {"received": await _update(api, alex, "cohost_invite"), "sent": await _update(api, maria, "cohost_invite")}


async def _lesson(api: httpx.AsyncClient) -> dict[str, Any]:
    alex, maya = await world.coach("Alex Rivera"), await world.player("Maya Chen")
    [player] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [maya["userId"]])
    [asked] = await db.db.query(
        "INSERT INTO lesson_requests (id, coach_provider_id, player_id, booked_by_user_id, status, created_at)"
        " VALUES ($1, $2, $3, $4, 'requested', '2026-12-01T18:00:00Z') RETURNING id",
        [new_id("lrq"), alex["providerId"], player["id"], maya["userId"]],
    )
    await post_lesson_request(db.db, asked["id"])
    return {"coach": await _update(api, alex, "lesson_request"), "family": await _update(api, maya, "lesson_request")}


def _plain(answers: dict[str, Any]) -> dict[str, Any]:
    text = json.dumps(answers, ensure_ascii=False)
    for number, found in enumerate(dict.fromkeys(re.findall(r"\b(?:usr|evt|eho|lrq|ply|prv|pro)_[0-9a-f]{32}\b", text)), 1):
        text = text.replace(found, f"{found.split('_')[0]}_{number}")
    return json.loads(re.sub(r'"version": "[^"]+"', '"version": "v1"', text))


@pytest.mark.parametrize("name", ["cohostCamp", "cohostTournament", "lessonRequest"])
async def test_the_cards_of_a_chat_are_the_ones_both_apps_are_tested_with(api: httpx.AsyncClient, database: db.Db, name: str) -> None:
    made = {"cohostCamp": lambda: _cohost(api, "camp"), "cohostTournament": lambda: _cohost(api, "match"), "lessonRequest": lambda: _lesson(api)}
    answers = _plain(await made[name]())
    if os.environ.get("KEEP_CARD_SAMPLES"):
        kept = json.loads(KEPT.read_text()) if KEPT.exists() else {}
        KEPT.write_text(json.dumps({**kept, name: answers}, ensure_ascii=False, indent=2, sort_keys=True) + "\n")
    assert answers == json.loads(KEPT.read_text())[name]
