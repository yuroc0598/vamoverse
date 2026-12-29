import re

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import delete_account, on_the_phone
from tests.stories import people
from tests.stories.conftest import keyed


async def _feed(api: httpx.AsyncClient, person: dict) -> dict:
    answer = await api.put("/v1/calendar/feed", headers=keyed(await on_the_phone(person)), json={}, timeout=120.0)
    assert answer.status_code == 200, answer.text[:200]
    return answer.json()


async def _fetch(api: httpx.AsyncClient, url: str, ip: str | None = None) -> httpx.Response:
    path = "/" + url.split("://", 1)[1].split("/", 1)[1]
    headers = {"x-real-ip": ip} if ip else {}
    return await api.get(path, headers=headers)


async def test_feed_links_are_stable_and_private(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Feed")
    first = await _feed(api, person)
    second = await _feed(api, person)
    assert first["httpsUrl"] == second["httpsUrl"]
    assert re.match(r"^https?://.+/api/calendar/[A-Za-z0-9_-]{30,}\.ics$", first["httpsUrl"]), first["httpsUrl"]
    assert first["webcalUrl"] == re.sub(r"^https?:", "webcal:", first["httpsUrl"])
    assert first["googleUrl"].startswith("https://calendar.google.com/calendar/r?cid=")
    assert person["userId"] not in first["httpsUrl"]
    got = await _fetch(api, first["httpsUrl"])
    assert got.status_code == 200, got.text[:200]


async def test_reset_kills_the_old_link(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Feed")
    old = await _feed(api, person)
    assert (await _fetch(api, old["httpsUrl"])).status_code == 200
    reset = await api.post("/v1/calendar/feed/reset", headers=keyed(await on_the_phone(person)), json={}, timeout=120.0)
    assert reset.status_code == 200, reset.text[:200]
    fresh = reset.json()
    assert fresh["httpsUrl"] != old["httpsUrl"]
    assert (await _fetch(api, old["httpsUrl"])).status_code == 404
    assert (await _fetch(api, fresh["httpsUrl"])).status_code == 200
    assert (await _fetch(api, fresh["httpsUrl"].replace(fresh["httpsUrl"].rsplit("/", 1)[1], "not-a-token.ics"))).status_code == 404


async def test_cancelled_items_stay_seven_days_then_drop(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    await _db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-rivera' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    session = {"id": await people.session_id(group["offering"]["id"])}
    person = await world.player("Maya Feed")
    made = await world.booked(person, session["id"], method="venmo")
    cancel = await api.post(f"/v1/coach/sessions/{session['id']}/cancel", headers=keyed(await on_the_phone(teacher)), json={"reason": "Rain"}, timeout=120.0)
    assert cancel.status_code == 200, cancel.text[:200]
    body = (await _fetch(api, (await _feed(api, person))["httpsUrl"])).text
    assert "STATUS:CANCELLED" in body
    await _db.db.query("UPDATE bookings SET updated_at = now() - interval '8 days' WHERE id = $1", [made["booking"]["id"]])
    await _db.db.query("UPDATE sessions SET updated_at = now() - interval '8 days' WHERE id = $1", [session["id"]])
    again = (await _fetch(api, (await _feed(api, person))["httpsUrl"])).text
    assert "STATUS:CANCELLED" not in again


async def test_feed_dies_with_the_account(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Feed")
    link = await _feed(api, person)
    gone = await delete_account(api, keyed(await on_the_phone(person)))
    assert gone.status_code == 200, gone.text[:200]
    assert (await _fetch(api, link["httpsUrl"])).status_code == 404


async def test_guessing_is_limited_per_ip_but_feeds_are_not(api: httpx.AsyncClient) -> None:
    person = await world.player("Maya Feed")
    link = await _feed(api, person)
    ip = "198.51.100.7"
    for i in range(20):
        missed = await _fetch(api, f"https://x.test/api/calendar/{'x' * 40}{i:03d}.ics", ip)
        assert missed.status_code == 404, (i, missed.status_code)
    assert (await _fetch(api, f"https://x.test/api/calendar/{'x' * 40}099.ics", ip)).status_code == 429
    assert (await _fetch(api, link["httpsUrl"], ip)).status_code == 200


async def test_provider_feeds_are_isolated_and_die_with_the_account(api: httpx.AsyncClient) -> None:
    first = await world.coach()
    second = await world.coach()
    await _db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'coach-' || substr(id, 5, 8) WHERE id IN ($1, $2)",
        [first["providerId"], second["providerId"]],
    )
    await world.lesson(first, title="First Group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")
    await world.lesson(second, title="Second Group", capacity=4, priceCents=4000, methods=["venmo"], audience="all")

    async def connect(person: dict, provider: str) -> str:
        answer = await api.put(f"/v1/calendar/feeds/{provider}", headers=keyed(await on_the_phone(person)), json={}, timeout=120.0)
        assert answer.status_code == 200, answer.text[:200]
        return answer.json()["httpsUrl"]

    google = await connect(first, "google")
    outlook = await connect(first, "outlook")
    other = await connect(second, "google")
    assert len({google, outlook, other}) == 3
    first_body = (await _fetch(api, google)).text
    assert "First Group" in first_body
    assert "Second Group" not in first_body
    assert "Second Group" in (await _fetch(api, other)).text
    off = await api.request("DELETE", "/v1/calendar/feeds/google", headers=keyed(await on_the_phone(first)), timeout=120.0)
    assert off.status_code == 200, off.text[:200]
    assert (await _fetch(api, google)).status_code == 404
    assert (await _fetch(api, outlook)).status_code == 200
    gone = await delete_account(api, keyed(await on_the_phone(second)))
    assert gone.status_code == 200, gone.text[:200]
    assert (await _fetch(api, other)).status_code == 404
