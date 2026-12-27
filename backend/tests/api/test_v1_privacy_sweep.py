from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx

from app.core import db
from app.domains.chat.service.threads import direct_thread, event_thread, offering_thread
from app.main import app
from tests import world
from tests.api.people import on_the_phone

CITY = "Canaryville"
ABOUT = "CanaryAboutLine"
PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
KIDS = {"NOAH": "Noah Sweep", "LEO": "Leo Sweep", "AVA": "Ava Sweep"}
VIEWERS = ("dave", "alex", "omar", "maya", "stranger", None)


def _new(person):
    return {**person, "Idempotency-Key": uuid4().hex}


async def _people():
    alex = await world.coach("Alex Sweep")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [alex["providerId"]])
    dave = await world.player("Dave Sweep")
    noah = await world.junior(dave, "Noah Sweep", 2016)
    leo = await world.junior(dave, "Leo Sweep", 2018)
    maya = await world.player("Maya Sweep")
    omar = await world.player("Omar Sweep")
    ava = await world.junior(omar, "Ava Sweep", 2017)
    stranger = await world.player("Sam Stranger")
    for player, tier in ((noah, "intermediate"), (leo, "beginner"), (ava, "advanced")):
        await db.db.query("UPDATE players SET tier = $2 WHERE id = $1", [player["id"], tier])
    return {"alex": alex, "dave": dave, "maya": maya, "omar": omar, "stranger": stranger, "noah": noah, "leo": leo, "ava": ava}


async def _bookings(w):
    made = await world.lesson(w["alex"], title="Sweep Clinic", kind="group", audience="all", capacity=12, priceCents=0)
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [made["offering"]["id"]])
    await world.booked(w["dave"], session["id"], playerIds=[w["noah"]["id"]], method="cash")
    await world.booked(w["omar"], session["id"], playerIds=[w["ava"]["id"]], method="cash")
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["maya"]["userId"]])
    await world.booked(w["maya"], session["id"], playerIds=[mine["id"]], method="cash")
    camp = await world.camp(w["alex"], title="Sweep Camp", audience="juniors")
    await world.registered(w["dave"], camp, playerId=w["noah"]["id"])
    await world.registered(w["omar"], camp, playerId=w["ava"]["id"])
    extra = await world.lesson(w["alex"], title="Extra", kind="group", audience="all", capacity=8, priceCents=0, startTime="10:00", startDate=world.in_days(5))
    [extra_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [extra["offering"]["id"]])
    await world.booked(w["maya"], extra_session["id"], playerIds=[mine["id"]], method="cash")
    await db.db.query("UPDATE bookings SET status = 'invited' WHERE session_id = $1 AND player_id = $2", [extra_session["id"], mine["id"]])
    return {"offeringId": made["offering"]["id"], "sessionId": session["id"], "eventId": camp["event"]["id"]}


async def _change(w, session_id):
    [row] = await db.db.query(
        "INSERT INTO move_changes (id, kind, asked_by, asked_by_user_id, provider_id, answer_by)"
        " VALUES ('chg_sw1', 'class', 'coach', $1, $2, now() + interval '1 day') RETURNING id",
        [w["alex"]["userId"], w["alex"]["providerId"]],
    )
    await db.db.query(
        "INSERT INTO move_dates (id, change_id, session_id, changes, old_starts_at, old_ends_at, new_starts_at, new_ends_at)"
        " VALUES ('mdt_sw1', $1, $2, '{time}', now() + interval '2 days', now() + interval '2 days 1 hour',"
        " now() + interval '2 days 2 hours', now() + interval '2 days 3 hours')",
        [row["id"], session_id],
    )
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["dave"]["userId"]])
    await db.db.query("INSERT INTO move_answers (change_id, player_id, family_user_id) VALUES ($1, $2, $3)", [row["id"], mine["id"], w["dave"]["userId"]])
    return row["id"]


async def _chats(api, w, ids):
    alex_phone = await on_the_phone(w["alex"])
    direct_id = await direct_thread(db.db, w["alex"]["providerId"], w["dave"]["userId"])
    said = await api.post(f"/v1/threads/{direct_id}/messages", headers=_new(alex_phone), json={"body": "hi Dave"})
    assert said.status_code == 201, said.text[:200]
    series_id = await offering_thread(db.db, w["alex"]["providerId"], ids["offeringId"])
    said = await api.post(f"/v1/threads/{series_id}/messages", headers=_new(alex_phone), json={"body": "welcome all"})
    assert said.status_code == 201, said.text[:200]
    camp_id = await event_thread(db.db, ids["eventId"])
    said = await api.post(f"/v1/threads/{camp_id}/messages", headers=_new(alex_phone), json={"body": "camp hi"})
    assert said.status_code == 201, said.text[:200]
    return {"directId": direct_id, "seriesId": series_id, "campId": camp_id}


async def _canaries(api, w):
    await db.db.query("UPDATE users SET city = $2, about_me = $3 WHERE id = $1", [w["dave"]["userId"], CITY, ABOUT])
    off = await api.patch("/v1/me/profile-visibility", headers=_new(await on_the_phone(w["dave"])), json={"aboutMe": False, "city": False, "rating": False})
    assert off.status_code == 200, off.text[:200]
    put = await api.put(f"/v1/players/{w['noah']['id']}/photo", headers=_new(await on_the_phone(w["dave"])), json={"image": PIXEL})
    assert put.status_code == 200, put.text[:200]
    ava_put = await api.put(f"/v1/players/{w['ava']['id']}/photo", headers=_new(await on_the_phone(w["omar"])), json={"image": PIXEL})
    assert ava_put.status_code == 200, ava_put.text[:200]
    return {"photoUrl": put.json()["photoUrl"], "avaPhotoUrl": ava_put.json()["photoUrl"]}


async def _cast(api):
    w = await _people()
    ids = await _bookings(w)
    w.update(ids)
    w.update(await _chats(api, w, ids))
    w.update(await _canaries(api, w))
    w["changeId"] = await _change(w, ids["sessionId"])
    [w["daveCode"]] = [r["c"] for r in await db.db.query("SELECT share_code AS c FROM users WHERE id = $1", [w["dave"]["userId"]])]
    [w["alexSlug"]] = [r["s"] for r in await db.db.query("SELECT slug AS s FROM providers WHERE id = $1", [w["alex"]["providerId"]])]
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["dave"]["userId"]])
    w["davePlayer"] = mine["id"]
    [mine] = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["maya"]["userId"]])
    w["mayaPlayer"] = mine["id"]
    contacts = {}
    for key in ("alex", "dave", "maya", "omar", "stranger"):
        [row] = await db.db.query("SELECT phone AS p, email AS e FROM users WHERE id = $1", [w[key]["userId"]])
        contacts[key] = (row["p"], row["e"])
    w["contacts"] = contacts
    return w


SELF = {"dave": {"NOAH", "LEO"}, "omar": {"AVA"}, "alex": set(), "maya": set(), "stranger": set(), None: set()}
COACH_TAUGHT = {"NOAH", "AVA"}

EXCLUDED = {
    "/v1/admin/safety-checks": "staff only, outside the ten areas",
    "/v1/ai-agents": "outside the ten areas",
    "/v1/app/capabilities": "no personal data",
    "/v1/assistant/messages": "outside the ten areas",
    "/v1/auth/session": "own session only",
    "/v1/available-ai-agents": "outside the ten areas",
    "/v1/bookings": "sessions squad",
    "/v1/bookings/{bookingId}": "sessions squad",
    "/v1/bookings/{bookingId}/join-request": "sessions squad",
    "/v1/bookings/{bookingId}/move-targets": "sessions squad",
    "/v1/bookings/{bookingId}/wait-place": "sessions squad",
    "/v1/calendar": "outside the ten areas",
    "/v1/calendar/connections": "outside the ten areas",
    "/v1/calendar/connections/{provider}/calendars": "outside the ten areas",
    "/v1/calendar/feeds": "outside the ten areas",
    "/v1/coach/availability": "sessions squad",
    "/v1/coach/bookings/{bookingId}/remove-preview": "sessions squad",
    "/v1/coach/broadcasts": "coach self lists, covered by audience",
    "/v1/coach/broadcasts/{broadcastId}": "coach self lists, covered by audience",
    "/v1/coach/calendar/days": "sessions squad",
    "/v1/coach/calendar/weeks": "sessions squad",
    "/v1/coach/certifications": "coach self",
    "/v1/coach/courts": "sessions squad",
    "/v1/coach/credits": "sessions squad",
    "/v1/coach/days/{date}/cancel-preview": "sessions squad",
    "/v1/coach/days/{date}/cancel-lessons-preview": "sessions squad",
    "/v1/coach/hours": "sessions squad",
    "/v1/coach/invite-page": "coach self page config",
    "/v1/coach/join-requests/{requestId}": "sessions squad",
    "/v1/coach/lesson-requests": "sessions squad",
    "/v1/coach/lesson-requests/{requestId}": "sessions squad",
    "/v1/coach/money/months/{month}": "sessions squad",
    "/v1/coach/money/months/{month}/csv": "sessions squad",
    "/v1/coach/money/summary": "sessions squad",
    "/v1/coach/offered-sessions": "sessions squad",
    "/v1/coach/offerings": "sessions squad",
    "/v1/coach/offerings-overview": "sessions squad",
    "/v1/coach/offerings/{offeringId}": "sessions squad",
    "/v1/coach/offerings/{offeringId}/stop-preview": "sessions squad",
    "/v1/coach/packages": "sessions squad",
    "/v1/coach/pay-methods": "sessions squad",
    "/v1/coach/plan": "coach self",
    "/v1/coach/sessions": "sessions squad",
    "/v1/coach/sessions/{sessionId}": "sessions squad",
    "/v1/coach/sessions/{sessionId}/attendance": "sessions squad, coach-only",
    "/v1/coach/sessions/{sessionId}/cancel-preview": "sessions squad",
    "/v1/coach/sessions/{sessionId}/roster": "sessions squad",
    "/v1/coach/settings": "coach self",
    "/v1/coach/setup": "coach self",
    "/v1/coach/setup/steps": "coach self",
    "/v1/coach/time-off": "sessions squad",
    "/v1/coach/weekly-series": "sessions squad",
    "/v1/coaches/{slug}/open-times": "sessions squad",
    "/v1/coaches/{slug}/packages": "sessions squad",
    "/v1/coaches/{slug}/schedule": "sessions squad",
    "/v1/credits": "sessions squad",
    "/v1/event-days": "sessions squad",
    "/v1/events": "sessions squad",
    "/v1/events/{eventId}": "sessions squad",
    "/v1/events/{eventId}/options/{optionId}/draw": "sessions squad",
    "/v1/host/event-defaults": "sessions squad",
    "/v1/host/events": "sessions squad",
    "/v1/host/events/{eventId}": "sessions squad",
    "/v1/host/events/{eventId}/cancel-preview": "sessions squad",
    "/v1/host/events/{eventId}/days/{dayId}/attendance": "sessions squad",
    "/v1/host/events/{eventId}/days/{dayId}/cancel-preview": "sessions squad",
    "/v1/host/events/{eventId}/refunds": "sessions squad, only the host reads it (test_refunds_of_a_camp_are_only_for_its_host)",
    "/v1/host/events/{eventId}/registrations": "sessions squad",
    "/v1/host/events/{eventId}/registrations/csv": "sessions squad",
    "/v1/host/events/{eventId}/roster-summary": "sessions squad",
    "/v1/host/registrations/{registrationId}/move-targets": "sessions squad",
    "/v1/lesson-requests/availability": "sessions squad",
    "/v1/lesson-requests/{requestId}": "sessions squad",
    "/v1/levels": "reference data",
    "/v1/me/account/delete/blockers": "own account only",
    "/v1/me/notification-preferences": "own settings only",
    "/v1/money/ledger": "sessions squad",
    "/v1/orders/{orderId}/payment": "sessions squad",
    "/v1/notifications": "own notifications only",
    "/v1/offerings/{offeringId}": "sessions squad",
    "/v1/package-purchases": "sessions squad",
    "/v1/packages/{packageId}/quote": "sessions squad",
    "/v1/payments": "sessions squad",
    "/v1/payments/to-pay": "sessions squad",
    "/v1/registrations": "sessions squad",
    "/v1/registrations/{registrationId}": "sessions squad",
    "/v1/registrations/{registrationId}/days/{dayId}/cancel-preview": "sessions squad",
    "/v1/registrations/{registrationId}/decline-preview": "sessions squad",
    "/v1/sessions/{sessionId}/join-quote": "sessions squad",
    "/v1/share/text-invites": "own numbers only",
    "/v1/threads/{threadId}/messages/{messageId}/around": "same rows as messages, needs live ids",
    "/v1/threads/{threadId}/search-hits/{messageId}": "same rows as messages, needs live ids",
}


def _paths(w):
    def g(*keys):
        node = w
        for key in keys:
            if not isinstance(node, dict) or key not in node:
                return ""
            node = node[key]
        return node if isinstance(node, str) else ""

    dave, alex = g("dave", "userId"), g("alexSlug")
    maya = g("maya", "userId")
    noah = g("noah", "id")
    direct, series, camp = g("directId"), g("seriesId"), g("campId")
    code, session, change = g("daveCode"), g("sessionId"), g("changeId")
    return {
        "/v1/me": ["/v1/me"],
        "/v1/me/account": ["/v1/me/account"],
        "/v1/me/coaches": ["/v1/me/coaches"],
        "/v1/me/privacy": ["/v1/me/privacy"],
        "/v1/me/profile-visibility": ["/v1/me/profile-visibility"],
        "/v1/people/{userId}": [f"/v1/people/{dave}", f"/v1/people/{maya}"],
        "/v1/public/people/{code}": [f"/v1/public/people/{code}"],
        "/v1/players": ["/v1/players"],
        "/v1/players/{playerId}/lessons": [f"/v1/players/{noah}/lessons"],
        "/v1/players/{playerId}/progress": [f"/v1/players/{noah}/progress"],
        "/v1/coach/clients": ["/v1/coach/clients"],
        "/v1/coach/clients/{playerId}": [f"/v1/coach/clients/{noah}"],
        "/v1/coach/clients/{playerId}/invite-targets": [f"/v1/coach/clients/{noah}/invite-targets"],
        "/v1/coach/client-context/{userId}": [f"/v1/coach/client-context/{dave}"],
        "/v1/coach/client-invites": ["/v1/coach/client-invites"],
        "/v1/coach/players/{playerId}": [f"/v1/coach/players/{noah}"],
        "/v1/connection-requests": ["/v1/connection-requests"],
        "/v1/follows/connected": ["/v1/follows/connected"],
        "/v1/follows/followers": ["/v1/follows/followers"],
        "/v1/follows/following": ["/v1/follows/following"],
        "/v1/search": ["/v1/search?q=Sweep"],
        "/v1/coaches": ["/v1/coaches"],
        "/v1/coaches/{slug}": [f"/v1/coaches/{alex}"],
        "/v1/sessions": ["/v1/sessions"],
        "/v1/sessions/{sessionId}": [f"/v1/sessions/{session}"],
        "/v1/sessions/{sessionId}/players/{playerId}": [f"/v1/sessions/{session}/players/{noah}"],
        "/v1/qr": ["/v1/qr"],
        "/v1/threads": ["/v1/threads"],
        "/v1/threads/contacts": ["/v1/threads/contacts"],
        "/v1/threads/groups/people": ["/v1/threads/groups/people"],
        "/v1/threads/{threadId}/courts": [f"/v1/threads/{direct}/courts", f"/v1/threads/{series}/courts", f"/v1/threads/{camp}/courts"],
        "/v1/threads/{threadId}/dates": [f"/v1/threads/{series}/dates", f"/v1/threads/{camp}/dates"],
        "/v1/threads/{threadId}/details": [f"/v1/threads/{series}/details", f"/v1/threads/{camp}/details"],
        "/v1/threads/{threadId}/events": [f"/v1/threads/{direct}/events"],
        "/v1/threads/{threadId}/locations": [f"/v1/threads/{series}/locations"],
        "/v1/threads/{threadId}/members": [f"/v1/threads/{series}/members", f"/v1/threads/{camp}/members"],
        "/v1/threads/{threadId}/messages": [f"/v1/threads/{direct}/messages", f"/v1/threads/{series}/messages", f"/v1/threads/{camp}/messages"],
        "/v1/threads/{threadId}/records": [f"/v1/threads/{series}/records?limit=10"],
        "/v1/todo": ["/v1/todo"],
        "/v1/todo/items/{itemId}": [],
        "/v1/todo/thread": ["/v1/todo/thread"],
        "/v1/coach/todo": ["/v1/coach/todo"],
        "/v1/move-requests/{changeId}": [f"/v1/move-requests/{change}"],
        "/v1/coach/move-requests/{changeId}": [f"/v1/coach/move-requests/{change}"],
        "/v1/coach/threads/{threadId}/booking-draft": [f"/v1/coach/threads/{series}/booking-draft"],
        "/v1/coach/broadcasts/audience": ["/v1/coach/broadcasts/audience"],
        "/v1/coach/page": ["/v1/coach/page"],
        "/v1/coach/nav": ["/v1/coach/nav"],
    }


SELF_ONLY = {
    "/v1/me",
    "/v1/me/account",
    "/v1/me/coaches",
    "/v1/me/privacy",
    "/v1/me/profile-visibility",
    "/v1/players",
    "/v1/qr",
    "/v1/todo",
    "/v1/todo/items/{itemId}",
    "/v1/todo/thread",
    "/v1/connection-requests",
    "/v1/follows/connected",
    "/v1/follows/followers",
    "/v1/follows/following",
    "/v1/threads",
}

COACH_BUSINESS = {
    "/v1/coach/clients",
    "/v1/coach/clients/{playerId}",
    "/v1/coach/clients/{playerId}/invite-targets",
    "/v1/coach/client-context/{userId}",
    "/v1/coach/client-invites",
    "/v1/coach/players/{playerId}",
    "/v1/coach/broadcasts/audience",
    "/v1/coach/threads/{threadId}/booking-draft",
    "/v1/coach/todo",
    "/v1/coach/move-requests/{changeId}",
    "/v1/coach/page",
    "/v1/coach/nav",
}

KID_PAGES = {
    "/v1/players/{playerId}/lessons",
    "/v1/players/{playerId}/progress",
    "/v1/sessions/{sessionId}/players/{playerId}",
    "/v1/move-requests/{changeId}",
}


def _allowed(key, viewer, blocked):
    if viewer in ("stranger", None):
        return set()
    if key in SELF_ONLY:
        return set(SELF[viewer]) | ({"CITY", "ABOUT"} if viewer == "dave" and key in ("/v1/me", "/v1/me/account") else set())
    if key in COACH_BUSINESS:
        if viewer != "alex":
            return set()
        return set(COACH_TAUGHT)
    if key in KID_PAGES:
        if viewer == "dave":
            return {"NOAH"}
        if viewer == "alex" and not blocked:
            return {"NOAH", "AVA"}
        if viewer == "omar" and key == "/v1/move-requests/{changeId}":
            return {"AVA"}
        return set()
    if key == "/v1/search" or key == "/v1/sessions" or key == "/v1/sessions/{sessionId}":
        return set(SELF[viewer])
    if key in ("/v1/threads/contacts", "/v1/threads/groups/people"):
        return set(SELF[viewer]) | (set(COACH_TAUGHT) if viewer == "alex" else set())
    if key.startswith(("/v1/threads/{threadId}/messages", "/v1/threads/{threadId}/members")):
        return set(SELF[viewer]) | (set(COACH_TAUGHT) if viewer == "alex" else set())
    if key.startswith("/v1/threads/"):
        return set(SELF[viewer]) | (set(COACH_TAUGHT) if viewer == "alex" and not blocked else set())
    if key == "/v1/people/{userId}" and viewer == "alex" and not blocked:
        return {"NOAH"}
    return set(SELF[viewer])


READ_POSTS = {
    "/v1/people/search": [{"query": "Sweep"}, {"query": "Noah Sweep"}],
    "/v1/threads/search": [{"q": "Sweep"}],
}


def _in_scope(path):
    if path in EXCLUDED:
        return False
    if path == "/api/health" or path == "/api/ready":
        return False
    if path.startswith("/api/photos/"):
        return True
    return path.startswith("/v1/")


async def _scan(api, w, blocked):
    phones = {viewer: w["contacts"][viewer] for viewer in ("alex", "dave", "maya", "omar", "stranger") if viewer}
    photo_status = {}
    paths = dict(_paths(w))
    for viewer in VIEWERS:
        headers = await on_the_phone(w[viewer]) if viewer else {}
        photo_status[(viewer, blocked)] = (await api.get(w["photoUrl"], headers=headers)).status_code
    maya_todo = (await api.get("/v1/todo", headers=await on_the_phone(w["maya"]))).json()
    maya_cards = maya_todo.get("cards", [])
    assert maya_cards, "world without a todo card"
    paths["/v1/todo/items/{itemId}"] = [f"/v1/todo/items/{maya_cards[0]['id']}"]
    failures = []
    for key, listed in paths.items():
        for path in listed:
            for viewer in VIEWERS:
                headers = await on_the_phone(w[viewer]) if viewer else {}
                res = await api.get(path, headers=headers)
                body = res.text
                allowed = _allowed(key, viewer, blocked)
                if blocked and viewer == "alex" and path.startswith(f"/v1/threads/{w['directId']}/"):
                    allowed = set()
                if viewer == "dave" and key in ("/v1/people/{userId}", "/v1/public/people/{code}"):
                    allowed = allowed | {"CITY", "ABOUT"}
                found = {tag for tag, needle in KIDS.items() if needle in body}
                if w["photoUrl"] in body and w["photoUrl"]:
                    found.add("NOAH")
                if w["avaPhotoUrl"] in body and w["avaPhotoUrl"]:
                    found.add("AVA")
                if CITY in body:
                    found.add("CITY")
                if ABOUT in body:
                    found.add("ABOUT")
                extra = found - allowed
                if extra:
                    failures.append(f"{key} {path} viewer={viewer} blocked={blocked} leaks {sorted(extra)} in {res.status_code}")
                for other in ("alex", "dave", "maya", "omar", "stranger"):
                    phone, email = phones[other]
                    if other != viewer and phone and phone in body:
                        failures.append(f"{key} {path} viewer={viewer} leaks phone of {other}")
                    if other != viewer and email in body:
                        failures.append(f"{key} {path} viewer={viewer} leaks email of {other}")
    for key, bodies in READ_POSTS.items():
        for payload in bodies:
            for viewer in VIEWERS:
                headers = await on_the_phone(w[viewer]) if viewer else {}
                res = await api.post(key, headers=headers, json=payload)
                if res.status_code != 200:
                    continue
                found = {tag for tag, needle in KIDS.items() if needle in res.text}
                want = set(COACH_TAUGHT) if viewer == "alex" else set()
                if found - want:
                    failures.append(f"{key} {payload} viewer={viewer} blocked={blocked} shows kids {sorted(found)}")
    return photo_status, failures


async def test_sweep_before_block(api: httpx.AsyncClient) -> None:
    w = await _cast(api)
    photo_status, failures = await _scan(api, w, False)
    assert photo_status[("dave", False)] == 200
    assert photo_status[("alex", False)] == 200
    assert photo_status[("omar", False)] == 404
    assert photo_status[("stranger", False)] == 404
    assert photo_status[(None, False)] == 404
    for viewer in ("dave", "alex"):
        headers = await on_the_phone(w[viewer])
        res = await api.get(f"/v1/players/{w['noah']['id']}/progress", headers=headers)
        if res.status_code != 200:
            failures.append(f"progress {viewer} {res.status_code}")
    res = await api.get(f"/v1/players/{w['noah']['id']}/lessons", headers=await on_the_phone(w["dave"]))
    if res.status_code != 200:
        failures.append("lessons dave not 200")
    res = await api.get(f"/v1/players/{w['noah']['id']}/lessons", headers=await on_the_phone(w["alex"]))
    if res.status_code != 404:
        failures.append(f"lessons coach not learner-only {res.status_code}")
    assert not failures, "\n".join(failures)


async def test_sweep_after_block(api: httpx.AsyncClient) -> None:
    w = await _cast(api)
    dave_headers = await on_the_phone(w["dave"])
    blocked = await api.put(f"/v1/threads/{w['directId']}/block", headers=_new(dave_headers))
    assert blocked.status_code == 204, blocked.text[:200]
    photo_status, failures = await _scan(api, w, True)
    alex_headers = await on_the_phone(w["alex"])
    res = await api.get(f"/v1/players/{w['noah']['id']}/progress", headers=alex_headers)
    if res.status_code != 404:
        failures.append(f"F2 progress post-block {res.status_code}")
    res = await api.get(f"/v1/players/{w['noah']['id']}/lessons", headers=dave_headers)
    if res.status_code != 200:
        failures.append(f"lessons self post-block {res.status_code}")
    res = await api.get(w["photoUrl"], headers=alex_headers)
    if res.status_code != 404:
        failures.append(f"F1 photo post-block {res.status_code}")
    if photo_status[("dave", True)] != 200:
        failures.append("photo self post-block not 200")
    for viewer in ("omar", "stranger", None):
        if photo_status[(viewer, True)] != 404:
            failures.append(f"photo {viewer} post-block not 404")
    assert not failures, "\n".join(failures)


async def test_sweep_after_provider_block(api: httpx.AsyncClient) -> None:
    w = await _cast(api)
    blocked = await api.put(f"/v1/threads/{w['directId']}/block", headers=_new(await on_the_phone(w["alex"])))
    assert blocked.status_code == 204, blocked.text[:200]
    photo_status, failures = await _scan(api, w, True)
    alex_headers = await on_the_phone(w["alex"])
    res = await api.get(f"/v1/players/{w['noah']['id']}/progress", headers=alex_headers)
    if res.status_code != 404:
        failures.append(f"F2 progress post-block {res.status_code}")
    res = await api.get(f"/v1/sessions/{w['sessionId']}/players/{w['noah']['id']}", headers=alex_headers)
    if res.status_code != 404:
        failures.append(f"F3 session player view post-block {res.status_code}")
    if photo_status[("alex", True)] != 404:
        failures.append("photo coach post-block not 404")
    if photo_status[("dave", True)] != 200:
        failures.append("photo self post-block not 200")
    assert not failures, "\n".join(failures)


async def test_sweep_every_route_classified() -> None:
    documented = set(_paths({})) | set(EXCLUDED)
    gets = sorted(path for path, ops in app.openapi()["paths"].items() if "get" in ops and _in_scope(path))
    missing = [path for path in gets if path not in documented]
    assert not missing, f"routes without factory or exclusion: {missing}"
    for key in _paths({}):
        assert key in gets or key in EXCLUDED, f"stale factory {key}"


async def test_sweep_find_switches_gate_phone(api: httpx.AsyncClient) -> None:
    w = await _cast(api)
    stranger_headers = await on_the_phone(w["stranger"])
    phone = w["contacts"]["dave"][0]
    res = await api.post("/v1/people/search", headers=stranger_headers, json={"query": phone})
    assert "Dave Sweep" in res.text
    off = await api.patch("/v1/me/privacy", headers=_new(await on_the_phone(w["dave"])), json={"findByPhone": "none"})
    assert off.status_code == 200, off.text[:200]
    res = await api.post("/v1/people/search", headers=stranger_headers, json={"query": phone})
    assert "Dave Sweep" not in res.text


async def test_refunds_of_a_camp_are_only_for_its_host(api: httpx.AsyncClient) -> None:
    alex = await world.coach("Alex Sweep")
    sam = await world.coach("Sam Sweep")
    dave = await world.player("Dave Sweep")
    event = await world.camp(alex)
    path = f"/v1/host/events/{event['event']['id']}/refunds"
    seen = [(await api.get(path, headers=await on_the_phone(who))).status_code for who in (alex, sam, dave)]
    assert seen == [200, 404, 404]
    visitor = await api.get(path, headers={})
    assert visitor.status_code == 401, visitor.text[:200]


async def test_lessons_preview_shows_only_your_own_day(api: httpx.AsyncClient) -> None:
    alex = await world.coach("Alex Sweep")
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [alex["providerId"]])
    sam = await world.coach("Sam Sweep")
    made = await world.lesson(alex, title="Sweep Clinic", kind="group", audience="all", capacity=12, priceCents=0)
    [session] = await db.db.query("SELECT starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [made["offering"]["id"]])
    day = session["starts_at"].astimezone(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d")
    path = f"/v1/coach/days/{day}/cancel-lessons-preview"
    own = await api.get(path, headers=await on_the_phone(alex))
    assert own.status_code == 200 and len(own.json()["sessions"]) == 1, own.text[:300]
    other = await api.get(path, headers=await on_the_phone(sam))
    assert other.status_code == 200 and other.json()["sessions"] == [], other.text[:300]
    assert "Sweep Clinic" not in other.text
