import httpx

from app.core import db
from app.main import app
from tests import busy_world
from tests.api.people import on_the_phone
from tests.perf import counted
from tests.world import in_days

HERE = "http://api.test"

SCREENS: list[tuple[str, str, str, dict | None, str]] = [
    ("threads", "GET", "/v1/threads", None, "coach"),
    ("read", "GET", "/v1/threads/{threadId}/messages", None, "coach"),
    ("search", "POST", "/v1/threads/search", {"q": "Family"}, "coach"),
    ("bookings", "GET", "/v1/bookings", None, "parent"),
    ("clients", "GET", "/v1/coach/clients", None, "coach"),
    ("sessions", "GET", "/v1/coach/sessions", None, "coach"),
    ("hosting", "GET", "/v1/host/events", None, "coach"),
    ("ledger", "GET", "/v1/money/ledger", None, "coach"),
    ("todo", "GET", "/v1/todo", None, "coach"),
    ("calendar", "GET", "/v1/calendar?from={since}&to={until}", None, "coach"),
]


async def _counts(api: httpx.AsyncClient, world: dict, people: dict[str, dict[str, str]]) -> dict[str, int]:
    out = {}
    for name, method, path, body, who in SCREENS:
        url = path.format(threadId=world["threads"][0], since=in_days(-30), until=in_days(29))
        for _ in range(2):
            await api.request(method, url, headers=people[who], json=body)
        async with counted() as calls:
            answer = await api.request(method, url, headers=people[who], json=body)
            assert answer.status_code == 200, (name, answer.status_code)
        out[name] = len(calls)
    return out


async def test_query_counts_do_not_grow_with_rows(database: db.Db) -> None:
    first = await busy_world.seed(database)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app, raise_app_exceptions=False), base_url=HERE) as api:
        people = {"coach": await on_the_phone(first["coach"]), "parent": await on_the_phone(first["parent"])}
        small = await _counts(api, first, people)
        await busy_world.seed(database, batch=1)
        big = await _counts(api, first, people)
    assert {name: count for name, count in big.items() if count > small[name] + 3} == {}
