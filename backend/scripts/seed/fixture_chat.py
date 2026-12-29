from __future__ import annotations

import os
from typing import Any
from urllib.parse import urlparse

from app.core import db, settings
from app.domains.accounts.service.accounts import load_actor
from app.domains.find.service.player_visibility import adult_visible_users
from scripts.seed.shared import call

CHAT_REQUESTS_FIXTURE_OPT_IN = "disposable-owned-db"
CHAT_REQUESTS_FORBIDDEN_CREDENTIALS = [
    "RESEND_API_KEY",
    "TWILIO_ACCOUNT_SID",
    "TWILIO_AUTH_TOKEN",
    "TWILIO_FROM",
    "APNS_KEY_ID",
    "APNS_PRIVATE_KEY",
    "APPLE_TEAM_ID",
    "STRIPE_SECRET_KEY",
    "STRIPE_WEBHOOK_SECRET",
    "STRIPE_PRO_PRICE_ID",
]
CHAT_REQUEST_PLAN = [
    {"key": "lee", "fromPhone": "+14155550106", "toPhone": "+14155550101", "note": "Hi Alex, I am looking for a hitting partner."},
    {"key": "maya", "fromPhone": "+14155550103", "toPhone": "+14155550105", "note": "Hi Dave, I would love to hit sometime."},
]
CHAT_REQUEST_LEE_LEVEL = {"playsTennis": True, "level": {"ntrp": 3}}

CHAT_PARTY = (
    'SELECT id AS "userId", display_name AS name, username, onboarded_at IS NOT NULL AS onboarded,'
    " phone_verified_at IS NOT NULL AS verified, adult_confirmed_at IS NOT NULL AS adult"
    " FROM users WHERE phone = $1"
)
LEVEL_SNAPSHOT = (
    'SELECT u.id AS "userId", u.plays_tennis AS "playsTennis", u.find_visibility AS "findVisibility", u.city,'
    ' p.utr_singles AS "utrSingles", p.utr_doubles AS "utrDoubles", p.ntrp, p.wtn,'
    ' p.utr_profile_id AS "utrProfileId", p.tier FROM users u LEFT JOIN players p ON p.id ='
    " (SELECT id FROM players WHERE user_id = u.id AND guardian_user_id IS NULL ORDER BY created_at LIMIT 1)"
    " WHERE u.id = ANY($1::text[])"
)
REQUEST_ROWS = 'SELECT from_user_id AS "fromUserId", to_user_id AS "toUserId", status, note FROM connection_requests'
REQUEST_NOTE_COUNT = "SELECT count(*)::int AS n FROM notifications WHERE kind = 'connection.request'"
REQUEST_COUNT = "SELECT count(*)::int AS n FROM connection_requests"
REQUEST_LIMIT_COUNT = "SELECT count(*)::int AS n FROM rate_limits WHERE key LIKE 'connections.request:%'"
DEVICE_COUNT = "SELECT count(*)::int AS n FROM devices"
USER_BLOCK_COUNT = "SELECT count(*)::int AS n FROM user_blocks WHERE blocker_user_id = ANY($1::text[]) OR blocked_user_id = ANY($1::text[])"
PROVIDER_BLOCK_COUNT = (
    "SELECT count(*)::int AS n FROM provider_blocks pb JOIN providers p ON p.id = pb.provider_id"
    " WHERE p.user_id = ANY($1::text[]) OR pb.user_id = ANY($1::text[])"
)
CONNECTION_BETWEEN = "SELECT count(*)::int AS n FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)"
REPORT_REQUESTS = (
    'SELECT r.id AS "requestId", r.from_user_id AS "from", r.to_user_id AS "to", r.status, r.note FROM connection_requests r ORDER BY r.created_at, r.id'
)
REPORT_NOTIFICATIONS = (
    'SELECT user_id AS "userId", dedupe_key AS "dedupeKey", email_status AS email, sms_status AS sms,'
    " push_status AS push FROM notifications WHERE kind = 'connection.request' ORDER BY user_id"
)
REPORT_LIMITS = "SELECT key, count FROM rate_limits WHERE key LIKE 'connections.request:%' ORDER BY key"
REPORT_DEVICES = "SELECT count(*)::int AS devices FROM devices"
REPORT_CONNECTIONS = "SELECT count(*)::int AS connections FROM connections"


async def _count(text: str, params: list[Any] | None = None) -> Any:
    return await db.db.query(text, params or [])


def _is_set(source: dict[str, str], name: str) -> bool:
    return bool((source.get(name) or "").strip())


def chat_requests_preflight(env: dict[str, str] | None = None) -> list[str]:
    source = env if env is not None else dict(os.environ)
    failures: list[str] = []
    if source.get("NODE_ENV") == "production" or _is_set(source, "STRIPE_SECRET_KEY"):
        failures.append("dev payments must be enabled")
    if (source.get("PUSH_MODE") or "").strip() != "off":
        failures.append("PUSH_MODE=off must be set explicitly")
    if (source.get("LOG_SINK") or "").strip() != "off":
        failures.append("LOG_SINK=off must be set explicitly")
    if (source.get("CHAT_REQUESTS_FIXTURE_OPT_IN") or "").strip() != CHAT_REQUESTS_FIXTURE_OPT_IN:
        failures.append(f"CHAT_REQUESTS_FIXTURE_OPT_IN={CHAT_REQUESTS_FIXTURE_OPT_IN} must be set explicitly for a disposable database you own")
    try:
        host = urlparse(source.get("DATABASE_URL") or "").hostname or ""
        if host.strip("[]") not in ("localhost", "127.0.0.1", "::1"):
            failures.append("DATABASE_URL must be a loopback database")
    except Exception:
        failures.append("DATABASE_URL must be a loopback database")
    for name in CHAT_REQUESTS_FORBIDDEN_CREDENTIALS:
        if _is_set(source, name):
            failures.append(f"{name} must not be set")
    return failures


async def _chat_party(phone: str) -> dict[str, Any]:
    rows = await db.db.query(CHAT_PARTY, [phone])
    if len(rows) != 1:
        raise RuntimeError(f"expected exactly one seeded user for {phone}, found {len(rows)}. Run the seed first.")
    r = rows[0]
    if not r["onboarded"] or not r["verified"] or (not r["adult"]):
        raise RuntimeError(f"{r['name']} is not an onboarded adult with a verified phone.")
    return {"userId": r["userId"], "phone": phone, "name": r["name"], "username": r["username"]}


async def chat_requests_targets() -> dict[str, dict[str, Any]]:
    return {
        "lee": await _chat_party("+14155550106"),
        "maya": await _chat_party("+14155550103"),
        "alex": await _chat_party("+14155550101"),
        "dave": await _chat_party("+14155550105"),
    }


def _chat_ids(t: dict[str, dict[str, Any]]) -> list[str]:
    return [t["lee"]["userId"], t["maya"]["userId"], t["alex"]["userId"], t["dave"]["userId"]]


async def _level_snapshot(t: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    rows = await db.db.query(LEVEL_SNAPSHOT, [_chat_ids(t)])
    return {r.pop("userId"): r for r in rows}


async def chat_requests_state(t: dict[str, dict[str, Any]]) -> dict[str, Any]:
    requests = await db.db.query(REQUEST_ROWS)
    [note_count] = await db.db.query(REQUEST_NOTE_COUNT)
    if not requests and (not note_count["n"]):
        bad: list[str] = []
        if (await _count(REQUEST_COUNT))[0]["n"]:
            bad.append("connection requests already exist")
        if (await _count(REQUEST_LIMIT_COUNT))[0]["n"]:
            bad.append("a connection request limit counter already exists")
        if (await _count(DEVICE_COUNT))[0]["n"]:
            bad.append("a registered device exists")
        if (await _count(USER_BLOCK_COUNT, [_chat_ids(t)]))[0]["n"]:
            bad.append("a block involves these people")
        if (await _count(PROVIDER_BLOCK_COUNT, [_chat_ids(t)]))[0]["n"]:
            bad.append("a provider block involves these people")
        for pair in [(t["lee"], t["alex"]), (t["maya"], t["dave"])]:
            frm, to = pair
            if (
                await _count(
                    CONNECTION_BETWEEN,
                    [frm["userId"], to["userId"]],
                )
            )[0]["n"]:
                bad.append(f"{frm['name']} is already connected to {to['name']}")
            actor = await load_actor(db.db, frm["userId"])
            if not actor or not await adult_visible_users(db.db, actor["userId"], bool(actor["providerId"]), [to["userId"]]):
                bad.append(f"{frm['name']} cannot see {to['name']}")
        lee = await load_actor(db.db, t["lee"]["userId"])
        [lee_row] = await db.db.query('SELECT plays_tennis AS "playsTennis" FROM users WHERE id = $1', [t["lee"]["userId"]])
        if not lee or not lee["needsRatingOrTier"] or lee_row["playsTennis"] is not None:
            bad.append("Lee’s level step is not in its original unanswered state")
        for other in [t["maya"], t["alex"], t["dave"]]:
            a = await load_actor(db.db, other["userId"])
            if not a or a["next"] != "done" or a["needsRatingOrTier"] or (not a["phoneVerified"]):
                bad.append(f"{other['name']} does not clear the generic command gate")
        return {"state": "conflict" if bad else "empty", "reasons": bad}
    expected = [(t["lee"], t["alex"], CHAT_REQUEST_PLAN[0]["note"]), (t["maya"], t["dave"], CHAT_REQUEST_PLAN[1]["note"])]
    exact = len(requests) == 2 and all(
        (
            len(
                [
                    r
                    for r in requests
                    if r["fromUserId"] == frm["userId"] and r["toUserId"] == to["userId"] and (r["status"] == "pending") and (r["note"] == note)
                ]
            )
            == 1
            for frm, to, note in expected
        )
    )
    return {
        "state": "complete" if exact else "conflict",
        "reasons": [] if exact else ["connection requests or their notifications exist that are not exactly this fixture"],
    }


async def _request_view(p: dict[str, Any]) -> dict[str, Any]:
    actor = await load_actor(db.db, p["userId"])
    assert actor is not None
    r = await call(actor, "listConnectionRequests", {})
    return {
        "incoming": [
            {
                "requestId": x["requestId"],
                "name": x["person"]["name"],
                "username": x["person"]["username"],
                "roleLabel": x["person"]["roleLabel"],
                "city": x["person"]["city"],
                "photoUrl": x["person"]["photoUrl"],
                "note": x["note"],
            }
            for x in r["incoming"]
        ],
        "outgoing": [{"requestId": x["requestId"], "name": x["person"]["name"], "username": x["person"]["username"]} for x in r["outgoing"]],
    }


async def chat_requests_report() -> dict[str, Any]:
    t = await chat_requests_targets()
    requests = await db.db.query(REPORT_REQUESTS)
    notifications = await db.db.query(REPORT_NOTIFICATIONS)
    limits = await db.db.query(REPORT_LIMITS)
    [devices] = await db.db.query(REPORT_DEVICES)
    [connections] = await db.db.query(REPORT_CONNECTIONS)
    return {
        "people": t,
        "requests": requests,
        "notifications": notifications,
        "limits": limits,
        "devices": devices["devices"],
        "connections": connections["connections"],
        "levels": await _level_snapshot(t),
        "alex": await _request_view(t["alex"]),
        "dave": await _request_view(t["dave"]),
        "lee": await _request_view(t["lee"]),
        "maya": await _request_view(t["maya"]),
    }


def _mismatch(why: str) -> None:
    raise RuntimeError(f"the requests do not read back exactly ({why}). Nothing is repaired or replayed.")


def assert_chat_requests_report(r: dict[str, Any], ids: dict[str, str] | None = None) -> None:

    lee, maya, alex, dave = (r["people"]["lee"], r["people"]["maya"], r["people"]["alex"], r["people"]["dave"])
    expected = [
        {"from": lee, "to": alex, "note": CHAT_REQUEST_PLAN[0]["note"], "city": "Oakland", "sender": r["alex"], "recipient": r["lee"]},
        {"from": maya, "to": dave, "note": CHAT_REQUEST_PLAN[1]["note"], "city": "Fremont", "sender": r["dave"], "recipient": r["maya"]},
    ]
    if len(r["requests"]) != 2:
        _mismatch("request row count")
    for e in expected:
        row = [x for x in r["requests"] if x["from"] == e["from"]["userId"] and x["to"] == e["to"]["userId"]]
        if len(row) != 1 or row[0]["status"] != "pending" or row[0]["note"] != e["note"]:
            _mismatch(f"request {e['from']['name']} to {e['to']['name']}")
        if ids and row[0]["requestId"] != ids["lee" if e["from"] == lee else "maya"]:
            _mismatch("request id differs from the one just created")
        inbox = e["sender"]["incoming"]
        if len(inbox) != 1 or len(e["sender"]["outgoing"]) != 0:
            _mismatch(f"{e['to']['name']} inbox counts")
        x = inbox[0]
        if (
            x["requestId"] != row[0]["requestId"]
            or x["name"] != e["from"]["name"]
            or x["username"] != e["from"]["username"]
            or (x["roleLabel"] != "Player")
            or (x["city"] != e["city"])
            or (x["photoUrl"] is not None)
            or (x["note"] != e["note"])
        ):
            _mismatch(f"{e['to']['name']} projected row")
        out = e["recipient"]
        if (
            len(out["outgoing"]) != 1
            or len(out["incoming"]) != 0
            or out["outgoing"][0]["requestId"] != row[0]["requestId"]
            or (out["outgoing"][0]["name"] != e["to"]["name"])
            or (out["outgoing"][0]["username"] != e["to"]["username"])
        ):
            _mismatch(f"{e['from']['name']} outgoing row")
        note = [n for n in r["notifications"] if n["userId"] == e["to"]["userId"]]
        if (
            len(note) != 1
            or note[0]["dedupeKey"] != f"connection.request:{row[0]['requestId']}"
            or note[0]["email"] != "pending"
            or (note[0]["sms"] != "pending")
            or (note[0]["push"] != "pending")
        ):
            _mismatch(f"{e['to']['name']} notification")
    if len(r["notifications"]) != 2:
        _mismatch("notification count")
    if (
        len(r["limits"]) != 2
        or not all(ll["count"] == 1 for ll in r["limits"])
        or (not any(ll["key"] == f"connections.request:{lee['userId']}" for ll in r["limits"]))
        or (not any(ll["key"] == f"connections.request:{maya['userId']}" for ll in r["limits"]))
    ):
        _mismatch("rate limit counters")
    if r["devices"] != 0:
        _mismatch("devices")
    if r["levels"][lee["userId"]]["playsTennis"] is not True or r["levels"][lee["userId"]]["ntrp"] != 3:
        _mismatch("Lee’s level")


async def seed_chat_requests_fixture() -> bool:
    refused = chat_requests_preflight()
    if refused:
        raise RuntimeError(f"fixture refused before any write: {'; '.join(refused)}")
    if settings.payments_mode() != "dev":
        raise RuntimeError("seed data is for local development only")
    t = await chat_requests_targets()
    found = await chat_requests_state(t)
    if found["state"] == "conflict":
        raise RuntimeError(f"fixture refused before any write: {'; '.join(found['reasons'])}. Nothing is repaired or replayed.")
    if found["state"] == "complete":
        assert_chat_requests_report(await chat_requests_report())
        return False
    before = await _level_snapshot(t)
    lee_actor = await load_actor(db.db, t["lee"]["userId"])
    assert lee_actor is not None
    answered = await call(lee_actor, "setMyLevel", {**CHAT_REQUEST_LEE_LEVEL})
    if not answered or not answered["phoneVerified"] or answered["next"] != "done" or answered["needsRatingOrTier"]:
        raise RuntimeError("Lee does not clear the generic command gate after the level step. Nothing is repaired or replayed.")
    after_level = await _level_snapshot(t)
    for uid in _chat_ids(t):
        want = {**before[uid], "playsTennis": True, "ntrp": 3} if uid == t["lee"]["userId"] else before[uid]
        if after_level[uid] != want:
            raise RuntimeError("the level step changed more than Lee’s own level. Nothing is repaired or replayed.")
    made: dict[str, str] = {}
    for step in CHAT_REQUEST_PLAN:
        frm = t[step["key"]]
        to = t["alex"] if step["key"] == "lee" else t["dave"]
        actor = await load_actor(db.db, frm["userId"])
        assert actor is not None
        sent = await call(actor, "requestConnection", {"userId": to["userId"], "note": step["note"]})
        if sent["state"] != "sent":
            raise RuntimeError("a request did not report sent. Nothing is repaired or replayed.")
        made[step["key"]] = sent["requestId"]
    assert_chat_requests_report(await chat_requests_report(), made)
    return True
