from __future__ import annotations

import re
from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.bookings.service.confirmation import CONFIRMATION_TITLE_MAX
from app.domains.bookings.service.links import booking_token
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as _people

SHAPE = re.compile(r"^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2} (AM|PM)$")


async def _series(
    api: httpx.AsyncClient, tz: str | None = None, kind: str = "private", capacity: int = 1, title: str = "Private lesson", **changes
) -> tuple[dict, dict, str]:
    teacher, coach = await _people.coach("Coach Alex")
    if tz:
        await _db.db.query("UPDATE providers SET timezone = $2 WHERE id = $1", [teacher["providerId"], tz])
    group = await world.lesson(teacher, title=title, kind=kind, capacity=capacity, priceCents=0, methods=[], startTime="18:00", audience="all", **changes)
    return teacher, coach, group["offering"]["id"]


async def _session_of(offering: str, index: int = 0) -> str:
    rows = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [offering])
    return rows[index]["id"]


async def _book(api: httpx.AsyncClient, guardian: dict, kid: str, session: str) -> str:
    made = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(guardian)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [kid]}
    )
    assert made.status_code == 201, made.text[:300]
    return made.json()["bookings"][0]["id"]


async def _detail(api: httpx.AsyncClient, headers: dict, booking_id: str) -> dict:
    seen = await api.get(f"/v1/bookings/{booking_id}", headers=headers)
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def test_names_own_child_coach_and_local_start(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    detail = await _detail(api, await on_the_phone(dave), await _book(api, dave, noah["id"], await _session_of(offering)))
    assert SHAPE.match(detail["confirmationTitle"].split(" · ")[-1])
    assert detail["confirmationTitle"].startswith("Noah is booked with ")
    assert (detail["headline"]["title"], detail["headline"]["tone"]) == ("You’re booked", "good")
    assert detail["playerName"] == "Noah Park"


async def test_siblings_keep_their_own_lines(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    dave = await world.player("Dave Park")
    noah, leo = await _people.kids(dave, ("Noah Park", "Leo Park"))
    mine = await on_the_phone(dave)
    a = await _detail(api, mine, await _book(api, dave, noah["id"], await _session_of(offering, 0)))
    b = await _detail(api, mine, await _book(api, dave, leo["id"], await _session_of(offering, 1)))
    assert a["confirmationTitle"].startswith("Noah is booked with ")
    assert b["confirmationTitle"].startswith("Leo is booked with ")
    assert "Leo" not in a["confirmationTitle"]


async def test_same_first_name_uses_full_name_ignores_removed(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    dave = await world.player("Dave Park")
    smith = await world.junior(dave, "Noah Smith", 2016)
    jones = await world.junior(dave, "Alex Jones", 2014)
    await _db.db.query("UPDATE players SET display_name = 'noah Jones' WHERE id = $1", [jones["id"]])
    for kid in (smith, jones):
        await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    mine = await on_the_phone(dave)
    a = await _detail(api, mine, await _book(api, dave, smith["id"], await _session_of(offering, 0)))
    b = await _detail(api, mine, await _book(api, dave, jones["id"], await _session_of(offering, 1)))
    assert a["confirmationTitle"].startswith("Noah Smith is booked with ")
    assert b["confirmationTitle"].startswith("noah Jones is booked with ")
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [jones["id"]])
    [one] = await _db.db.query("SELECT id FROM bookings WHERE player_id = $1", [smith["id"]])
    assert (await _detail(api, mine, one["id"]))["confirmationTitle"].startswith("Noah is booked with ")


async def test_null_for_adult_stranger_and_wrong_guardian(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    ravi = await world.player("Ravi Patel")
    made = await api.post(
        "/v1/bookings", headers={**(await on_the_phone(ravi)), "Idempotency-Key": uuid4().hex}, json={"sessionId": await _session_of(offering, 0)}
    )
    assert made.status_code == 201, made.text[:300]
    adult = await _detail(api, await on_the_phone(ravi), made.json()["booking"]["id"])
    assert adult["confirmationTitle"] is None
    assert adult["headline"]["title"] == "You’re booked"
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    kid = await _book(api, dave, noah["id"], await _session_of(offering, 1))
    stranger = await world.player("Sam Booker")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [kid, stranger["userId"]])
    stranger_headers = await on_the_phone(stranger)
    assert (await _detail(api, stranger_headers, kid))["confirmationTitle"] is None
    assert (await _detail(api, await on_the_phone(dave), kid))["confirmationTitle"].startswith("Noah is booked with ")


async def test_null_for_provider_present_for_guardian_coach(api: httpx.AsyncClient) -> None:
    teacher, coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    assert (await _detail(api, coach, await _book(api, dave, noah["id"], await _session_of(offering))))["confirmationTitle"] is None
    dad = await world.coach("Dan Dad")
    max_ = await world.junior(dad, "Max Dad", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [max_["id"]])
    _t2, _c2, offering2 = await _series(api)
    elsewhere = await _book(api, dad, max_["id"], await _session_of(offering2))
    assert (await _detail(api, await on_the_phone(dad), elsewhere))["confirmationTitle"].startswith("Max is booked with ")
    await _db.db.query("UPDATE bookings SET provider_id = $2 WHERE id = $1", [elsewhere, dad["providerId"]])
    assert (await _detail(api, await on_the_phone(dad), elsewhere))["confirmationTitle"] is None
    assert teacher["providerId"]


async def test_null_for_removed_child_and_stranger_refused(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    bid = await _book(api, dave, noah["id"], await _session_of(offering))
    assert (await _detail(api, await on_the_phone(dave), bid))["confirmationTitle"].startswith("Noah")
    other = await world.player("Someone Else")
    denied = await api.get(f"/v1/bookings/{bid}", headers=await on_the_phone(other))
    assert denied.status_code == 404, denied.text[:200]
    await _db.db.query("UPDATE players SET removed_at = now() WHERE id = $1", [noah["id"]])
    assert (await _detail(api, await on_the_phone(dave), bid))["confirmationTitle"] is None


async def test_answers_each_viewer_without_leaking(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    bid = await _book(api, dave, noah["id"], await _session_of(offering))
    stranger = await world.player("Sam Booker")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [bid, stranger["userId"]])
    seen = [(await _detail(api, await on_the_phone(who), bid))["confirmationTitle"] is not None for who in (dave, stranger, dave, stranger)]
    assert seen == [True, False, True, False]


async def test_null_with_payment_claim_and_other_states(api: httpx.AsyncClient) -> None:
    teacher, _coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    mine = await on_the_phone(dave)
    await _db.db.query("UPDATE sessions SET price_cents = 6000 WHERE offering_id = $1", [offering])
    await _db.db.query("UPDATE offerings SET pay_methods = '{venmo}', price_cents = 6000 WHERE id = $1", [offering])
    session = await _session_of(offering)
    await _db.db.query("UPDATE providers SET cancel_window_hours = 168, venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "playerIds": [noah["id"]], "method": "venmo"}
    )
    assert made.status_code == 201, made.text[:300]
    bid = made.json()["bookings"][0]["id"]
    owed = await _detail(api, mine, bid)
    assert owed["confirmationTitle"] is None
    assert owed["headline"]["title"] != "You’re booked"
    await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    sent = await _detail(api, mine, bid)
    assert sent["confirmationTitle"] is None
    assert sent["headline"]["title"].startswith("Waiting for ")
    await _db.db.query("UPDATE bookings SET pay_method = 'card', card_timing = 'after_session', payment_status = 'due' WHERE id = $1", [bid])
    assert (await _detail(api, mine, bid))["headline"]["title"] == "Booked; you’ll be charged afterwards"
    assert (await _detail(api, mine, bid))["confirmationTitle"] is None
    for status in ("held", "requested", "waitlisted", "cancelled", "attended"):
        await _db.db.query("UPDATE bookings SET status = $2 WHERE id = $1", [bid, status])
        got = await _detail(api, mine, bid)
        assert got["confirmationTitle"] is None
        assert got["headline"]["title"] != "You’re booked"


async def test_null_for_series_and_grouped_bookings(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    mine = await on_the_phone(dave)
    one_id = await _book(api, dave, noah["id"], await _session_of(offering, 0))
    two_id = await _book(api, dave, noah["id"], await _session_of(offering, 1))
    one = await _detail(api, mine, one_id)
    assert one["summaryText"]
    assert one["confirmationTitle"] is None
    assert (await _detail(api, mine, two_id))["confirmationTitle"] is None
    _t2, _c2, clinic = await _series(api, kind="group", capacity=4, title="Kids clinic")
    leo = await world.junior(dave, "Leo Park", 2014)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [leo["id"]])
    made = await api.post(
        "/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": await _session_of(clinic), "playerIds": [noah["id"], leo["id"]]}
    )
    assert made.status_code == 201, made.text[:300]
    grouped = await _db.db.query("SELECT id FROM bookings WHERE session_id = $1 ORDER BY created_at", [await _session_of(clinic)])
    assert len(grouped) == 2
    for row in grouped:
        got = await _detail(api, mine, row["id"])
        assert got["confirmationTitle"] is None
        assert got["headline"]["title"] == "You’re booked"


async def test_session_local_timezone(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api, tz="Asia/Kolkata")
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    detail = await _detail(api, await on_the_phone(dave), await _book(api, dave, noah["id"], await _session_of(offering)))
    assert detail["session"]["timezone"] == "Asia/Kolkata"
    assert detail["confirmationTitle"].startswith("Noah is booked with ")
    assert re.search(r" · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d{1,2}:\d{2} (AM|PM)$", detail["confirmationTitle"])
    assert "GMT" not in detail["confirmationTitle"]


@pytest.mark.parametrize(
    ("zone", "start", "expected"),
    [
        ("America/Los_Angeles", "2026-11-01T08:30:00Z", "Sun 1:30 AM GMT−7"),
        ("America/Los_Angeles", "2026-11-01T09:30:00Z", "Sun 1:30 AM GMT−8"),
        ("Europe/London", "2026-10-25T00:30:00Z", "Sun 1:30 AM GMT+1"),
        ("Europe/London", "2026-10-25T01:30:00Z", "Sun 1:30 AM GMT"),
    ],
)
async def test_ambiguous_wall_time_carries_real_offset(api: httpx.AsyncClient, zone: str, start: str, expected: str) -> None:
    _teacher, _coach, offering = await _series(api, tz=zone)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    session = await _session_of(offering)
    bid = await _book(api, dave, noah["id"], session)
    await _db.db.query("UPDATE sessions SET starts_at = $2, ends_at = $2::timestamptz + interval '1 hour' WHERE id = $1", [session, start])
    detail = await _detail(api, await on_the_phone(dave), bid)
    assert detail["confirmationTitle"].endswith(f" · {expected}")


async def test_long_name_keeps_legacy_heading(api: httpx.AsyncClient) -> None:

    assert CONFIRMATION_TITLE_MAX == 100
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    dave = await world.player("Dave Park")
    tall = await world.junior(dave, f"{'A' * 75} Park", 2016)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [tall["id"]])
    mine = await on_the_phone(dave)
    big = await _detail(api, mine, await _book(api, dave, tall["id"], await _session_of(offering, 0)))
    assert big["confirmationTitle"] is None
    assert big["headline"]["title"] == "You’re booked"
    assert big["playerName"].startswith("AAAA")
    short = await world.junior(dave, "Noah Park", 2015)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [short["id"]])
    ok = await _detail(api, mine, await _book(api, dave, short["id"], await _session_of(offering, 1)))
    assert ok["confirmationTitle"] is not None
    assert len(ok["confirmationTitle"]) <= CONFIRMATION_TITLE_MAX


@pytest.mark.parametrize(("name",), [("$& {coach} Park",), ("{when}",)])
async def test_names_stay_literal(api: httpx.AsyncClient, name: str) -> None:
    _teacher, _coach, offering = await _series(api, repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    dave = await world.player("Dave Park")
    kid = await world.junior(dave, name, 2016)
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    other = await world.junior(dave, "Zed Other", 2014)
    await _db.db.query("UPDATE players SET display_name = '$& Other' WHERE id = $1", [other["id"]])
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [other["id"]])
    detail = await _detail(api, await on_the_phone(dave), await _book(api, dave, kid["id"], await _session_of(offering, 0)))
    assert detail["confirmationTitle"].startswith(f"{name} is booked with ")


async def test_link_and_signed_out_exposure(api: httpx.AsyncClient) -> None:
    _teacher, _coach, offering = await _series(api)
    dave = await world.player("Dave Park")
    [noah] = await _people.kids(dave, ("Noah Park",))
    bid = await _book(api, dave, noah["id"], await _session_of(offering))
    link = booking_token(bid)
    visitor = await api.get(f"/v1/bookings/{bid}", params={"token": link})
    assert visitor.status_code >= 400
    assert "confirmationTitle" not in visitor.text and "Noah" not in visitor.text
    other = await world.player("Someone Else")
    mine = await on_the_phone(other)
    with_link = await api.get(f"/v1/bookings/{bid}", headers={**mine, "X-Link-Token": link})
    assert with_link.status_code == 403, with_link.text[:200]
    assert "booking_other_account" in with_link.text
    assert "confirmationTitle" not in with_link.text and "Noah" not in with_link.text
    stranger = await world.player("Sam Booker")
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [bid, stranger["userId"]])
    booker = await api.get(f"/v1/bookings/{bid}", headers={**(await on_the_phone(stranger)), "X-Link-Token": link})
    assert booker.status_code == 200, booker.text[:200]
    assert booker.json()["confirmationTitle"] is None
