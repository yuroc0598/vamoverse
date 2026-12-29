import re

import httpx

from app.core import db
from tests import world
from tests.stories.people import book, coach, player, series
from tests.stories.test_me_coach_lists import _camp


async def test_offering_price_cancel_lines_and_client_rating(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    await db.db.query("UPDATE providers SET cancel_window_hours = 24 WHERE id = $1", [teacher["providerId"]])
    await world.lesson(teacher, title="Paid clinic", priceCents=9000, methods=["cash"])
    await world.lesson(teacher, title="Free clinic", startDate=world.in_days(3))
    summer_id = await _camp(
        api, teacher_headers, "Camp", 14, publish=False, options=[{"label": "Both days", "priceCents": 20000}, {"label": "Day one", "priceCents": 12000}]
    )
    assert summer_id is not None
    lessons = await api.get("/v1/coach/offerings", headers=teacher_headers, params={"kind": "lessons"})
    assert [(c["title"], c["priceText"], c["cancelText"]) for c in lessons.json()["current"]] == [
        ("Paid clinic", "$90", "Free to cancel until 24 hours before."),
        ("Free clinic", "Free", "Free to cancel."),
        ("Camp", "from $120", lessons.json()["current"][2]["cancelText"]),
    ]
    assert re.match(r"^Free to cancel until \w{3}, \w{3} \d{1,2}\.$", lessons.json()["current"][2]["cancelText"])
    assert lessons.json()["current"][2]["id"] == summer_id
    group = await world.lesson(teacher, capacity=4, startDate=world.in_days(4))
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    maya, maya_headers = await player("Maya Chen")
    rated = await api.put("/v1/me/level", headers=maya_headers, json={"playsTennis": True, "level": {"utrSingles": 4.5}})
    assert rated.status_code == 200, rated.text[:300]
    await book(api, maya, row["id"])
    [client] = (await api.get("/v1/coach/clients", headers=teacher_headers)).json()["items"]
    assert (client["playerName"], client["ratingText"]) == ("Maya Chen", "UTR 4.5")


async def test_me_money_row(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")

    async def money_row(headers: dict) -> dict:
        page = await api.get("/v1/me", headers=headers)
        assert page.status_code == 200, page.text[:300]
        [group] = [g for g in page.json()["groups"] if g["key"] == "money"]
        return group["rows"][0]

    assert (await money_row(teacher_headers))["key"] == "money"
    assert (await money_row(teacher_headers))["title"] == "Money"
    assert (await money_row(teacher_headers))["path"] == "/money"
    assert (await money_row(teacher_headers))["detail"] is None
    payhow = await api.patch("/v1/coach/pay-methods", headers=teacher_headers, json={"venmoHandle": "alex-rivera", "takesCash": True})
    assert payhow.status_code in (200, 204), payhow.text[:300]
    assert (await money_row(teacher_headers))["detail"] is None
    session_id = await series(teacher, title="Paid", capacity=4, priceCents=3000, methods=["cash"], audience="all", startDate=world.in_days(10))
    maya, maya_headers = await player("Maya Chen")
    assert (await money_row(maya_headers))["title"] == "Money"
    assert (await money_row(maya_headers))["detail"] is None
    await book(api, maya, session_id, method="cash")
    assert (await money_row(teacher_headers))["detail"] == "$30 to receive"
    assert (await money_row(maya_headers))["detail"] == "$30 to pay"


async def test_rating_lines(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, teacher_headers = await coach("Alex Rivera")
    group = await world.lesson(teacher, capacity=4)
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [group["offering"]["id"]])
    maya, maya_headers = await player("Maya Chen")
    rated = await api.put("/v1/me/level", headers=maya_headers, json={"playsTennis": True, "level": {"ntrp": 3}})
    assert rated.status_code == 200, rated.text[:300]
    page = await api.get("/v1/me", headers=maya_headers)
    assert page.json()["groups"][0]["rows"][0]["detail"] == "NTRP 3.0"
    await book(api, maya, row["id"])
    [client] = (await api.get("/v1/coach/clients", headers=teacher_headers)).json()["items"]
    assert client["ratingText"] == "NTRP 3.0"
    person = await api.get(f"/v1/coach/players/{maya['playerId']}", headers=teacher_headers)
    assert person.json()["rating"] == "NTRP 3.0"
    rated = await api.put("/v1/me/level", headers=maya_headers, json={"playsTennis": True, "level": {"ntrp": None, "utrSingles": 4.5, "wtn": 22}})
    assert rated.status_code == 200, rated.text[:300]
    page = await api.get("/v1/me", headers=maya_headers)
    assert page.json()["groups"][0]["rows"][0]["detail"] == "UTR 4.5 · WTN 22"
    person = await api.get(f"/v1/coach/players/{maya['playerId']}", headers=teacher_headers)
    assert person.json()["rating"] == "UTR 4.5"
