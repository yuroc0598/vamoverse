from typing import Any
from urllib.parse import urlencode

from app.core import db
from tests import world
from tests.connector.assistant import (
    _client,
    _ip,
    _oauth_user,
)


async def _post(client: Any, path: str, **kwargs: Any) -> Any:
    headers = {"x-forwarded-for": _ip(), "origin": "http://localhost:3000"}
    headers.update(kwargs.pop("headers", {}))
    return await client.post(path, headers=headers, **kwargs)


async def test_rate_limit_hammers_hit_429(database: db.Db) -> None:
    actor = await world.player()
    await _oauth_user(actor)
    async with await _client() as client:
        ip = _ip()
        last = None
        for _ in range(31):
            last = await client.get("/api/oauth/oauth2/authorize?response_type=code", headers={"x-forwarded-for": ip})
        assert last is not None and last.status_code == 429, last.status_code if last else None
        for _ in range(31):
            last = await _post(
                client, "/api/oauth/oauth2/token", content=urlencode({"grant_type": "bad"}), headers={"content-type": "application/x-www-form-urlencoded"}
            )
        assert last is not None and last.status_code == 429, last.status_code if last else None
        for _ in range(31):
            last = await _post(client, "/api/oauth/oauth2/token", content="{}", headers={"content-type": "application/json"})
        assert last is not None and last.status_code == 429, last.status_code if last else None
        uip = _ip()
        for _ in range(61):
            last = await client.get("/api/oauth/oauth2/userinfo", headers={"x-forwarded-for": uip, "origin": "http://localhost:3000"})
        assert last is not None and last.status_code == 429, last.status_code if last else None
        iip = _ip()
        for _ in range(101):
            last = await client.post(
                "/api/oauth/oauth2/introspect",
                content=urlencode({"token": "x"}),
                headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": iip, "origin": "http://localhost:3000"},
            )
        assert last is not None and last.status_code == 429, last.status_code if last else None
        rip = _ip()
        for _ in range(31):
            last = await client.post(
                "/api/oauth/oauth2/revoke",
                content=urlencode({"token": "x"}),
                headers={"content-type": "application/x-www-form-urlencoded", "x-forwarded-for": rip, "origin": "http://localhost:3000"},
            )
        assert last is not None and last.status_code == 429, last.status_code if last else None
        gip = _ip()
        for _ in range(7):
            last = await client.post("/api/oauth/oauth2/register", content="x=1", headers={"x-forwarded-for": gip, "origin": "http://localhost:3000"})
        assert last is not None and last.status_code == 429, last.status_code if last else None
        nip = _ip()
        for _ in range(101):
            last = await client.post("/api/oauth/oauth2/introspect", content="token=x", headers={"x-forwarded-for": nip, "origin": "http://localhost:3000"})
        assert last is not None and last.status_code == 429, last.status_code if last else None
        wip = _ip()
        for _ in range(7):
            last = await client.post(
                "/api/oauth/oauth2/register", content="x=1", headers={"content-type": "text/plain", "x-forwarded-for": wip, "origin": "http://localhost:3000"}
            )
        assert last is not None and last.status_code == 429, last.status_code if last else None
