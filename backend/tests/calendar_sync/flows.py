from __future__ import annotations

import asyncio
import html as entities
import json
import re
import urllib.parse
import urllib.request
from typing import Any

import httpx

SECTION = re.compile(r"<h3>(.*?) <small>(.*?) · (\d+) events</small></h3>(.*?)(?=<h3>|<h2>Last calls)", re.S)
ROW = re.compile(r"<tr><td>(.*?)</td><td>(.*?)</td><td>(.*?)</td><td>(.*?)</td><td>(.*?)</td><td>(.*?)</td></tr>", re.S)
PROVIDERS = ("google", "outlook")


class NoFollow(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read(double: str, path: str) -> str:
    with urllib.request.urlopen(double + path, timeout=10) as answered:
        return answered.read().decode()


def form_post(double: str, path: str, form: dict[str, str]) -> dict[str, Any]:
    data = urllib.parse.urlencode(form).encode()
    request = urllib.request.Request(double + path, data=data, method="POST")
    try:
        with urllib.request.build_opener(NoFollow).open(request, timeout=10) as answered:
            return {"http": answered.status, "body": answered.read().decode()}
    except urllib.error.HTTPError as failed:
        return {"http": failed.code, "location": failed.headers.get("Location", "")}


def admin(double: str, path: str, payload: dict[str, Any] | None = None, method: str = "POST") -> Any:
    data = json.dumps(payload or {}).encode()
    request = urllib.request.Request(double + path, data=data if method == "POST" else None, method=method)
    try:
        with urllib.request.build_opener(NoFollow).open(request, timeout=10) as answered:
            return json.loads(answered.read().decode() or "{}")
    except urllib.error.HTTPError as failed:
        return {"http": failed.code, "location": failed.headers.get("Location", "")}


def calls(double: str) -> list[dict[str, Any]]:
    return list(json.loads(read(double, "/calls"))["calls"])


def provider_hits(double: str, provider: str) -> int:
    return sum(1 for c in calls(double) if c["path"].startswith(f"/{provider}/") and not c["path"].endswith("/consent"))


def page_events(double: str) -> dict[tuple[str, str], list[dict[str, str]]]:
    page = read(double, "/")
    found: dict[tuple[str, str], list[dict[str, str]]] = {}
    for provider in PROVIDERS:
        marker = f"<h2>{provider}</h2>"
        if marker not in page:
            continue
        part = page.split(marker, 1)[1].split("<h2>", 1)[0]
        for _name, ref, _count, body in SECTION.findall(part):
            rows = [
                {"title": title, "start": start, "end": end, "place": place, "ref": ref, "note": note}
                for title, start, end, place, ref, note in ROW.findall(body)
            ]
            found[(provider, entities.unescape(ref))] = [{key: entities.unescape(value) for key, value in row.items()} for row in rows]
    return found


def allow(double: str, authorize_url: str, keep: set[str] | None = None) -> str:
    query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(authorize_url).query))
    provider = "google" if "/google/auth" in authorize_url else "outlook"
    consent_path = f"/{provider}/consent"
    asked = [s for s in query.get("scope", "").split(" ") if s]
    granted = [s for s in asked if keep is None or s in keep]
    form = {
        "decision": "allow",
        "redirect_uri": query.get("redirect_uri", ""),
        "state": query.get("state", ""),
        "scope": ",".join(granted),
        "code_challenge": query.get("code_challenge", ""),
        "code_challenge_method": query.get("code_challenge_method", "S256"),
    }
    outcome = form_post(double, consent_path, form)
    assert outcome.get("http") == 303, outcome
    return str(outcome["location"])


def deny(double: str, authorize_url: str) -> str:
    query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(authorize_url).query))
    provider = "google" if "/google/auth" in authorize_url else "outlook"
    form = {"decision": "deny", "redirect_uri": query.get("redirect_uri", ""), "state": query.get("state", "")}
    outcome = form_post(double, f"/{provider}/consent", form)
    assert outcome.get("http") == 303, outcome
    return str(outcome["location"])


def path_of(url: str) -> str:
    split = urllib.parse.urlsplit(url)
    return split.path + ("?" + split.query if split.query else "")


async def row_of(api: httpx.AsyncClient, headers: dict[str, str], provider: str) -> dict[str, Any]:
    answered = await api.get("/v1/calendar/connections", headers=headers)
    assert answered.status_code == 200, answered.text[:300]
    for row in answered.json()["providers"]:
        if row["provider"] == provider:
            return dict(row)
    raise AssertionError(f"no {provider} row in {answered.text[:300]}")


async def connect(api: httpx.AsyncClient, headers: dict[str, str], double: str, provider: str, ref: str) -> dict[str, Any]:
    authz = await api.post(f"/v1/calendar/connections/{provider}/authorization", headers=headers, json={"client": "web"})
    assert authz.status_code == 200, authz.text[:300]
    assert authz.json()["authorizeUrl"].startswith(double), authz.text[:300]
    callback = await api.get(path_of(allow(double, authz.json()["authorizeUrl"])), headers=headers)
    assert callback.status_code == 303, callback.text[:300]
    grant = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(callback.headers["location"]).query)).get("grant", "")
    assert grant, callback.headers["location"]
    claimed = await api.post(f"/v1/calendar/connections/{provider}/grant", headers=headers, json={"grant": grant})
    assert claimed.status_code == 200, claimed.text[:300]
    assert claimed.json()["state"] == "choose_calendar", claimed.text[:300]
    done = await api.put(f"/v1/calendar/connections/{provider}", headers=headers, json={"calendar": ref})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["state"] == "connected", done.text[:300]
    return dict(done.json())


async def wait_events(double: str, provider: str, ref: str, count: int, within: float = 60) -> list[dict[str, str]]:
    for _ in range(int(within * 2)):
        seen = page_events(double).get((provider, ref), [])
        if len(seen) == count:
            return seen
        await asyncio.sleep(0.5)
    raise AssertionError(f"wanted {count} events in {provider}/{ref}")


async def table_text(database) -> str:
    tables = await database.query("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'")
    chunks = []
    for table in tables:
        for row in await database.query(f'SELECT * FROM "{table["name"]}"'):
            chunks.append(" ".join("" if value is None else str(value) for value in row.values()))
    return "\n".join(chunks)
