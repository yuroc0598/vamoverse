import json
import re
from datetime import UTC, timedelta

import httpx

from app.core import db, settings
from tests import world
from tests.operations import OPERATIONS
from tests.stories.conftest import business_at, fresh_phone, keyed, onboard_coach, onboard_player, signup

OPS_BY_NAME = {operation.name: operation for operation in OPERATIONS}

SATURDAY = world.in_days((6 - world.api_weekday(world.today()) + 7) % 7 or 7)
DAY2 = world.in_days(9)
DAY5 = world.in_days(13)
TABLES_SQL = "SELECT string_agg(format('%I', tablename), ', ') AS names FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'"


async def post(api: httpx.AsyncClient, path: str, headers: dict, data: dict) -> dict:
    answer = await api.post(path, headers=keyed(headers), json=data)
    assert answer.status_code in (200, 201), f"{path}: {answer.text[:200]}"
    return answer.json()


async def get(api: httpx.AsyncClient, path: str, headers: dict, params: dict | None = None) -> dict:
    return (await api.get(path, headers=headers, params=params)).json()


def series(title: str, time: str, methods: list, court: str, day: str = SATURDAY, extra: dict | None = None) -> dict:
    data = {
        "kind": "group",
        "title": title,
        "capacity": 8,
        "priceCents": 4000,
        "methods": methods,
        "courtId": court,
        "startDate": day,
        "startTime": time,
        "durationMinutes": 60,
        "allowOverlap": True,
        "holidays": "keep",
    }
    if extra:
        data.update(extra)
    return data


def camp(title: str, audience: str, methods: list, options: list) -> dict:
    return {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": title,
        "capacity": 30,
        "audience": audience,
        "schedule": {"startDate": DAY2, "endDate": DAY5, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": methods,
        "options": options,
    }


async def offer(api: httpx.AsyncClient, coach: dict, court: str, title: str, time: str, methods: list) -> dict:
    return (await post(api, "/v1/coach/offerings", coach, series(title, time, methods, court)))["offering"]


async def signup_camp(api: httpx.AsyncClient, headers: dict, event: str, option: str, players: list, method: str) -> dict:
    entries = [{"playerId": p, "optionId": option} for p in players]
    return await post(api, f"/v1/events/{event}/registrations", headers, {"optionId": option, "photoConsent": True, "entries": entries, "method": method})


async def build_world(api: httpx.AsyncClient) -> dict:
    w: dict = {}
    coach = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    w["coach"] = coach
    w["court"] = (await post(api, "/v1/coach/courts", coach, {"name": "Center Court"}))["id"]
    await api.patch("/v1/coach/pay-methods", headers=coach, json={"venmoHandle": "alex-tennis", "takesCash": True})
    await api.put("/v1/coach/hours", headers=coach, json={"hours": [{"weekday": 6, "startTime": "09:00", "endTime": "12:00"}], "gapMinutes": 15})
    await api.patch("/v1/coach/settings", headers=coach, json={"privateMinutes": 60})
    connected = await post(api, "/v1/coach/payouts/connect", coach, {})
    await api.post("/api/dev/simulate", json={"action": "connect", "id": re.search(r"id=(pro_[0-9a-f]+)", connected["url"]).group(1)})
    w["intruder_coach"] = await onboard_coach(api, await signup(api, fresh_phone(), "Ben Carter"), "Ben Carter")
    await api.patch("/v1/coach/settings", headers=w["intruder_coach"], json={"privateMinutes": 60})
    for key, name in (("maya", "Maya Chen"), ("sam", "Sam Okafor"), ("ken", "Ken Ito")):
        w[key] = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    w["admin"] = w["ken"]
    for key in ("maya", "sam", "ken"):
        me = next(p for p in (await get(api, "/v1/players", w[key]))["items"] if p["guardianUserId"] is None)
        w[key + "_player"], w[key + "_user"] = me["id"], me["userId"]
    ken_player = w["ken_player"]
    junior = {"displayName": "Zoe Chen", "birthYear": 2018, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}}
    w["junior"] = (await post(api, "/v1/players", w["maya"], junior))["id"]
    w["share_text"] = (await post(api, "/v1/share/text-invites", w["maya"], {"phone": fresh_phone()}))["shareTextId"]
    junior.update({"displayName": "Max Chen", "birthYear": 2016, "gender": "male"})
    w["junior2"] = (await post(api, "/v1/players", w["maya"], junior))["id"]
    maya, sam, ken = w["maya"], w["sam"], w["ken"]
    main = (
        await post(
            api,
            "/v1/coach/offerings",
            coach,
            series("Saturday Clinic", "10:00", ["venmo", "cash"], w["court"], day=world.today(), extra={"repeatWeekdays": [6]}),
        )
    )["offering"]
    w["offering"] = main["id"]
    w["stop_offering"] = (await offer(api, coach, w["court"], "Sunday Clinic", "14:00", ["venmo", "cash"]))["id"]
    friday = (await offer(api, coach, w["court"], "Friday Clinic", "16:00", ["venmo", "cash"]))["id"]
    sessions = (await get(api, "/v1/sessions", maya, {"limit": 30}))["items"]
    w["cancel_session"] = next(s for s in sessions if s["offeringId"] == friday)["id"]
    first, second = (await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 2", [w["offering"]]))[:2]
    w["session"], w["move_session"] = first["id"], second["id"]
    w["booking"] = (await post(api, "/v1/bookings", maya, {"sessionId": w["session"], "playerIds": [w["maya_player"]], "method": "venmo"}))["booking"]["id"]
    await post(api, f"/v1/bookings/{w['booking']}/mark-sent", maya, {"method": "venmo"})
    await post(api, f"/v1/coach/bookings/{w['booking']}/mark-paid", coach, {})
    w["other_booking"] = (await post(api, "/v1/bookings", sam, {"sessionId": w["session"], "playerIds": [w["sam_player"]], "method": "cash"}))["booking"]["id"]
    await post(api, "/v1/bookings", maya, {"sessionId": w["move_session"], "playerIds": [w["maya_player"]], "method": "cash"})
    glimpse = await post(api, "/v1/coach/move-preview", coach, {"wish": {"sessionId": w["move_session"], "startTime": "11:00"}})
    w["change"] = (
        await post(
            api,
            "/v1/coach/move-requests",
            coach,
            {"wish": {"sessionId": w["move_session"], "startTime": "11:00"}, "version": glimpse["version"], "reasonKey": "weather"},
        )
    )["card"]["changeId"]
    code = re.search(r"invite=([0-9a-f]+)", (await get(api, "/v1/coach/invite-page", coach))["inviteUrl"]).group(1)
    await post(api, "/v1/me/coaches", ken, {"code": code, "playerId": ken_player})
    w["group"] = (await post(api, "/v1/coach/groups", coach, {"name": "Crew", "playerIds": [ken_player]}))["groupId"]
    w["package"] = (await post(api, "/v1/coach/packages", coach, {"name": "Five pack", "credits": 5, "priceCents": 18000, "kinds": ["group"]}))["id"]
    purchase = await post(api, f"/v1/packages/{w['package']}/purchases", sam, {"method": "venmo"})
    w["purchase"] = (purchase.get("purchase") or purchase).get("id") or purchase.get("id")
    w["cert"] = (await post(api, "/v1/coach/certifications", coach, {"name": "USPTA", "yearEarned": 2020}))["id"]
    w["timeoff"] = (await post(api, "/v1/coach/time-off", coach, {"date": DAY2, "startTime": "09:00", "endTime": "10:00"}))["id"]
    phone = (await get(api, "/v1/me/account", ken))["phone"]
    await post(api, "/v1/coach/client-invites", coach, {"contacts": [{"name": "Ken Ito", "phone": phone}]})
    w["event"] = (
        await post(
            api,
            "/v1/host/events",
            coach,
            camp("Summer Camp", "adults", ["venmo"], [{"label": "Whole camp", "priceCents": 5000}, {"label": "One day", "priceCents": 2000}]),
        )
    )["event"]["id"]
    await post(api, f"/v1/host/events/{w['event']}/publish", coach, {})
    full = await get(api, f"/v1/host/events/{w['event']}", coach)
    w["option"], w["option2"], w["day"] = full["options"][0]["id"], full["options"][1]["id"], full["days"][0]["id"]
    w["registration"] = (
        await post(api, f"/v1/events/{w['event']}/registrations", maya, {"optionId": w["option"], "playerId": w["maya_player"], "photoConsent": True})
    )["registration"]["id"]
    await post(api, f"/v1/registrations/{w['registration']}/mark-sent", maya, {"method": "venmo"})
    await post(api, f"/v1/host/registrations/{w['registration']}/mark-paid", coach, {})
    w["other_registration"] = (
        await post(api, f"/v1/events/{w['event']}/registrations", sam, {"optionId": w["option"], "playerId": w["sam_player"], "photoConsent": True})
    )["registration"]["id"]
    w["cancel_event"] = (await post(api, "/v1/host/events", coach, camp("Fall Camp", "adults", ["venmo"], [{"label": "Whole camp", "priceCents": 1000}])))[
        "event"
    ]["id"]
    w["delete_event"] = (await post(api, "/v1/host/events", coach, camp("Winter Camp", "adults", ["venmo"], [{"label": "Whole camp", "priceCents": 1000}])))[
        "event"
    ]["id"]
    w["host"] = (await post(api, f"/v1/host/events/{w['event']}/hosts", coach, {"phone": "+14155550099"}))["hostId"]
    w["request"] = (await post(api, "/v1/connection-requests", maya, {"userId": w["sam_user"]}))["requestId"]
    await post(api, f"/v1/connection-requests/{w['request']}/accept", sam, {})
    w["thread"] = (await post(api, "/v1/threads", maya, {"userId": w["sam_user"]}))["threadId"]
    w["message"] = (await post(api, f"/v1/threads/{w['thread']}/messages", maya, {"body": "Hi"}))["id"]
    w["broadcast"] = (await post(api, "/v1/coach/broadcasts", coach, {"body": "Hi all", "mode": "private"}))["broadcastId"]
    w["room"] = (await post(api, "/v1/threads/groups", maya, {"name": "Crew", "userIds": [w["sam_user"]]}))["threadId"]
    members = await get(api, f"/v1/threads/{w['room']}/members", maya)
    w["member"] = next(m for m in members["members"] if not m.get("me"))["ref"]
    w["spare_request"] = (await post(api, "/v1/connection-requests", ken, {"userId": w["maya_user"]}))["requestId"]
    await post(api, f"/v1/connection-requests/{w['spare_request']}/accept", maya, {})
    await post(api, f"/v1/coach/sessions/{w['cancel_session']}/invites", coach, {"playerId": w["maya_player"]})
    todos = await get(api, "/v1/todo", maya)
    w["todo"] = todos["cards"][0]["id"]
    for owner, ref in ((coach, "ref-alex"), (w["intruder_coach"], "ref-ben")):
        submitted = await api.post("/v1/coach/safety-check", headers=keyed(owner), json={"method": "background_check", "reference": ref})
        assert submitted.status_code == 204, submitted.text[:200]
    [ken_row] = await db.db.query("SELECT id FROM users WHERE display_name = 'Ken Ito'")
    await db.db.query("UPDATE users SET is_admin = TRUE WHERE id = $1", [ken_row["id"]])
    w["ben_provider"] = (await get(api, "/v1/coach/settings", w["intruder_coach"]))["id"]
    queue = (await get(api, "/v1/admin/safety-checks", w["admin"]))["items"]
    alex = next(i for i in queue if i["name"] == "Alex Rivera")["providerId"]
    reviewed = await api.post(f"/v1/admin/safety-checks/{alex}/review", headers=keyed(w["admin"]), json={"approve": True})
    assert reviewed.status_code == 204, reviewed.text[:200]
    w["jcamp"] = (
        await post(api, "/v1/host/events", coach, camp("Junior Camp", "juniors", ["venmo", "card"], [{"label": "Full", "priceCents": 5000, "capacity": 30}]))
    )["event"]["id"]
    await post(api, f"/v1/host/events/{w['jcamp']}/publish", coach, {})
    joption = (await get(api, f"/v1/host/events/{w['jcamp']}", coach))["options"][0]["id"]
    w["order"] = (await signup_camp(api, maya, w["jcamp"], joption, [w["junior"], w["junior2"]], "card"))["order"]["id"]
    match = {
        "kind": "match",
        "title": "Open Singles",
        "capacity": 64,
        "schedule": {"startDate": DAY2, "endDate": DAY5, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Open", "priceCents": 0, "capacity": 16, "division": {"format": "singles", "gender": "open"}}],
    }
    w["match_event"] = (await post(api, "/v1/host/events", coach, match))["event"]["id"]
    await post(api, f"/v1/host/events/{w['match_event']}/publish", coach, {})
    mfull = await get(api, f"/v1/host/events/{w['match_event']}", coach)
    w["match_option"] = mfull["options"][0]["id"]
    w["match_date"] = (mfull.get("days") or [{"date": DAY2}])[0]["date"]
    w["mreg_a"] = (await signup_camp(api, maya, w["match_event"], w["match_option"], [w["maya_player"]], "card"))["registration"]["id"]
    w["mreg_b"] = (await signup_camp(api, sam, w["match_event"], w["match_option"], [w["sam_player"]], "card"))["registration"]["id"]
    w["regids"] = [w["mreg_a"], w["mreg_b"]]
    w["match_starts_at"] = f"{w['match_date']}T09:00:00.000Z"
    await post(api, f"/v1/host/event-options/{w['match_option']}/draw", coach, {"format": "single_elimination", "seeding": "rating"})
    await post(api, f"/v1/host/event-options/{w['match_option']}/draw/publish", coach, {})
    draw = await get(api, f"/v1/events/{w['match_event']}/options/{w['match_option']}/draw", coach)
    w["match"] = draw["rounds"][0]["matches"][0]["id"]
    w["check_booking"] = (await post(api, "/v1/bookings", maya, {"sessionId": w["move_session"], "playerIds": [w["maya_player"]], "method": "venmo"}))[
        "booking"
    ]["id"]
    await post(api, f"/v1/bookings/{w['check_booking']}/mark-sent", maya, {"method": "venmo"})
    [moved] = await db.db.query("SELECT starts_at FROM sessions WHERE id = $1", [w["move_session"]])
    business_at((moved["starts_at"].astimezone(UTC) + timedelta(minutes=65)).strftime("%Y-%m-%dT%H:%M:%S.000Z"))
    no_show = await api.put(f"/v1/coach/bookings/{w['check_booking']}/attendance", headers=coach, json={"outcome": "no_show"})
    assert no_show.is_success, no_show.text[:200]
    settings.override(None)
    w["check"] = (await get(api, "/v1/coach/money/summary", coach))["claimChecks"]["rows"][0]["id"]
    card_offering = (await offer(api, coach, w["court"], "Card Clinic", "18:00", ["card"]))["id"]
    card_session = next(s for s in (await get(api, "/v1/sessions", maya, {"limit": 40}))["items"] if s["offeringId"] == card_offering)["id"]
    w["refund_booking"] = (await post(api, "/v1/bookings", maya, {"sessionId": card_session, "playerIds": [w["maya_player"]], "method": "card"}))["booking"][
        "id"
    ]
    checkout = await post(api, f"/v1/bookings/{w['refund_booking']}/checkout", maya, {})
    payment = re.search(r"id=(pay_[0-9a-f]+)", checkout["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    await post(api, f"/v1/bookings/{w['refund_booking']}/cancel", maya, {})
    [refund] = await db.db.query("SELECT id FROM payment_refunds WHERE payment_id = $1", [payment])
    w["refund"] = refund["id"]
    availability = {
        "date": DAY2,
        "startsAt": f"{DAY2}T14:00:00.000Z",
        "endsAt": f"{DAY2}T16:00:00.000Z",
        "recurrence": "once",
        "court": {"mode": "explicit", "courtId": w["court"]},
        "revision": None,
        "role": "private",
    }
    availability["revision"] = (await get(api, "/v1/coach/availability", coach, {"from": DAY2, "to": DAY2}))["revision"]
    await post(api, "/v1/coach/availability", coach, availability)
    listed = await get(api, "/v1/coach/availability", coach, {"from": DAY2, "to": DAY2})
    occurrence = next(o for d in listed["days"] if d["date"] == DAY2 for o in d["occurrences"])
    w["occurrence"] = occurrence["key"]
    w["occspan"] = {"startsAt": occurrence["source"]["startsAt"], "endsAt": occurrence["source"]["endsAt"]}
    w["agent"] = "claude"
    await db.db.query(
        "INSERT INTO assistant_grants (user_id, client_id, client_name, scopes, roles) VALUES ($1, 'claude', 'Claude', $2, $3)",
        [w["maya_user"], ["read", "write"], ["player"]],
    )
    await db.db.query(
        "INSERT INTO assistant_pending_actions (id, user_id, thread_id, actions, expires_at) VALUES ('act_safety1', $1, $2, $3, now() + interval '1 hour')",
        [w["maya_user"], w["thread"], json.dumps([{"description": "Look up Sunday hours", "command": "noop", "input": {}}])],
    )
    w["action"] = "act_safety1"
    png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
    uploaded = await api.put(f"/v1/players/{w['junior']}/photo", headers=maya, json={"image": png})
    assert uploaded.status_code == 200, uploaded.text[:200]
    w["junior_photo"] = uploaded.json()["photoUrl"]
    group = await post(api, "/v1/coach/groups", coach, {"name": "Pins", "playerIds": [ken_player]})
    w["group_thread"] = group["threadId"]
    gmsg = await post(api, f"/v1/threads/{w['group_thread']}/messages", coach, {"body": "Pin this"})
    w["pin"] = (await post(api, f"/v1/threads/{w['group_thread']}/pinned-messages", coach, {"messageId": gmsg["id"]}))["pinId"]
    phone_invite = await post(api, f"/v1/host/events/{w['event']}/options/{w['option']}/phone-invites", coach, {"phone": "+14155550097", "name": "Zed"})
    w["event_invite"] = phone_invite["inviteId"]
    card_offering = (await offer(api, coach, w["court"], "Hold Clinic", "18:00", ["card"]))["id"]
    hold_session = next(s for s in (await get(api, "/v1/sessions", maya, {"limit": 40}))["items"] if s["offeringId"] == card_offering)["id"]
    w["hold_booking"] = (await post(api, "/v1/bookings", sam, {"sessionId": hold_session, "playerIds": [w["sam_player"]], "method": "card"}))["booking"]["id"]
    await post(api, f"/v1/bookings/{w['hold_booking']}/checkout", sam, {})
    w["hold_event"] = (await post(api, "/v1/host/events", coach, camp("Hold Camp", "adults", ["card"], [{"label": "Whole", "priceCents": 5000}])))["event"][
        "id"
    ]
    await post(api, f"/v1/host/events/{w['hold_event']}/publish", coach, {})
    hold_option = (await get(api, f"/v1/host/events/{w['hold_event']}", coach))["options"][0]["id"]
    w["hold_registration"] = (
        await post(
            api,
            f"/v1/events/{w['hold_event']}/registrations",
            sam,
            {"optionId": hold_option, "playerId": w["sam_player"], "photoConsent": True, "method": "card"},
        )
    )["registration"]["id"]
    await post(api, f"/v1/registrations/{w['hold_registration']}/checkout", sam, {})
    return w


PLACE_DEFAULT = {
    "bookingId": "booking",
    "sessionId": "session",
    "offeringId": "offering",
    "courtId": "court",
    "eventId": "event",
    "dayId": "day",
    "optionId": "option",
    "registrationId": "registration",
    "threadId": "thread",
    "messageId": "message",
    "memberRef": "member",
    "playerId": "junior",
    "userId": "sam_user",
    "requestId": "request",
    "groupId": "group",
    "packageId": "package",
    "purchaseId": "purchase",
    "certificationId": "cert",
    "timeOffId": "timeoff",
    "providerId": "provider",
    "orderId": "order",
    "matchId": "match",
    "hostId": "host",
    "checkId": "check",
    "refundId": "refund",
    "occurrenceRef": "occurrence",
    "broadcastId": "broadcast",
    "inviteId": "share_text",
    "changeId": "change",
    "actionId": "action",
    "clientId": "agent",
    "pinId": "pin",
}

CASES = [
    (["cancelBooking", "markBookingSent", "payBookingBalance", "openBookingCheckout"], "bookingId", "other_booking", ("maya", "sam")),
    (["markBookingRefundSent"], "bookingId", "refund_booking", ("intruder_coach", "coach")),
    (
        ["cancelRegistration", "cancelSignupDay", "payRegistrationBalance", "openRegistrationCheckout", "markRegistrationSent", "withdrawRegistration"],
        "registrationId",
        "other_registration",
        ("maya", "sam"),
    ),
    (["cancelSession"], "sessionId", "cancel_session", None),
    (["moveSession"], "sessionId", "move_session", None),
    (["stopOffering"], "offeringId", "stop_offering", None),
    (["cancelEvent"], "eventId", "cancel_event", None),
    (["deleteEvent"], "eventId", "delete_event", None),
    (["makeDraw", "publishDraw", "setSeeds"], "optionId", "match_option", None),
    (["acceptConnection", "declineConnection", "blockConnection", "reportConnection", "hideConnectionRequest"], "requestId", "spare_request", ("sam", "maya")),
    (
        ["removeThreadMember", "listThreadMembers", "getThreadDetails", "updateThreadDetails", "listThreadRecords", "announce"],
        "threadId",
        "room",
        ("ken", "maya"),
    ),
    (
        ["getCoachPlayer", "getProgress", "setProgressLevel", "getLesson", "setLessonNote", "setLessonSkills", "setLessonLevel"],
        "playerId",
        "sam_player",
        ("intruder_coach", "coach"),
    ),
    (["getClientContext"], "userId", "sam_user", ("intruder_coach", "coach")),
    (["listInviteTargets"], "playerId", "junior", None),
    (["reviewSafetyCheck"], "providerId", "ben_provider", ("maya", "admin")),
    (["getTodoItem"], "itemId", "todo", ("sam", "maya")),
]
SPECIAL_USE = {name: {place: key} for names, place, key, _ in CASES for name in names}
SPECIAL_USE.update(
    {
        "cancelEventInvite": {"inviteId": "event_invite"},
        "releaseBookingCheckout": {"bookingId": "hold_booking"},
        "releaseRegistrationCheckout": {"registrationId": "hold_registration"},
        "unpinMessage": {"threadId": "group_thread", "pinId": "pin"},
    }
)
SPECIAL_SIDES = {name: sides for names, _, _, sides in CASES for name in names if sides}
SPECIAL_SIDES.update(
    {
        "removeClientInvite": ("intruder_coach", "coach"),
        "getBookingDraft": ("intruder_coach", "coach"),
        "removeJunior": ("sam", "maya"),
        "updatePlayer": ("sam", "maya"),
        "setPlayerPhoto": ("sam", "maya"),
        "removePlayerPhoto": ("sam", "maya"),
        "listLessons": ("sam", "maya"),
        "releaseBookingCheckout": ("maya", "sam"),
        "releaseRegistrationCheckout": ("maya", "sam"),
        "unpinMessage": ("ken", "coach"),
    }
)


def _value(world: dict, name: str, place: str):
    use = SPECIAL_USE.get(name, {})
    if place in use:
        key = use[place]
        return world[key]
    if place == "skill":
        return "serve"
    if place == "date":
        return "2026-12-25"
    return world[PLACE_DEFAULT[place]]


async def target(world: dict, name: str, who: str) -> tuple[str, dict[str, str], dict[str, str], dict]:
    path = OPS_BY_NAME[name].path
    used = {place: _value(world, name, place) for place in set(re.findall(r"\{(\w+)\}", path))}
    filled = path
    for place, value in used.items():
        filled = filled.replace("{" + place + "}", str(value))
    if name in SPECIAL_SIDES:
        intruder_key, owner_key = SPECIAL_SIDES[name]
    elif "/threads/" in OPS_BY_NAME[name].path:
        intruder_key, owner_key = "ken", "maya"
    elif who == "coach":
        intruder_key, owner_key = "intruder_coach", "coach"
    elif who == "admin":
        intruder_key, owner_key = "maya", "admin"
    else:
        intruder_key, owner_key = "sam", "maya"
    return filled, world[intruder_key], world[owner_key], used


SNAPSHOTS = {
    "bookingId": ("GET", "/v1/bookings/{v}", "owner"),
    "sessionId": ("GET", "/v1/coach/sessions/{v}", "coach"),
    "offeringId": ("GET", "/v1/coach/offerings/{v}", "coach"),
    "courtId": ("GET", "/v1/coach/courts", "coach"),
    "registrationId": ("GET", "/v1/registrations/{v}", "owner"),
    "orderId": ("GET", "/v1/host/events/{jcamp}", "coach"),
    "checkId": ("GET", "/v1/coach/money/summary", "coach"),
    "refundId": ("GET", "/v1/coach/money/summary", "coach"),
    "occurrenceRef": ("AVAIL", "", "coach"),
    "providerId": ("GET", "/v1/admin/safety-checks", "admin"),
    "requestId": ("GET", "/v1/connection-requests", "owner"),
    "groupId": ("", "", ""),
    "packageId": ("GET", "/v1/coach/packages", "coach"),
    "purchaseId": ("GET", "/v1/package-purchases", "sam"),
    "certificationId": ("GET", "/v1/coach/certifications", "coach"),
    "timeOffId": ("GET", "/v1/coach/time-off", "coach"),
    "itemId": ("GET", "/v1/todo/items/{v}", "owner"),
    "eventId": ("GET", "/v1/host/events/{event}", "coach"),
    "threadId": ("GET", "/v1/threads/{thread}/details", "owner"),
    "matchId": ("GET", "/v1/events/{mevent}/options/{moption}/draw", "coach"),
    "broadcastId": ("GET", "/v1/coach/broadcasts/{v}", "coach"),
    "inviteId": ("GET", "/v1/share/text-invites", "owner"),
    "changeId": ("GET", "/v1/coach/move-requests/{v}", "coach"),
    "actionId": ("GET", "/v1/assistant/messages", "owner"),
    "clientId": ("GET", "/v1/ai-agents", "owner"),
}
for _place in ("dayId", "optionId", "hostId"):
    SNAPSHOTS[_place] = SNAPSHOTS["eventId"]
for _place in ("messageId", "memberRef", "pinId"):
    SNAPSHOTS[_place] = SNAPSHOTS["threadId"]
PERSON_PLACES = {"playerId", "userId"}
COACH_PERSON = ("getLesson", "getProgress")


async def snapshot(world: dict, api: httpx.AsyncClient, owner: dict[str, str], name: str, used: dict) -> tuple:
    if set(used) & PERSON_PLACES:
        path = OPS_BY_NAME[name].path
        if "/coach/" in path or any(k in name for k in COACH_PERSON):
            shown = await api.get(f"/v1/coach/players/{used.get('playerId', world['sam_player'])}", headers=world["coach"])
        else:
            shown = await api.get("/v1/players", headers=owner)
        return (shown.status_code, shown.text)
    for place, (method, template, side) in SNAPSHOTS.items():
        if place in used:
            if method == "AVAIL":
                current = (await api.get("/v1/coach/availability", headers=world["coach"], params={"from": DAY2, "to": DAY2})).json()
                current.pop("asOf", None)
                return (current.pop("revision", None), json.dumps(current, sort_keys=True))
            if not method:
                return ("nolist", "")
            heads = {"owner": owner, "coach": world["coach"], "admin": world["admin"], "sam": world["sam"]}[side]
            url = template.replace("{v}", str(used[place])).replace("{jcamp}", world["jcamp"]).replace("{day2}", DAY2)
            url = url.replace("{event}", used.get("eventId", world["event"])).replace("{thread}", used.get("threadId", world["thread"]))
            url = url.replace("{mevent}", world["match_event"]).replace("{moption}", world["match_option"])
            shown = await api.request(method, url, headers=heads)
            return (shown.status_code, shown.text)
    return ("noop", "")
