import httpx

from app.core import db
from tests import world


async def _code_of(user_id: str) -> str:
    [row] = await db.db.query("SELECT share_code FROM users WHERE id = $1", [user_id])
    return row["share_code"]


async def test_signed_out_profile_hides_switched_off_lines(api: httpx.AsyncClient) -> None:
    coach = await world.coach("Pam Public")
    await db.db.query("UPDATE users SET city = 'Fremont', about_me = 'Hi, I coach.' WHERE id = $1", [coach["userId"]])
    await db.db.query("INSERT INTO profile_line_visibility (owner_user_id, line, visible) VALUES ($1, 'city', false)", [coach["userId"]])
    answer = await api.get(f"/v1/public/people/{await _code_of(coach['userId'])}")
    assert answer.status_code == 200
    shown = answer.json()
    assert shown["name"] == coach["displayName"]
    assert shown["city"] is None
    assert shown["aboutMe"] == "Hi, I coach."
    assert shown["coach"] is not None and shown["coach"]["slug"]
    assert "follow" not in shown and "followCounts" not in shown


async def test_unknown_code_is_404(api: httpx.AsyncClient) -> None:
    assert (await api.get("/v1/public/people/s1_nonexistent")).status_code == 404
    assert (await api.get("/v1/public/people/bogus")).status_code == 404
