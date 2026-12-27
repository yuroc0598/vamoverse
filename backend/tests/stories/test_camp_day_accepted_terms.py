from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest
import pytest_asyncio

from app.core import clock, db
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_camp_whole_fee import _camp, _coach, _day_ids, _family, _in, _order_signup

PACIFIC = ZoneInfo("America/Los_Angeles")
PRICE = 15000
WEEK = timedelta(days=7)


@pytest_asyncio.fixture(autouse=True)
async def _real_clock_again() -> AsyncIterator[None]:
    yield
    clock.pin(None)


@contextmanager
def _at(moment: datetime) -> Iterator[None]:
    clock.pin(moment)
    try:
        yield
    finally:
        clock.pin(None)


def _instant(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


async def _ok(answer: httpx.Response) -> dict:
    assert answer.is_success, answer.text[:400]
    return answer.json()


async def _start(day_id: str) -> datetime:
    [day] = await db.db.query("SELECT starts_at AS at FROM event_days WHERE id = $1", [day_id])
    return day["at"]


async def _other_family(api: httpx.AsyncClient, event_id: str, option_id: str, name: str, child: str) -> dict:
    parent = await world.player(name)
    kid = await world.junior(parent, child, 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [kid["id"]])
    headers = await on_the_phone(parent)
    made = await _ok(
        await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=keyed(headers),
            json={"optionId": option_id, "playerId": kid["id"], "photoConsent": True, "method": "venmo"},
        )
    )
    return {"who": headers, "kid": kid["id"], "reg": made["registration"]["id"]}


async def _world(api: httpx.AsyncClient, *, first: int = 21, second: int = 23, late_pct: int = 50) -> dict:
    coach = await _coach(api)
    pat, noah, leo = await _family(api)
    event_id, option_id = await _camp(api, coach, first, second, late_pct=late_pct, methods=["card", "venmo"])
    noah_reg, leo_reg = await _order_signup(api, pat, event_id, option_id, noah, leo, method="venmo")
    sarah = await _other_family(api, event_id, option_id, "Sarah Patel", "Ava Patel")
    [one, two] = await _day_ids(event_id)
    at = {"coach": coach, "event": event_id, "option": option_id, "one": one, "two": two, "sarah": sarah, "first": first, "second": second}
    at["pat"] = {"who": pat, "noah": noah, "leo": leo, "noah_reg": noah_reg, "leo_reg": leo_reg}
    at["was"] = await _start(one)
    at["next"] = await _start(two)
    return at


def _path(at: dict, day: str) -> str:
    return f"/v1/host/events/{at['event']}/days/{at[day]}"


async def _wish(api: httpx.AsyncClient, at: dict, days: int, day: str = "one", start: str = "09:00", end: str = "12:00") -> dict:
    wish = {"date": _in(days), "startTime": start, "endTime": end}
    seen = await _ok(await api.post(f"{_path(at, day)}/move-preview", headers=at["coach"], json={"wish": wish}))
    return {"wish": wish, "version": seen["version"], "reasonKey": "weather"}


async def _ask(api: httpx.AsyncClient, at: dict, days: int, **more: str) -> str:
    asked = await _ok(await api.post(f"{_path(at, 'one')}/move-requests", headers=keyed(at["coach"]), json=await _wish(api, at, days, **more)))
    return asked["card"]["changeId"]


async def _move_at_once(api: httpx.AsyncClient, at: dict, days: int, **more: str) -> None:
    await _ok(await api.post(f"{_path(at, 'one')}/move-now", headers=keyed(at["coach"]), json=await _wish(api, at, days, **more)))


async def _answer(api: httpx.AsyncClient, who: dict[str, str], change: str, **choices: str) -> dict:
    card = await _ok(await api.get(f"/v1/move-requests/{change}", headers=who))
    answers = [{"playerId": player, "choice": choice} for player, choice in choices.items()]
    return (await _ok(await api.post(f"/v1/move-requests/{change}/answers", headers=keyed(who), json={"version": card["version"], "answers": answers})))["card"]


async def _move_now(api: httpx.AsyncClient, at: dict, change: str) -> None:
    card = await _ok(await api.get(f"/v1/coach/move-requests/{change}", headers=at["coach"]))
    answered = card["counts"]["accepted"] + card["counts"]["declined"]
    body = {"version": card["version"], "seenAnswered": answered}
    await _ok(await api.post(f"/v1/coach/move-requests/{change}/move-now", headers=keyed(at["coach"]), json=body))


async def _question(api: httpx.AsyncClient, at: dict, who: dict[str, str], players: list[str], day: str | None) -> dict:
    path, what = (
        ("/v1/registrations/cancel-preview", {"eventId": at["event"]}) if day is None else ("/v1/registrations/days/cancel-preview", {"dayId": at[day]})
    )
    return await _ok(await api.post(path, headers=who, json={**what, "playerIds": players}))


async def _owed(reg_id: str) -> int:
    [row] = await db.db.query(
        "SELECT COALESCE(balance_due_cents, price_cents) AS cents, payment_status AS pay FROM event_registrations WHERE id = $1", [reg_id]
    )
    return row["cents"] if row["pay"] == "due" else 0


async def _cancel(api: httpx.AsyncClient, at: dict, who: dict[str, str], player: str, reg: str, day: str | None) -> tuple[int, int]:
    asked = await _question(api, at, who, [player], day)
    before = await _owed(reg)
    path, what = ("/v1/registrations/cancel", {"eventId": at["event"]}) if day is None else ("/v1/registrations/days/cancel", {"dayId": at[day]})
    await _ok(await api.post(path, headers=keyed(who), json={**what, "playerIds": [player], "version": asked["version"], "reasonKey": "sick"}))
    [row] = asked["players"]
    off = sum(line["priceCents"] for line in row["money"]["back"]["lines"])
    assert before - await _owed(reg) == off, "the question and the bill name two amounts"
    assert row["money"]["lateFeeCents"] + off == before if day is None else True
    return row["money"]["lateFeeCents"], off


async def _terms(api: httpx.AsyncClient, at: dict, who: dict[str, str], player: str, day: str | None) -> tuple[str | None, datetime, int]:
    [row] = (await _question(api, at, who, [player], day))["players"]
    return row["money"]["freeBecause"], _instant(row["money"]["freeUntil"]), row["money"]["lateFeeCents"]


@pytest.mark.parametrize("how", ["move now", "everybody accepts"])
@pytest.mark.parametrize("days", [20, 24], ids=["earlier", "later"])
async def test_a_family_that_accepted_keeps_the_normal_terms(api: httpx.AsyncClient, database: db.Db, how: str, days: int) -> None:
    at = await _world(api)
    pat, sarah = at["pat"], at["sarah"]
    change = await _ask(api, at, days)
    card = await _answer(api, pat["who"], change, **{pat["noah"]: "yes", pat["leo"]: "yes"})
    assert card["state"] == "open"
    if how == "move now":
        await _move_now(api, at, change)
    else:
        assert (await _answer(api, sarah["who"], change, **{sarah["kid"]: "yes"}))["state"] == "applied"
    until = min(max(at["was"], await _start(at["one"])), at["next"]) - WEEK
    with _at(until - timedelta(hours=1)):
        assert await _terms(api, at, pat["who"], pat["leo"], "one") == ("rule", until, 0)
        assert await _terms(api, at, pat["who"], pat["leo"], None) == ("rule", until, 0)
    with _at(until + timedelta(hours=1)):
        assert await _terms(api, at, pat["who"], pat["leo"], "one") == (None, until, 3750)
        assert await _terms(api, at, pat["who"], pat["leo"], None) == (None, until, 7500)
        assert await _cancel(api, at, pat["who"], pat["leo"], pat["leo_reg"], "one") == (3750, 3750)
        assert await _cancel(api, at, pat["who"], pat["noah"], pat["noah_reg"], None) == (7500, 7500)
        because, _, fee = await _terms(api, at, sarah["who"], sarah["kid"], "one")
        assert (because, fee) == (("coach_moved", 0) if how == "move now" else (None, 3750))


@pytest.mark.parametrize("answer", ["nothing", "ok", "no"])
async def test_who_didnt_accept_cancels_free_until_the_start(api: httpx.AsyncClient, database: db.Db, answer: str) -> None:
    at = await _world(api)
    pat, sarah = at["pat"], at["sarah"]
    change = await _ask(api, at, 20)
    await _answer(api, pat["who"], change, **{pat["noah"]: "yes", pat["leo"]: "yes"})
    if answer == "no":
        await _answer(api, sarah["who"], change, **{sarah["kid"]: "no"})
        [row] = await db.db.query("SELECT day_ids AS days, price_cents AS price FROM event_registrations WHERE id = $1", [sarah["reg"]])
        assert (row["days"], row["price"]) == ([at["two"]], 7500)
        assert await _terms(api, at, sarah["who"], sarah["kid"], None) == ("rule", at["next"] - WEEK, 0)
        return
    await _move_now(api, at, change)
    if answer == "ok":
        card = await _ok(await api.get(f"/v1/move-requests/{change}", headers=sarah["who"]))
        body = {"version": card["version"], "playerIds": [sarah["kid"]]}
        await _ok(await api.post(f"/v1/move-requests/{change}/ok", headers=keyed(sarah["who"]), json=body))
    start = await _start(at["one"])
    with _at(start - timedelta(hours=1)):
        assert await _terms(api, at, sarah["who"], sarah["kid"], "one") == ("coach_moved", start, 0)
        [row] = (await _question(api, at, sarah["who"], [sarah["kid"]], None))["players"]
        assert [(day["movedByCoach"], line["feeCents"]) for day, line in zip(row["days"], row["feeLines"], strict=True)] == [(True, 0), (False, 3750)]
        assert await _cancel(api, at, sarah["who"], sarah["kid"], sarah["reg"], "one") == (0, 7500)


async def test_brother_and_sister_answer_differently(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    pat, sarah = at["pat"], at["sarah"]
    change = await _ask(api, at, 20)
    await _answer(api, pat["who"], change, **{pat["leo"]: "yes", pat["noah"]: "no"})
    await _answer(api, sarah["who"], change, **{sarah["kid"]: "yes"})
    assert await _owed(pat["noah_reg"]) == 7500
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert await _terms(api, at, pat["who"], pat["leo"], "one") == (None, at["was"] - WEEK, 3750)
        assert await _terms(api, at, pat["who"], pat["noah"], "two") == ("rule", at["next"] - WEEK, 0)
        both = await _question(api, at, pat["who"], [pat["leo"], pat["noah"]], "two")
        assert {p["name"]: p["money"]["lateFeeCents"] for p in both["players"]} == {"Leo Kim": 3750, "Noah Kim": 0}
        assert (both["together"]["freeBecause"], both["together"]["lateFeeCents"]) == (None, 3750)


async def test_only_one_child_of_a_family_accepted_when_it_moved(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    pat = at["pat"]
    change = await _ask(api, at, 20)
    await _answer(api, pat["who"], change, **{pat["leo"]: "yes"})
    await _move_now(api, at, change)
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert (await _terms(api, at, pat["who"], pat["leo"], "one"))[0::2] == (None, 3750)
        assert (await _terms(api, at, pat["who"], pat["noah"], "one"))[0::2] == ("coach_moved", 0)
        both = await _question(api, at, pat["who"], [pat["leo"], pat["noah"]], "one")
        assert (both["together"]["freeBecause"], both["together"]["lateFeeCents"]) == (None, 3750)
        assert {p["name"]: p["days"][0]["movedByCoach"] for p in both["players"]} == {"Leo Kim": False, "Noah Kim": True}


async def test_a_moved_day_never_makes_free_cancelling_end_sooner(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    pat = at["pat"]
    await _move_at_once(api, at, 20)
    assert await _start(at["one"]) < at["was"]
    until = at["was"] - WEEK
    with _at(until - timedelta(hours=20)):
        assert await _terms(api, at, pat["who"], pat["leo"], "two") == ("rule", until, 0)
        assert await _terms(api, at, pat["who"], pat["leo"], None) == ("rule", until, 0)
        detail = await _ok(await api.get(f"/v1/registrations/{pat['leo_reg']}", headers=pat["who"]))
        assert _instant(detail["cancelTerms"]["freeUntil"]) == until


async def test_a_day_moved_later_counts_from_its_new_time(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, first=21, second=26)
    pat = at["pat"]
    await _move_at_once(api, at, 24)
    until = await _start(at["one"]) - WEEK
    assert until == at["was"] + timedelta(days=3) - WEEK
    with _at(until - timedelta(hours=1)):
        assert await _terms(api, at, pat["who"], pat["leo"], "two") == ("rule", until, 0)
    with _at(until + timedelta(hours=1)):
        assert await _terms(api, at, pat["who"], pat["leo"], "two") == (None, until, 3750)


async def test_after_giving_up_a_moved_day_the_first_day_that_is_left_counts(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    sarah = at["sarah"]
    await _move_at_once(api, at, 20)
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert await _cancel(api, at, sarah["who"], sarah["kid"], sarah["reg"], "one") == (0, 7500)
        until = at["next"] - WEEK
        assert await _terms(api, at, sarah["who"], sarah["kid"], "two") == ("rule", until, 0)
    with _at(until + timedelta(hours=1)):
        assert await _cancel(api, at, sarah["who"], sarah["kid"], sarah["reg"], "two") == (3750, 3750)


async def test_giving_up_a_normal_first_day_never_changes_the_time(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, first=21, second=25)
    pat = at["pat"]
    until = at["was"] - WEEK
    assert await _cancel(api, at, pat["who"], pat["leo"], pat["leo_reg"], "one") == (0, 7500)
    assert await _terms(api, at, pat["who"], pat["leo"], "two") == ("rule", until, 0)
    await _move_at_once(api, at, 23)
    assert await _start(at["one"]) == at["was"] + timedelta(days=2)
    assert await _terms(api, at, pat["who"], pat["leo"], "two") == ("rule", until, 0)
    assert (await _terms(api, at, pat["who"], pat["noah"], "two"))[1] == until + timedelta(days=2)


async def test_whoever_signs_up_after_the_move_has_the_normal_terms(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    await _move_at_once(api, at, 20)
    nina = await _other_family(api, at["event"], at["option"], "Nina Shah", "Lily Shah")
    until = await _start(at["one"]) - WEEK
    with _at(until + timedelta(hours=1)):
        assert await _terms(api, at, nina["who"], nina["kid"], "one") == (None, until, 3750)
        assert (await _terms(api, at, at["sarah"]["who"], at["sarah"]["kid"], "one"))[0::2] == ("coach_moved", 0)


async def test_signing_up_between_two_moves_is_free_after_the_second(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    await _move_at_once(api, at, 20)
    nina = await _other_family(api, at["event"], at["option"], "Nina Shah", "Lily Shah")
    booked = await _start(at["one"])
    await _move_at_once(api, at, 19)
    start = await _start(at["one"])
    with _at(start - timedelta(hours=2)):
        assert await _terms(api, at, nina["who"], nina["kid"], "one") == ("coach_moved", start, 0)
    with _at(booked - WEEK - timedelta(hours=1)):
        assert await _terms(api, at, nina["who"], nina["kid"], "two") == ("rule", booked - WEEK, 0)


async def test_the_newest_move_decides_who_accepted(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    pat, sarah = at["pat"], at["sarah"]
    first = await _ask(api, at, 20)
    await _answer(api, pat["who"], first, **{pat["noah"]: "yes", pat["leo"]: "yes"})
    await _move_now(api, at, first)
    second = await _ask(api, at, 19)
    await _answer(api, sarah["who"], second, **{sarah["kid"]: "yes"})
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert (await _terms(api, at, pat["who"], pat["leo"], "one"))[0] is None
    await _move_now(api, at, second)
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert (await _terms(api, at, pat["who"], pat["leo"], "one"))[0::2] == ("coach_moved", 0)
        assert (await _terms(api, at, sarah["who"], sarah["kid"], "one"))[0::2] == (None, 3750)


async def test_a_request_that_ended_or_was_declined_changes_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api)
    pat = at["pat"]
    change = await _ask(api, at, 20)
    await _answer(api, pat["who"], change, **{pat["noah"]: "yes", pat["leo"]: "yes"})
    card = await _ok(await api.get(f"/v1/coach/move-requests/{change}", headers=at["coach"]))
    await _ok(await api.post(f"/v1/coach/move-requests/{change}/retract", headers=keyed(at["coach"]), json={"version": card["version"]}))
    assert await _terms(api, at, pat["who"], pat["leo"], "one") == ("rule", at["was"] - WEEK, 0)
    await _move_at_once(api, at, 20)
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        assert (await _terms(api, at, pat["who"], pat["leo"], "one"))[0::2] == ("coach_moved", 0)


async def test_the_request_names_the_time_after_the_move_and_the_child_as_signed_up(api: httpx.AsyncClient, database: db.Db) -> None:
    at = await _world(api, first=21, second=26)
    pat = at["pat"]
    later = await _ask(api, at, 24)
    card = await _ok(await api.get(f"/v1/move-requests/{later}", headers=pat["who"]))
    [day] = card["dates"]
    assert {one["state"] for one in day["bookings"]} == {"booked"}
    assert {_instant(one["ifMoves"]["freeCancelUntil"]) for one in day["bookings"]} == {at["was"] + timedelta(days=3) - WEEK}
    listed = await _ok(await api.get(f"/v1/coach/move-requests/{later}", headers=at["coach"]))
    await _ok(await api.post(f"/v1/coach/move-requests/{later}/retract", headers=keyed(at["coach"]), json={"version": listed["version"]}))
    earlier = await _ask(api, at, 20)
    [day] = (await _ok(await api.get(f"/v1/move-requests/{earlier}", headers=pat["who"])))["dates"]
    assert {_instant(one["ifMoves"]["freeCancelUntil"]) for one in day["bookings"]} == {at["was"] - WEEK}


@pytest.mark.parametrize("late_pct", [0, 100])
async def test_other_refund_settings_after_a_yes(api: httpx.AsyncClient, database: db.Db, late_pct: int) -> None:
    at = await _world(api, late_pct=late_pct)
    pat, sarah = at["pat"], at["sarah"]
    change = await _ask(api, at, 20)
    await _answer(api, pat["who"], change, **{pat["noah"]: "yes", pat["leo"]: "yes"})
    await _answer(api, sarah["who"], change, **{sarah["kid"]: "yes"})
    with _at(at["was"] - WEEK + timedelta(hours=1)):
        because, _, fee = await _terms(api, at, pat["who"], pat["leo"], "one")
        assert (because, fee) == ((None, 7500) if late_pct == 0 else ("no_fee", 0))
        assert await _cancel(api, at, pat["who"], pat["leo"], pat["leo_reg"], None) == ((15000, 0) if late_pct == 0 else (0, 15000))
