import re

import httpx

from app.core import db
from tests.stories.conftest import keyed
from tests.stories.people import coach, player, player_id


async def search(api: httpx.AsyncClient, headers: dict, query: str) -> dict:
    found = await api.post("/v1/people/search", headers=headers, json={"query": query})
    assert found.status_code == 200, found.text[:300]
    return found.json()


async def invite_code(api: httpx.AsyncClient, coach_headers: dict) -> str:
    page = (await api.get("/v1/coach/invite-page", headers=coach_headers)).json()["inviteUrl"]
    return re.search(r"invite=([0-9a-f]+)", page).group(1)


async def picker_world(api: httpx.AsyncClient) -> dict:
    teacher, teacher_headers = await coach("Coach Al")
    visible = await api.patch("/v1/me/account", headers=keyed(teacher_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    student, student_headers = await player("Sam Student")
    visible = await api.patch("/v1/me/account", headers=keyed(student_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    await db.db.query("UPDATE users SET phone = '+15105550199', phone_verified_at = now() WHERE id = $1", [student["userId"]])
    joined = await api.post("/v1/me/coaches", headers=keyed(student_headers), json={"code": await invite_code(api, teacher_headers)})
    assert joined.status_code == 201, joined.text[:300]
    other, other_headers = await player("Rae Other")
    visible = await api.patch("/v1/me/account", headers=keyed(other_headers), json={"findVisibility": "everyone"})
    assert visible.status_code == 200, visible.text[:200]
    await db.db.query("UPDATE users SET phone = '+14155550100', phone_verified_at = now() WHERE id = $1", [other["userId"]])
    return {
        "teacher": teacher,
        "teacher_headers": teacher_headers,
        "student": student,
        "other": other,
        "other_headers": other_headers,
    }


async def test_picker_flags_active_student(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await picker_world(api)
    got = await search(api, w["teacher_headers"], "")
    by_name = {r["name"]: r for r in got["results"]}
    assert by_name["Sam Student"]["isStudent"] is True
    assert by_name["Rae Other"]["isStudent"] is False


async def test_picker_no_student_flags_for_non_coach(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await picker_world(api)
    got = await search(api, w["other_headers"], "Sam")
    assert "Sam Student" in [r["name"] for r in got["results"]]
    assert [r["isStudent"] for r in got["results"]] == [False] * len(got["results"])


async def test_picker_matches_complete_phone_and_names(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await picker_world(api)
    assert "Sam Student" not in [r["name"] for r in (await search(api, w["teacher_headers"], "5550199"))["results"]]
    assert "Sam Student" in [r["name"] for r in (await search(api, w["teacher_headers"], "Sam"))["results"]]
    assert "Sam Student" in [r["name"] for r in (await search(api, w["teacher_headers"], "5105550199"))["results"]]


async def test_picker_exact_phone_reply(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await picker_world(api)
    full = await search(api, w["teacher_headers"], "+15105550199")
    assert full["phone"] == "+15105550199"
    assert "Sam Student" in [r["name"] for r in full["results"]]


async def test_picker_stops_flagging_removed_student(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await picker_world(api)
    removed = await api.delete(f"/v1/coach/clients/{await player_id(w['student']['userId'])}", headers=w["teacher_headers"])
    assert removed.status_code == 204, removed.text[:200]
    got = await search(api, w["teacher_headers"], "Sam")
    assert "Sam Student" in [r["name"] for r in got["results"]]
    [row] = [r for r in got["results"] if r["name"] == "Sam Student"]
    assert row["isStudent"] is False
