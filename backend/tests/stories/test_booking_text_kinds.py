from __future__ import annotations

from uuid import uuid4

import httpx
import pytest

from app.core import db as _db
from app.domains.students.service.my_coaches import join_coach as _join
from tests import world
from tests.api.people import on_the_phone
from tests.stories import money as _money
from tests.stories import people as _people


async def _coach(methods: list[str], price: int = 9000, timing: str | None = None, card: bool = False, api: httpx.AsyncClient | None = None) -> dict:
    teacher = await _money.coach(api, card=card) if card else (await _people.coach("Alex Rivera"))[0]
    await _db.db.query("UPDATE providers SET no_show_fee_pct = 50, venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    return teacher


async def _book(api: httpx.AsyncClient, teacher: dict, person: dict, price: int, methods: list[str], timing: str | None, method: str) -> tuple[str, str, dict]:
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=price, methods=methods, **({"cardTiming": timing} if timing else {}))
    session = await _people.session_id(group["offering"]["id"])
    mine = await on_the_phone(person)
    made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": method})
    assert made.status_code == 201, made.text[:300]
    return session, made.json()["booking"]["id"], mine


async def _roster(api: httpx.AsyncClient, team: dict, session: str) -> dict:
    roster = await api.get(f"/v1/coach/sessions/{session}/roster", headers=team)
    assert roster.status_code == 200, roster.text[:300]
    assert len(roster.json()["items"]) == 1
    return roster.json()["items"][0]


async def _started(session: str) -> None:
    await _db.db.query("UPDATE sessions SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [session])


@pytest.mark.parametrize(
    ("methods", "timing", "method", "extra", "expected"),
    [
        (["card"], "after_session", "card", "saved", "still pays your $45 no-show fee"),
        (["cash", "card"], "after_session", "cash", "unpaid", "still pays your $45 no-show fee"),
        (["card"], "at_booking", "card", "paid", "you keep $45 and $45 goes back"),
        (["venmo", "card"], "after_session", "venmo", "outside", "you keep $45 and send $45 back"),
        (["cash"], None, "cash", "unpaid", "still pays your $45 no-show fee"),
        (["cash"], None, "cash", "nofee", "no no-show fee"),
    ],
)
async def test_no_show_confirm_kinds(api: httpx.AsyncClient, methods: list[str], timing: str | None, method: str, extra: str, expected: str) -> None:
    card = "card" in methods and timing is not None
    teacher = await _coach(methods, timing=timing, card=card, api=api)
    if extra == "nofee":
        await _db.db.query("UPDATE providers SET no_show_fee_pct = 0 WHERE id = $1", [teacher["providerId"]])
    maya = await world.player("Maya Chen")
    session, bid, mine = await _book(api, teacher, maya, 9000, methods, timing, method)
    team = await on_the_phone(teacher)
    if extra in ("paid", "saved"):
        await _people.pay_booking(api, bid, mine)
    elif extra == "outside":
        assert (await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
        assert (await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    await _started(session)
    assert expected in (await _roster(api, team, session))["noShowConfirm"]


@pytest.mark.parametrize(
    ("methods", "method", "extra", "expected"),
    [
        (["cash"], "cash", "unpaid", "Nothing was paid, so there’s nothing to refund."),
        (["card"], "card", "paid", "gets $93 back on their card ($90 + $3 card fee)."),
        (["venmo"], "venmo", "outside", "You’ll need to send"),
        (["venmo"], "venmo", "claim", "says $90 was sent by Venmo"),
    ],
)
async def test_remove_confirm_kinds(api: httpx.AsyncClient, methods: list[str], method: str, extra: str, expected: str) -> None:
    card = methods == ["card"]
    teacher = await _coach(methods, card=card, api=api)
    maya = await world.player("Maya Chen")
    session, bid, mine = await _book(api, teacher, maya, 9000, methods, None, method)
    team = await on_the_phone(teacher)
    if extra == "paid":
        await _people.pay_booking(api, bid, mine)
    elif extra in ("outside", "claim"):
        assert (await api.post(f"/v1/bookings/{bid}/mark-sent", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})).status_code == 200
        if extra == "outside":
            assert (await api.post(f"/v1/coach/bookings/{bid}/mark-paid", headers={**team, "Idempotency-Key": uuid4().hex}, json={})).status_code == 200
    assert expected in (await _roster(api, team, session))["removeConfirm"]


@pytest.mark.parametrize(("price", "methods", "expected"), [(0, [], "No one is booked."), (9000, ["cash"], "will be told.")])
async def test_session_cancel_confirm_kinds(api: httpx.AsyncClient, price: int, methods: list[str], expected: str) -> None:
    teacher, team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=price, methods=methods)
    session = await _people.session_id(group["offering"]["id"])
    if price:
        maya = await world.player("Maya Chen")
        assert (
            await api.post(
                "/v1/bookings", headers={**(await on_the_phone(maya)), "Idempotency-Key": uuid4().hex}, json={"sessionId": session, "method": "cash"}
            )
        ).status_code == 201
    detail = await api.get(f"/v1/coach/sessions/{session}", headers=team)
    assert detail.status_code == 200, detail.text[:300]
    assert expected in detail.json()["cancelConfirm"]


@pytest.mark.parametrize(
    ("methods", "timing", "price", "series", "check"),
    [
        (["card"], "after_session", 9000, False, "saveCard"),
        (["venmo"], None, 9000, False, "venmo"),
        ([], None, 0, False, "free"),
        (["card"], "at_booking", 6000, True, "confirmAll"),
    ],
)
async def test_invite_kinds(api: httpx.AsyncClient, methods: list[str], timing: str | None, price: int, series: bool, check: str) -> None:
    teacher = await _money.coach(api, card=True) if "card" in methods else (await _people.coach("Alex Rivera"))[0]
    await _db.db.query("UPDATE providers SET venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        priceCents=price,
        methods=methods,
        audience="juniors",
        **({"cardTiming": timing} if timing else {}),
        **({"repeatWeekdays": [0, 1, 2, 3, 4, 5, 6]} if series else {}),
    )
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 2", [group["offering"]["id"]])
    dave = await world.player("Dave Kim")
    [noah] = await _people.kids(dave, ("Noah Kim",))
    team = await on_the_phone(teacher)

    [prow] = await _db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await _join(dave, prow["code"], noah["id"])
    added = None
    for session in sessions[: 2 if series else 1]:
        added = await api.post(f"/v1/coach/sessions/{session['id']}/invites", headers={**team, "Idempotency-Key": uuid4().hex}, json={"playerId": noah["id"]})
        assert added.status_code == 201, added.text[:300]
    assert added is not None
    detail = await api.get(f"/v1/bookings/{added.json()['bookingId']}", headers=await on_the_phone(dave))
    assert detail.status_code == 200, detail.text[:300]
    invite = detail.json()["invite"]
    assert invite is not None
    if check == "saveCard":
        assert invite["saveCard"] is not None
    elif check == "free":
        assert all(o["method"] != "card" for o in invite["payOptions"])
    elif check == "confirmAll":
        assert detail.json()["confirmAll"]["count"] >= 2
    else:
        assert check in [o["method"] for o in invite["payOptions"]]


@pytest.mark.parametrize(("count", "cancel_all"), [(1, False), (3, True)])
async def test_series_cancel_kinds(api: httpx.AsyncClient, count: int, cancel_all: bool) -> None:
    teacher, _team = await _people.coach("Alex Rivera")
    group = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, methods=[], audience="juniors", repeatWeekdays=[0, 1, 2, 3, 4, 5, 6])
    sessions = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 3", [group["offering"]["id"]])
    dave = await world.player("Dave Kim")
    [noah] = await _people.kids(dave, ("Noah Kim",))
    mine = await on_the_phone(dave)
    first = None
    for session in sessions[:count]:
        made = await api.post("/v1/bookings", headers={**mine, "Idempotency-Key": uuid4().hex}, json={"sessionId": session["id"], "playerIds": [noah["id"]]})
        assert made.status_code == 201, made.text[:300]
        first = first or made.json()["booking"]["id"]
    assert first is not None
    detail = await api.get(f"/v1/bookings/{first}", headers=mine)
    assert detail.status_code == 200, detail.text[:300]
    if cancel_all:
        assert detail.json()["cancelAll"]["count"] == 3
        assert detail.json()["cancelLabel"] is not None
    else:
        assert detail.json()["cancelAll"] is None
        assert detail.json()["cancelLabel"] is None
