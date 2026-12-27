from collections.abc import AsyncIterator

import httpx
import pytest
import pytest_asyncio

from app.core import db, settings
from app.main import app as main_app
from tests.coverage import recorded
from tests.stories.conftest import Client, base_env, keyed
from tests.stories.safety_worlds import OPS_BY_NAME, TABLES_SQL, build_world, snapshot, target


@pytest_asyncio.fixture(scope="module")
async def api(_migrated: None) -> AsyncIterator[httpx.AsyncClient]:
    transport = recorded(httpx.ASGITransport(app=main_app, raise_app_exceptions=False))
    async with Client(transport=transport, base_url="http://api.test") as client:
        yield client


@pytest_asyncio.fixture(scope="module")
async def world(api: httpx.AsyncClient, _migrated: None) -> dict:
    settings.override(base_env())
    try:
        [tables] = await db.db.query(TABLES_SQL)
        await db.db.query(f"TRUNCATE {tables['names']} CASCADE")
        return await build_world(api)
    finally:
        settings.override(None)


BODIES = {
    "searchMessages": {"q": "sunday"},
    "addThreadMembers": {"userIds": "WORLD_KEN"},
    "listThreadRecords": {"which": "pins"},
    "markThreadUnread": {"unread": True},
    "announce": {"body": "Sunday is on."},
    "pinMessage": {"messageId": "WORLD_M1"},
    "editMessage": {"body": "Sunday is on."},
    "putReaction": {"emoji": "❤️"},
    "moveThreadPin": {"beforeThreadId": None},
    "moveBooking": {"sessionId": "WORLD_S2"},
    "answerBookingMove": {"answer": "ok"},
    "markBookingSent": {"method": "venmo"},
    "removeRegistration": {"refund": "none"},
    "removeRegistrationDay": {"reason": "Weather"},
    "previewTakeoffDays": {"dayIds": ["evd_nobody"]},
    "takeoffRegistrationDays": {"dayIds": ["evd_nobody"], "reasonKey": "sick"},
    "changeRegistrationPaid": {"method": "cash"},
    "markRegistrationSent": {"method": "venmo"},
    "moveRegistration": {"toOptionId": "WORLD_OP2"},
    "pairRegistration": {"partnerRegistrationId": "WORLD_RG2"},
    "setEventAttendance": {"status": "present"},
    "setWaiver": {"body": "Be nice."},
    "setDayPlan": {"skills": ["serve"]},
    "postDayPlan": {"skills": ["serve"]},
    "quoteEvent": {"playerIds": "WORLD_MAYA"},
    "inviteToEvent": {"playerId": "WORLD_JUNIOR"},
    "invitePhoneToEvent": {"phone": "+14155550000"},
    "setLessonLevel": {"tier": 3},
    "setProgressLevel": {"tier": 3},
    "setBookingSkills": {"skills": ["serve"]},
    "setAttendance": {"outcome": "no_show"},
    "changePayMethod": {"method": "cash"},
    "moveSession": {"date": "WORLD_DAY2", "startTime": "11:00"},
    "setOfferingSkills": {"skills": ["serve"]},
    "addOfferingDate": {"date": "WORLD_DAY2"},
    "renameThread": {"name": "Other name"},
    "updateThreadDetails": {"time": "Sunday 10am", "place": {"name": "Center", "note": None}, "description": "Fun", "plan": "Play"},
    "muteThread": {"muted": True},
    "setThreadMode": {"mode": "announcement"},
    "setThreadShowName": {"show": False},
    "reportThreadGroup": {"reason": "spam"},
    "setLessonNote": {"note": "Good hands."},
    "setLessonSkills": {"skills": ["serve"]},
    "sendInvites": {"offeringId": "WORLD_OF1", "playerIds": []},
    "sendMessage": {"body": "Hi"},
    "makeDraw": {"format": "single_elimination", "seeding": "rating"},
    "setSeeds": {"order": "WORLD_REGIDS"},
    "scheduleMatch": {"startsAt": "WORLD_MATCHDATE", "courtLabel": "Court 1"},
    "setMatchResult": {"outcome": "completed", "winner": "a"},
    "answerPaymentCheck": {"got": True},
    "reviewSafetyCheck": {"approve": True},
    "inviteHost": {"phone": "+14155550099"},
    "answerHostInvite": {"accept": True},
    "inviteToSession": {"playerId": "WORLD_SAM"},
    "editAvailability": {"scope": "once", "visible": "WORLD_OCCSPAN", "next": "WORLD_OCCSPAN", "court": {"mode": "default"}, "revision": 0},
    "removeAvailability": {"scope": "once", "visible": "WORLD_OCCSPAN", "revision": 0},
    "addPlayerToSession": {"playerId": "WORLD_JUNIOR"},
    "invitePhoneToSession": {"phone": "+14155550098"},
    "addToGroup": {"playerIds": "WORLD_MAYA"},
    "removeFromGroup": {"playerIds": "WORLD_MAYA"},
    "renameGroup": {"name": "Other name"},
    "changeBookingPaid": {"method": "cash"},
    "setSessionSkills": {"skills": ["serve"]},
    "setOpenClassVisibility": {"visible": False},
    "updateThreadNotifications": {"tier": "mentions"},
    "markOrderSent": {"method": "venmo"},
    "editBroadcast": {"body": "Sunday is on."},
    "answerMoveRequest": {"version": "0.000000000000.000000000000", "answers": [{"playerId": "ply_nobody", "choice": "yes"}]},
    "okMoveRequest": {"version": "0.000000000000.000000000000", "playerIds": ["ply_nobody"]},
    "cantMakeItMoveRequest": {"version": "0.000000000000.000000000000", "playerIds": ["ply_nobody"]},
    "moveNowOpenRequest": {"version": "0.000000000000.000000000000", "seenAnswered": 0},
    "retractCoachMoveRequest": {"version": "0.000000000000.000000000000"},
    "leaveWaitlist": {"version": "0"},
    "declineOffer": {"version": "0"},
    "takeOffer": {"version": "0"},
    "takeBackRequest": {"version": "0"},
    "acceptJoinRequest": {"version": "0"},
    "waitlistJoinRequest": {"version": "0"},
    "declineJoinRequest": {"version": "0"},
    "removeFromWaitlist": {"version": "0"},
    "takeBackLessonRequest": {"version": "0"},
    "waitlistLessonRequest": {"version": "0"},
    "declineLessonRequest": {"version": "0"},
    "removeLessonRequest": {"version": "0"},
    "getJoinQuote": {"playerId": "WORLD_JUNIOR"},
    "createBookingMoveRequest": {"version": "0.000000000000", "reasonKey": "weather", "ifDeclined": "keep"},
    "previewDayMove": {"wish": {"startTime": "11:00"}},
    "requestDayMove": {"wish": {"startTime": "11:00"}, "version": "0", "reasonKey": "weather"},
    "moveDayNow": {"wish": {"startTime": "11:00"}, "version": "0", "reasonKey": "weather"},
    "retractMoveRequest": {"version": "0.000000000000.000000000000"},
    "answerCoachMoveRequest": {"version": "0.000000000000.000000000000", "choice": "yes"},
}
SKIP = {
    "resolveAssistantAction": "needs an assistant action, which needs an AI reply",
    "releaseBookingCheckout": "covered by the checkout refusals",
    "releaseRegistrationCheckout": "covered by the checkout refusals",
    "cancelDay": "caller-scoped, no foreign object",
    "previewCancelDay": "caller-scoped, no foreign object",
    "cancelLessonsOnDay": "caller-scoped, no foreign object",
    "previewCancelLessonsDay": "caller-scoped, no foreign object",
    "getPerson": "visible to other people by design",
    "leaveCoach": "self-scoped",
    "leaveEvent": "self-scoped",
    "registerForEvent": "open registration by design",
    "connectCalendarFeed": "feed names are global, no foreign object",
    "disconnectCalendarFeed": "feed names are global, no foreign object",
    "startCalendarAuthorization": "provider is an enum, caller-scoped, no foreign object",
    "claimCalendarGrant": "provider is an enum, caller-scoped, no foreign object",
    "listConnectionCalendars": "provider is an enum, caller-scoped, no foreign object",
    "chooseConnectionCalendar": "provider is an enum, caller-scoped, no foreign object",
    "disconnectCalendarConnection": "provider is an enum, caller-scoped, no foreign object",
    "setPayQr": "kind is an enum, no foreign object",
    "removePayQr": "kind is an enum, no foreign object",
    "getMoneyMonth": "caller-scoped, no foreign object",
    "exportMoneyMonth": "caller-scoped, no foreign object",
    "removeClientInvite": "204 without changing anything for strangers",
    "unfollowPerson": "204 without changing anything for strangers",
    "setReadPosition": "204 without changing anything for strangers",
    "buyPackage": "open purchase by design",
    "quotePackage": "open quote by design",
    "updateAgent": "needs an AI agent grant",
    "disconnectAgent": "needs an AI agent grant",
    "setPlayerPhoto": "needs a photo upload",
    "removePlayerPhoto": "needs a photo upload",
    "unpinMessage": "coach-only pin",
    "getClientContext": "returns a null client for strangers",
    "getDraw": "public by design",
    "listOpenTimes": "public by design",
    "quoteOpenTime": "public by design",
    "bookOpenTime": "public by design",
    "quoteOrder": "public by design",
    "getCoach": "public by design",
    "getPublicPerson": "public by design",
    "getCoachSchedule": "public by design",
    "listCoachPackages": "public by design",
    "cancelEventInvite": "needs an event invite",
    "getEvent": "visible to event players by design",
    "getSeries": "visible to everyone by design",
    "getSession": "visible to everyone by design",
}


_MAKERS = {
    "WORLD_S2": lambda w: w["move_session"],
    "WORLD_DAY2": lambda w: w["match_date"],
    "WORLD_M1": lambda w: w["message"],
    "WORLD_OF1": lambda w: w["offering"],
    "WORLD_OP2": lambda w: w["option2"],
    "WORLD_RG2": lambda w: w["other_registration"],
    "WORLD_MAYA": lambda w: [w["maya_player"]],
    "WORLD_JUNIOR": lambda w: w["junior"],
    "WORLD_SAM": lambda w: w["sam_player"],
    "WORLD_KEN": lambda w: [w["ken_user"]],
    "WORLD_REGIDS": lambda w: w["regids"],
    "WORLD_MATCHDATE": lambda w: w["match_starts_at"],
    "WORLD_OCCSPAN": lambda w: w["occspan"],
}


def body(world: dict, template: dict) -> dict:
    out = {}
    for key, value in template.items():
        if isinstance(value, str) and value.startswith("WORLD_"):
            out[key] = _MAKERS[value](world)
        else:
            out[key] = value
    return out


NAMES = sorted(name for name, operation in OPS_BY_NAME.items() if operation.placeholders)


@pytest.mark.parametrize("name", NAMES, ids=lambda name: name)
async def test_a_stranger_is_refused_and_nothing_changes(api: httpx.AsyncClient, world: dict, env: None, name: str) -> None:
    if name in SKIP:
        pytest.skip(SKIP[name])
    operation = OPS_BY_NAME[name]
    method = operation.method
    path, intruder, owner, used = await target(world, name, operation.who)
    await db.db.query("DELETE FROM rate_limits")
    before = await snapshot(world, api, owner, name, used)
    template = BODIES.get(name, {})
    if method == "GET" and template:
        refused = await api.request(method, path, headers=intruder, params=body(world, template))
    elif template or method in ("POST", "PUT", "PATCH"):
        refused = await api.request(method, path, headers=keyed(intruder) if method != "GET" else intruder, json=body(world, template))
    else:
        refused = await api.request(method, path, headers=intruder)
    assert refused.status_code in (403, 404, 409), f"{name}: {refused.text[:300]}"
    assert await snapshot(world, api, owner, name, used) == before
