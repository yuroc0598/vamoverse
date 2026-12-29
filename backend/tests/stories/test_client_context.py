import json
from uuid import uuid4

import httpx
import pytest

from app.core import db
from app.domains.connector.mcp.tools.coach import COACH_SCHEMAS
from tests.api.people import on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed
from tests.world import junior


async def _join(api: httpx.AsyncClient, coach_headers: dict, who: dict, player_id: str | None = None) -> None:
    page = await api.get("/v1/coach/invite-page", headers=coach_headers, timeout=120.0)
    assert page.status_code == 200, page.text[:200]
    code = page.json()["inviteUrl"].split("invite=")[-1]
    joined = await api.post(
        "/v1/me/coaches",
        headers={**keyed(await on_the_phone(who)), "Idempotency-Key": uuid4().hex},
        json={"code": code, **({"playerId": player_id} if player_id else {})},
        timeout=120.0,
    )
    assert joined.status_code == 201, joined.text[:300]


async def _sold(database: db.Db, coach: dict, holder: dict, kinds: list, duration: int | None, total: int = 10, used: int = 0) -> None:
    package_id = f"pkg_{uuid4().hex[:12]}"
    await database.query(
        "INSERT INTO packages (id, provider_id, name, credits, price_cents, kinds, duration_minutes, active)"
        " VALUES ($1, $2, 'Fixture pack', $3, 8000, $4, $5, true)",
        [package_id, coach["providerId"], total, kinds, duration],
    )
    await database.query(
        "INSERT INTO package_purchases (id, package_id, provider_id, owner_user_id, kinds, credits_total, duration_minutes, credits_used, status)"
        " VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')",
        [f"pkp_{uuid4().hex[:12]}", package_id, coach["providerId"], holder["userId"], kinds, total, duration, used],
    )


async def _world(api: httpx.AsyncClient, database: db.Db) -> dict:
    alex, ahead = await people.coach()
    olivia, _ = await people.coach("Olivia Other")
    maya, _ = await people.player("Maya Chen")
    await _join(api, ahead, maya)
    await _join(api, keyed(await on_the_phone(olivia)), maya)
    await _sold(database, alex, maya, ["private"], 60, total=10, used=4)
    await _sold(database, olivia, maya, ["group"], None, total=5)
    pat, _ = await people.player("Pat Plain")
    await _join(api, ahead, pat)
    eve, _ = await people.player("Eve Stranger")
    return {"alex": alex, "ahead": ahead, "olivia": olivia, "maya": maya, "pat": pat, "eve": eve}


async def _ctx(api: httpx.AsyncClient, coach: dict, user_id: str) -> httpx.Response:
    return await api.get(f"/v1/coach/client-context/{user_id}", headers=keyed(await on_the_phone(coach)), timeout=120.0)


async def _profile(api: httpx.AsyncClient, coach: dict, user_id: str) -> httpx.Response:
    return await api.get(f"/v1/people/{user_id}", headers=keyed(await on_the_phone(coach)), timeout=120.0)


def _reason(response: httpx.Response) -> str:
    if response.status_code < 400:
        return "ok"
    body = response.json().get("error", {})
    return f"{response.status_code}:{body.get('code')}:{body.get('message')}"


class _Sql:
    def __init__(self, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
        self.seen: list[str] = []
        real = database.query

        async def recording(sql: str, params: object = ()) -> list:
            self.seen.append(sql)
            return await real(sql, params)

        monkeypatch.setattr(database, "query", recording)


async def test_active_client_shape_matches_page(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    answer = await _ctx(api, w["alex"], w["maya"]["userId"])
    assert answer.status_code == 200, answer.text[:300]
    body = answer.json()
    assert list(body) == ["client"]
    assert sorted(body["client"]) == ["playerId", "prepaid"]
    assert body["client"]["playerId"] == w["maya"]["playerId"]
    page = await api.get(f"/v1/coach/clients/{w['maya']['playerId']}", headers=w["ahead"], timeout=120.0)
    assert page.json()["prepaid"] == body["client"]["prepaid"]
    [row] = body["client"]["prepaid"]["rows"]
    assert len(body["client"]["prepaid"]["rows"]) == 1
    assert row["label"] == "Private lessons · 60 min" and (row["left"], row["of"], row["text"]) == (6, 10, "6 of 10 left")


async def test_no_pack_means_null_prepaid(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    assert (await _ctx(api, w["alex"], w["pat"]["userId"])).json() == {"client": {"playerId": w["pat"]["playerId"], "prepaid": None}}


async def test_each_coach_sees_own_pack(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    for_olivia = (await _ctx(api, w["olivia"], w["maya"]["userId"])).json()["client"]["prepaid"]["rows"]
    assert len(for_olivia) == 1
    assert (for_olivia[0]["left"], for_olivia[0]["of"]) == (5, 5)
    for_alex = (await _ctx(api, w["alex"], w["maya"]["userId"])).json()
    assert (for_alex["client"]["prepaid"]["rows"][0]["left"], for_alex["client"]["prepaid"]["rows"][0]["of"]) == (6, 10)
    assert "Group" not in json.dumps(for_alex)
    assert (await _ctx(api, w["olivia"], w["pat"]["userId"])).json() == {"client": None}


async def test_stranger_and_archived_are_null(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await _world(api, database)
    sql = _Sql(database, monkeypatch)
    assert (await _ctx(api, w["alex"], w["eve"]["userId"])).json() == {"client": None}
    assert not any("package_purchases" in q for q in sql.seen)
    player_id = await people.player_id(w["pat"]["userId"])
    removed = await api.delete(f"/v1/coach/clients/{player_id}", headers=w["ahead"], timeout=120.0)
    assert removed.status_code in (200, 204), removed.text[:300]
    sql.seen.clear()
    assert (await _ctx(api, w["alex"], w["pat"]["userId"])).json() == {"client": None}
    assert not any("package_purchases" in q for q in sql.seen)


async def test_guardian_of_clients_is_null(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await _world(api, database)
    dave, _ = await people.player("Dave Kim")
    kid = await junior(dave, "Leo Kim", 2015)
    await _join(api, w["ahead"], dave, kid["id"])
    await _sold(database, w["alex"], dave, ["private"], 60)
    sql = _Sql(database, monkeypatch)
    assert (await _ctx(api, w["alex"], dave["userId"])).json() == {"client": None}
    assert not any("package_purchases" in q for q in sql.seen)

    assert kid["id"] not in json.dumps((await _ctx(api, w["alex"], dave["userId"])).json())


async def test_client_and_guardian_gets_own_row(api: httpx.AsyncClient, database: db.Db) -> None:

    w = await _world(api, database)
    kid = await junior(w["maya"], "Mia Chen", 2016)
    await _join(api, w["ahead"], w["maya"], kid["id"])
    answer = (await _ctx(api, w["alex"], w["maya"]["userId"])).json()
    assert answer["client"]["playerId"] == w["maya"]["playerId"]
    assert kid["id"] not in json.dumps(answer)
    assert "Mia" not in json.dumps(answer)


async def test_hidden_and_blocked_open_profile_hide_context(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    w = await _world(api, database)
    gated = [
        (
            "person block",
            "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)",
            [w["alex"]["userId"], w["maya"]["userId"]],
            w["maya"]["userId"],
        ),
        (
            "reverse block",
            "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)",
            [w["pat"]["userId"], w["alex"]["userId"]],
            w["pat"]["userId"],
        ),
        (
            "business block",
            "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)",
            [w["alex"]["providerId"], w["maya"]["userId"]],
            w["maya"]["userId"],
        ),
        ("hidden", "UPDATE users SET find_visibility = 'none' WHERE id = $1", [w["pat"]["userId"]], w["pat"]["userId"]),
        ("connections", "UPDATE users SET find_visibility = 'connections' WHERE id = $1", [w["eve"]["userId"]], w["eve"]["userId"]),
    ]
    gone = [
        ("deleted", "UPDATE users SET deleted_at = now() WHERE id = $1", [w["pat"]["userId"]], w["pat"]["userId"]),
        ("unboarded", "UPDATE users SET onboarded_at = NULL WHERE id = $1", [w["pat"]["userId"]], w["pat"]["userId"]),
        ("unconfirmed", "UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [w["pat"]["userId"]], w["pat"]["userId"]),
    ]
    for label, sql_text, params, target in gated:
        await database.query(sql_text, params)
        sql = _Sql(database, monkeypatch)
        assert _reason(await _ctx(api, w["alex"], target)).startswith("404:not_found:"), label
        assert _reason(await _profile(api, w["alex"], target)) == "ok", label
        assert not any("package_purchases" in q for q in sql.seen), label
        monkeypatch.undo()
        await database.query("DELETE FROM user_blocks")
        await database.query("DELETE FROM provider_blocks")
        await database.query(
            "UPDATE users SET find_visibility = 'everyone', deleted_at = NULL,"
            " onboarded_at = COALESCE(onboarded_at, now()), adult_confirmed_at = COALESCE(adult_confirmed_at, now())"
        )
    for label, sql_text, params, target in gone:
        await database.query(sql_text, params)
        sql = _Sql(database, monkeypatch)
        seen = _reason(await _ctx(api, w["alex"], target))
        via_profile = _reason(await _profile(api, w["alex"], target))
        assert via_profile.startswith("404:not_found:"), label
        assert seen == via_profile, label
        assert not any("package_purchases" in q for q in sql.seen), label
        monkeypatch.undo()
        await database.query("DELETE FROM user_blocks")
        await database.query("DELETE FROM provider_blocks")
        await database.query(
            "UPDATE users SET find_visibility = 'everyone', deleted_at = NULL,"
            " onboarded_at = COALESCE(onboarded_at, now()), adult_confirmed_at = COALESCE(adult_confirmed_at, now())"
        )


async def test_connection_opens_client_keeps_context(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    await database.query("UPDATE users SET find_visibility = 'connections' WHERE id = ANY($1::text[])", [[w["eve"]["userId"], w["pat"]["userId"]]])
    assert _reason(await _ctx(api, w["alex"], w["eve"]["userId"])).startswith("404:")
    assert (await _ctx(api, w["alex"], w["pat"]["userId"])).json()["client"]["playerId"] == w["pat"]["playerId"]
    pair = sorted([w["alex"]["userId"], w["eve"]["userId"]])
    await database.query("INSERT INTO connections (user_a, user_b, source) VALUES ($1, $2, 'request')", pair)
    assert (await _ctx(api, w["alex"], w["eve"]["userId"])).json() == {"client": None}


async def test_caller_must_be_provider(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    assert _reason(await _ctx(api, w["maya"], w["pat"]["userId"])).startswith("403:")
    assert _reason(await _ctx(api, w["eve"], w["maya"]["userId"])).startswith("403:")
    bare = await api.get(f"/v1/coach/client-context/{w['maya']['userId']}", timeout=120.0)
    assert _reason(bare).startswith("401:")


async def test_profile_fields_untouched(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    seen = await _profile(api, w["alex"], w["maya"]["userId"])
    assert seen.status_code == 200, seen.text[:300]
    body = seen.json()
    assert sorted(body) == [
        "aboutMe",
        "blocked",
        "childCount",
        "children",
        "city",
        "connection",
        "follow",
        "followCounts",
        "invite",
        "name",
        "photoUrl",
        "ratingText",
        "role",
        "roleLabel",
        "target",
        "userId",
        "username",
    ]

    assert w["maya"]["playerId"] not in json.dumps(body)


async def test_rate_limit_120_per_minute(api: httpx.AsyncClient, database: db.Db) -> None:
    w = await _world(api, database)
    for _ in range(120):
        response = await api.get(f"/v1/coach/client-context/{w['pat']['userId']}", headers=keyed(await on_the_phone(w["alex"])), timeout=120.0)
        assert response.status_code == 200, response.text[:200]
    assert _reason(await _ctx(api, w["alex"], w["pat"]["userId"])).startswith("429:")
    assert (await _profile(api, w["alex"], w["pat"]["userId"])).json()["userId"] == w["pat"]["userId"]


def test_assistant_has_no_context_tool() -> None:

    assert all("context" not in name for name in COACH_SCHEMAS)
