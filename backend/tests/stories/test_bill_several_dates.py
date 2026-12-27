from __future__ import annotations

from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.core import db
from app.shared.events_format import lesson_days_text
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed
from tests.stories.test_order_payment import _camp, _card_coach, _dave_family

ONE_WORD = {"adult": "Priya", "child": "Leo"}


async def _lessons(weeks: int, twice_a_day: bool) -> tuple[dict, list[dict]]:
    teacher = await world.coach("Alex Rivera")
    await db.db.query("UPDATE providers SET safety_status = 'verified', venmo_handle = 'alex-tennis' WHERE id = $1", [teacher["providerId"]])
    group = await world.lesson(
        teacher,
        title="Doubles Clinic",
        kind="private" if twice_a_day else "group",
        audience="all",
        capacity=1 if twice_a_day else 8,
        slots_per_day=2 if twice_a_day else 1,
        priceCents=4000,
        methods=["venmo"],
        startDate=world.in_days(6),
        repeat_weekdays=[world.weekday_in(6)],
        end_date=world.in_days(6 + 7 * (weeks - 1)),
    )
    rows = await db.db.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [group["offering"]["id"]])
    return await on_the_phone(teacher), rows


async def _reported(api: httpx.AsyncClient, mine: dict[str, str], rows: list[dict], players: list[str]) -> list[str]:
    made = await api.post(
        "/v1/bookings",
        headers={**mine, "Idempotency-Key": uuid4().hex},
        json={
            "sessionId": rows[0]["id"],
            "playerIds": players,
            "method": "venmo",
            "sent": True,
            "seenTotalCents": 4000 * len(rows) * len(players),
            "repeat": {"untilDate": rows[-1]["starts_at"].date().isoformat()},
        },
    )
    assert made.status_code == 201, made.text[:300]
    return [b["id"] for b in made.json()["bookings"]]


async def _against_the_dates(ids: list[str]) -> None:
    rows = await db.db.query("SELECT b.id FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE b.id = ANY($1) ORDER BY s.starts_at DESC, b.id", [ids])
    for position, row in enumerate(rows):
        await db.db.query("UPDATE bookings SET created_at = '2026-01-01'::timestamptz + $2 * interval '1 second' WHERE id = $1", [row["id"], position])


async def _family(api: httpx.AsyncClient, who: str) -> tuple[dict[str, str], str]:
    parent = await world.player("Priya Shah")
    mine = await on_the_phone(parent)
    if who == "adult":
        return mine, parent["playerId"]
    child = await world.junior(parent, "Leo Shah", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [child["id"]])
    return mine, child["id"]


async def _written(kind: str) -> dict[str, str]:
    rows = await db.db.query("SELECT audience, body FROM messages WHERE update_kind = $1 ORDER BY created_at", [kind])
    return {r["audience"]: r["body"] for r in rows}


async def _note(kind: str) -> tuple[str, str]:
    rows = await db.db.query("SELECT title, body FROM notifications WHERE kind = $1 ORDER BY created_at", [kind])
    return rows[-1]["title"], rows[-1]["body"]


async def _money(api: httpx.AsyncClient, who: dict[str, str]) -> dict:
    ledger = (await api.get("/v1/money/ledger", headers=who)).json()
    return [*ledger["pending"], *[r for month in ledger["completed"] for r in month["rows"]]][0]


async def _local(rows: list[dict]) -> list[dict]:
    [place] = await db.db.query(
        "SELECT DISTINCT o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)", [[r["id"] for r in rows]]
    )
    return [{**r, "starts_at": r["starts_at"].astimezone(ZoneInfo(place["timezone"]))} for r in rows]


async def _act(api: httpx.AsyncClient, who: dict[str, str], path: str, body: dict) -> None:
    key = uuid4().hex
    done = await api.post(path, headers={**who, "Idempotency-Key": key}, json=body)
    assert done.is_success, done.text[:300]
    lines = await db.db.query("SELECT count(*)::int AS n FROM messages")
    again = await api.post(path, headers={**who, "Idempotency-Key": key}, json=body)
    assert (again.status_code, await db.db.query("SELECT count(*)::int AS n FROM messages")) == (done.status_code, lines)


@pytest.mark.parametrize("who", ["adult", "child"])
async def test_a_bill_for_four_dates_names_the_player_once_and_every_date_in_order(api: httpx.AsyncClient, who: str) -> None:
    coach, rows = await _lessons(4, False)
    mine, player = await _family(api, who)
    ids = await _reported(api, mine, rows, [player])
    await _against_the_dates(ids)
    [bill] = await db.db.query("SELECT DISTINCT order_id AS id FROM bookings WHERE id = ANY($1)", [ids])
    name = ONE_WORD[who]
    days = [f"{r['starts_at']:%b} {r['starts_at'].day}" for r in await _local(rows)]
    all_days = f"{days[0]}, {days[1]}, {days[2]} and {days[3]}"
    short = f"4 days from {days[0]} to {days[3]}"
    title = "Doubles Clinic" if who == "adult" else "Leo’s Doubles Clinic"
    item = f"Doubles Clinic, {all_days}" if who == "adult" else f"Leo’s spots in Doubles Clinic, {all_days}"

    for side in (mine, coach):
        row = await _money(api, side)
        assert (row["title"], row["whenText"], row["dateText"]) == (title, short, short)
        assert abs(row["amountCents"]) == 16000
        booked = (await api.get(f"/v1/bookings/{ids[0]}", headers=side)).json()
        assert (booked["playerName"], booked["order"]["playersText"], booked["order"]["text"]) == (name, name, f"{name} · $160 ($40 each)")
    asked = next(a for a in (await _money(api, coach))["actions"] if a["key"] == "gotIt")
    assert asked["confirm"] == f"Received $160 from Priya by Venmo for {title}?"

    await _act(api, coach, "/v1/coach/money/reminders", {"orderId": bill["id"]})
    assert await _written("payment_remind") == dict.fromkeys(("coach", "others"), f"Reminder: $160 for Doubles Clinic, {all_days}")
    remind_title, remind_body = await _note("payment.reminder")
    assert remind_title == f"Payment reminder: Doubles Clinic on {all_days}"
    assert remind_body.startswith(f"{name} · $160.")

    await db.db.query("UPDATE bookings SET not_received_at = now(), sent_at = NULL, sent_method = NULL, sent_cents = NULL WHERE id = ANY($1)", [ids])
    [owed] = (await api.get("/v1/payments/to-pay", headers=mine)).json()["items"]
    assert (owed["names"], owed["playerName"], owed["whose"]) == (name, name, "" if who == "adult" else "Leo")
    await _act(api, mine, f"/v1/orders/{bill['id']}/mark-sent", {"method": "venmo"})
    assert await _note("payment.sent") == (
        f"Priya Shah says they sent $160 by Venmo for {name}",
        f"Doubles Clinic, {all_days}. Check your Venmo and mark it paid.",
    )
    assert (await _written("payment_sent"))["coach"] == f"Priya says they sent $160 by Venmo for {item}."

    await _act(api, coach, f"/v1/orders/{bill['id']}/mark-paid", {"method": "venmo"})
    assert await _written("payment_received") == {"coach": f"You got $160 from Priya for {item}.", "others": f"Alex got your $160 for {item}."}
    assert await _note("payment.received") == ("Payment received: Doubles Clinic", f"Alex got your $160 by Venmo for {name}’s Doubles Clinic.")
    for side in (mine, coach):
        row = await _money(api, side)
        assert (row["title"], row["whenText"], row["forText"]) == (title, short, f"For {short}")
        assert abs(row["amountCents"]) == 16000


async def _local(rows: list[dict]) -> list[dict]:
    zones = await db.db.query(
        "SELECT s.id, o.timezone FROM sessions s JOIN offerings o ON o.id = s.offering_id WHERE s.id = ANY($1)", [[r["id"] for r in rows]]
    )
    zone = zones[0]["timezone"]
    from zoneinfo import ZoneInfo

    return [{**r, "starts_at": r["starts_at"].astimezone(ZoneInfo(zone))} for r in rows]


async def test_two_times_a_day_are_named_and_a_single_date_stays_as_it_was(api: httpx.AsyncClient) -> None:
    coach, rows = await _lessons(2, True)
    mine, leo = await _family(api, "child")
    ids = await _reported(api, mine, rows, [leo])
    await _against_the_dates(ids)
    first, _, second, _ = await _local(rows)
    day = [f"{r['starts_at']:%b} {r['starts_at'].day} at 6 PM and 7 PM" for r in (first, second)]
    row = await _money(api, coach)
    assert (row["whenText"], row["dateText"]) == (f"{day[0]} and {day[1]}",) * 2
    [bill] = await db.db.query("SELECT DISTINCT order_id AS id FROM bookings WHERE id = ANY($1)", [ids])
    await _act(api, coach, f"/v1/orders/{bill['id']}/mark-paid", {"method": "venmo"})
    assert (await _written("payment_received"))["others"] == f"Alex got your $160 for Leo’s private lessons, {day[0]} and {day[1]}."


async def test_two_people_with_the_same_name_stay_two(api: httpx.AsyncClient) -> None:
    coach, rows = await _lessons(1, False)
    parent = await world.player("Dave Kim")
    child = await world.junior(parent, "Dave Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [child["id"]])
    placed = await world.booked(parent, rows[0]["id"], method="venmo", playerIds=[parent["playerId"], child["id"]])
    bill = placed["order"]["id"]
    assert placed["order"]["playersText"] == "Dave and Dave"
    [day] = await _local(rows)
    on = f"{day['starts_at']:%a}, {day['starts_at']:%b} {day['starts_at'].day}"
    row = await _money(api, coach)
    assert (row["title"], row["whenText"], row["amountCents"]) == ("Doubles Clinic · Dave and Dave", on, 8000)
    paid = (await api.get(f"/v1/orders/{bill}/payment", headers=coach)).json()
    assert (paid["playersText"], paid["title"]) == ("Dave and Dave", "Doubles Clinic · Dave and Dave")
    await _act(api, coach, f"/v1/orders/{bill}/mark-paid", {"method": "venmo"})
    written = await _written("payment_received")
    assert written["coach"] == f"You got $80 from Dave for Dave and Dave · Doubles Clinic, {day['starts_at']:%b} {day['starts_at'].day}."


async def _two_children(api: httpx.AsyncClient) -> tuple[dict[str, str], dict[str, str], str, list[str], str]:
    coach, rows = await _lessons(1, False)
    parent = await world.player("Dave Kim")
    children = [(await world.junior(parent, name, year))["id"] for name, year in (("Noah Kim", 2013), ("Leo Kim", 2016))]
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [children])
    placed = await world.booked(parent, rows[0]["id"], method="venmo", playerIds=children)
    lines = await db.db.query("SELECT id FROM bookings WHERE order_id = $1 ORDER BY array_position($2::text[], player_id)", [placed["order"]["id"], children])
    [day] = await _local(rows)
    return coach, await on_the_phone(parent), placed["order"]["id"], [line["id"] for line in lines], f"{day['starts_at']:%b} {day['starts_at'].day}"


async def _recorded(bill: str) -> int:
    [row] = await db.db.query(
        "SELECT COALESCE(sum(r.amount_cents), 0)::int AS cents FROM outside_receipts r JOIN bookings b ON b.id = r.booking_id WHERE b.order_id = $1", [bill]
    )
    return row["cents"]


async def _said(kind: str) -> int:
    rows = await db.db.query(
        "SELECT m.audience, split_part(m.event_key, ':', 3) AS event, r.id AS receipt"
        " FROM messages m LEFT JOIN outside_receipts r ON r.id = split_part(m.event_key, ':', 3) AND r.reverses_id IS NULL WHERE m.update_kind = $1",
        [kind],
    )
    assert len({(row["audience"], row["event"]) for row in rows}) == len(rows)
    assert kind != "payment_received" or all(row["receipt"] for row in rows)
    return len(rows)


async def _done(api: httpx.AsyncClient, who: dict[str, str]) -> int:
    months = (await api.get("/v1/money/ledger", headers=who)).json()["completed"]
    return sum(abs(row["amountCents"]) for month in months for row in month["rows"])


async def _tapped_again(api: httpx.AsyncClient, coach: dict[str, str], bill: str) -> None:
    again = await api.post(f"/v1/orders/{bill}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert again.status_code in (200, 409), again.text[:300]


REPORTED = "UPDATE bookings SET sent_at = now(), sent_method = 'venmo', sent_cents = $2 WHERE id = $1"


@pytest.mark.parametrize(
    ("before", "dollars"),
    [
        ([], 80),
        ([(0, REPORTED, [4000])], 80),
        ([(0, REPORTED, [4000]), (1, REPORTED, [4000])], 80),
        ([(1, "UPDATE bookings SET status = 'late_cancelled', balance_due_cents = $2 WHERE id = $1", [2000])], 60),
        ([(1, "UPDATE bookings SET balance_due_cents = $2 WHERE id = $1", [1500])], 55),
    ],
    ids=["no report", "one reported", "both reported", "a late fee", "a part is paid"],
)
async def test_the_chat_names_exactly_what_is_recorded_and_says_it_once(api: httpx.AsyncClient, before: list[tuple], dollars: int) -> None:
    coach, mine, bill, lines, day = await _two_children(api)
    for line, change, values in before:
        await db.db.query(change, [lines[line], *values])
    await _act(api, coach, f"/v1/orders/{bill}/mark-paid", {"method": "venmo"})
    assert await _recorded(bill) == dollars * 100
    item = f"Noah and Leo · Doubles Clinic, {day}"
    told = {"coach": f"You got ${dollars} from Dave for {item}.", "others": f"Alex got your ${dollars} for {item}."}
    assert await _written("payment_received") == told
    await _tapped_again(api, coach, bill)
    assert (await _recorded(bill), await _said("payment_received")) == (dollars * 100, 2)
    for side in (coach, mine):
        assert await _done(api, side) == dollars * 100


@pytest.mark.parametrize(("parts", "first", "rest"), [([2500], 65, 15), ([2500, 2500], 50, 30)], ids=["for a child", "for both"])
async def test_the_rest_after_a_part_was_reported_is_said_too_and_only_once(api: httpx.AsyncClient, parts: list[int], first: int, rest: int) -> None:
    coach, mine, bill, lines, _day = await _two_children(api)
    for line, cents in zip(lines, parts, strict=False):
        await db.db.query(REPORTED, [line, cents])
    for dollars, recorded, lines_said in ((first, first, 2), (rest, 80, 4)):
        await _act(api, coach, f"/v1/orders/{bill}/mark-paid", {"method": "venmo"})
        assert (await _recorded(bill), await _said("payment_received")) == (recorded * 100, lines_said)
        told = await _written("payment_received")
        assert told["coach"].startswith(f"You got ${dollars} from Dave for ") and told["others"].startswith(f"Alex got your ${dollars} for ")
    await _tapped_again(api, coach, bill)
    assert (await _recorded(bill), await _said("payment_received")) == (8000, 4)
    for side in (coach, mine):
        assert await _done(api, side) == 8000


@pytest.mark.parametrize("children", [1, 2])
async def test_every_report_and_every_payment_is_said_each_time(api: httpx.AsyncClient, children: int) -> None:
    coach, mine, bill, lines, _day = await _two_children(api)
    if children == 1:
        await db.db.query("UPDATE bookings SET order_id = NULL WHERE order_id = $1", [bill])
        lines = lines[:1]
    whole = {"bookingId": lines[0]} if children == 1 else {"orderId": bill}
    path = f"/v1/bookings/{lines[0]}" if children == 1 else f"/v1/orders/{bill}"
    paid = f"/v1/coach/bookings/{lines[0]}/mark-paid" if children == 1 else f"/v1/orders/{bill}/mark-paid"
    for said in (2, 4):
        await _act(api, mine, f"{path}/mark-sent", {"method": "venmo"})
        assert await _said("payment_sent") == said
        if said == 2:
            await _act(api, coach, "/v1/coach/money/claim-answers", {**whole, "got": False})
    for said in (2, 4):
        await _act(api, coach, paid, {"seenCents": 4000 * children})
        assert await _said("payment_received") == said
        if said == 2:
            for line in lines:
                await _act(api, coach, f"/v1/coach/bookings/{line}/undo-mark-paid", {})


async def test_a_camp_payment_is_said_again_after_an_undo(api: httpx.AsyncClient) -> None:
    coach = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    _parent, noah, _leo, dave = await _dave_family(api)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={"photoConsent": True, "method": "venmo", "entries": [{"playerId": noah["id"], "optionId": option_id}]},
    )
    assert signed.status_code == 201, signed.text[:300]
    [spot] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1", [event_id])
    for said in (2, 4):
        await _act(api, coach, f"/v1/host/registrations/{spot['id']}/mark-paid", {"method": "venmo"})
        assert await _said("payment_received") == said
        if said == 2:
            await _act(api, coach, f"/v1/host/registrations/{spot['id']}/undo-mark-paid", {})


async def test_the_rest_of_a_single_lesson_is_said_too(api: httpx.AsyncClient) -> None:
    coach, rows = await _lessons(1, False)
    placed = await world.booked(await world.player("Priya Shah"), rows[0]["id"], method="venmo")
    await db.db.query(REPORTED, [placed["booking"]["id"], 2500])
    for dollars, lines_said in ((25, 2), (15, 4)):
        [offer] = [a for a in (await _money(api, coach))["actions"] if a["key"] == "gotIt"]
        await _act(api, coach, offer["request"]["path"], offer["request"]["body"])
        assert await _said("payment_received") == lines_said
        assert (await _written("payment_received"))["coach"].startswith(f"You got ${dollars} from Priya for Doubles Clinic, ")
    assert await _done(api, coach) == 4000


async def test_got_it_as_money_offers_it_without_a_way_to_pay(api: httpx.AsyncClient) -> None:
    coach, mine, bill, _lines, day = await _two_children(api)
    await db.db.query("UPDATE bookings SET pay_method = 'cash' WHERE order_id = $1", [bill])
    [offer] = [a for a in (await _money(api, coach))["actions"] if a["key"] == "gotIt"]
    assert (offer["request"]["path"], sorted(offer["request"]["body"])) == (f"/v1/orders/{bill}/mark-paid", ["ledgerSnapshot", "seenCents"])
    await _act(api, coach, offer["request"]["path"], offer["request"]["body"])
    item = f"Noah and Leo · Doubles Clinic, {day}"
    assert await _written("payment_received") == {"coach": f"You got $80 from Dave for {item}.", "others": f"Alex got your $80 for {item}."}
    assert (await _recorded(bill), await _done(api, coach), await _done(api, mine)) == (8000, 8000, 8000)
    await _tapped_again(api, coach, bill)
    assert (await _recorded(bill), await _said("payment_received")) == (8000, 2)


async def test_a_report_of_more_than_is_open_is_refused_and_nothing_is_recorded_or_said(api: httpx.AsyncClient) -> None:
    coach, _mine, bill, lines, _day = await _two_children(api)
    await db.db.query(REPORTED, [lines[0], 4000])
    await db.db.query("UPDATE bookings SET balance_due_cents = 3000 WHERE id = $1", [lines[0]])
    refused = await api.post(f"/v1/orders/{bill}/mark-paid", headers={**coach, "Idempotency-Key": uuid4().hex}, json={"method": "venmo"})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "amount_changed")
    assert (await _recorded(bill), await _written("payment_received")) == (0, {})


@pytest.mark.parametrize(("paid_before", "dollars"), [(0, 300), (5000, 250)])
async def test_a_camp_bill_says_what_was_still_open(api: httpx.AsyncClient, paid_before: int, dollars: int) -> None:
    coach = await _card_coach(api)
    event_id, option_id = await _camp(api, coach)
    _parent, noah, leo, dave = await _dave_family(api)
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(dave),
        json={"photoConsent": True, "method": "venmo", "entries": [{"playerId": child["id"], "optionId": option_id} for child in (noah, leo)]},
    )
    assert signed.status_code == 201, signed.text[:300]
    await db.db.query("UPDATE event_registrations SET paid_external_cents = $2 WHERE player_id = $1", [leo["id"], paid_before])
    [bill] = await db.db.query("SELECT DISTINCT order_id AS id FROM event_registrations WHERE event_id = $1", [event_id])
    await _act(api, coach, f"/v1/orders/{bill['id']}/mark-paid", {"method": "venmo"})
    [recorded] = await db.db.query("SELECT sum(amount_cents)::int AS cents FROM outside_receipts")
    told = await _written("payment_received")
    assert recorded["cents"] == dollars * 100
    assert told["coach"].startswith(f"You got ${dollars} from Dave for Winter Junior Camp (Noah and Leo), ")
    assert told["others"].startswith(f"Alex got your ${dollars} for Winter Junior Camp (Noah and Leo), ")


async def test_a_child_already_paid_or_waived_isnt_in_the_sum(api: httpx.AsyncClient) -> None:
    for state in ("paid_external", "waived"):
        await db.db.query("TRUNCATE users CASCADE")
        coach, _mine, bill, lines, day = await _two_children(api)
        await db.db.query("UPDATE bookings SET payment_status = $2 WHERE id = $1", [lines[0], state])
        await _act(api, coach, f"/v1/orders/{bill}/mark-paid", {"method": "venmo"})
        told = await _written("payment_received")
        assert await _recorded(bill) == 4000
        assert told["coach"].startswith("You got $40 from Dave for Leo’s spot in Doubles Clinic, ") and told["coach"].endswith(f"{day}.")


@pytest.mark.parametrize(
    ("days", "every", "short"),
    [
        (["2026-12-16T18:00"], "Dec 16", "Dec 16"),
        (["2026-12-23T18:00", "2026-12-09T18:00", "2026-12-16T18:00"], "Dec 9, Dec 16 and Dec 23", "Dec 9, Dec 16 and Dec 23"),
        (["2026-12-16T18:00", "2026-12-09T20:00", "2026-12-23T18:00", "2026-12-09T18:00"], "Dec 9 at 6 PM and 8 PM, Dec 16 and Dec 23", None),
        (["2026-12-23T18:00", "2026-12-02T18:00", "2026-12-16T18:00", "2026-12-09T18:00"], "Dec 2, Dec 9, Dec 16 and Dec 23", "4 days from Dec 2 to Dec 23"),
        (["2026-12-29T18:00", "2026-12-30T18:00", "2026-12-28T18:00"], "Dec 28, Dec 29 and Dec 30", "Dec 28–30"),
        (["2027-01-06T18:00", "2026-12-30T18:00"], "Dec 30 and Jan 6", "Dec 30 and Jan 6"),
    ],
)
def test_the_line_of_lesson_days(days: list[str], every: str, short: str | None) -> None:
    lessons = [(datetime.fromisoformat(f"{day}:00+00:00"), False) for day in days]
    assert lesson_days_text(lessons, "UTC") == every
    assert lesson_days_text(lessons, "UTC", short=True) == (short or every)


def test_a_day_the_class_meets_twice_has_its_time_even_if_only_one_is_paid() -> None:
    lessons = [(datetime.fromisoformat("2026-12-09T18:30:00+00:00"), True), (datetime.fromisoformat("2026-12-16T18:00:00+00:00"), False)]
    assert lesson_days_text(lessons, "UTC", short=True) == "Dec 9 at 6:30 PM and Dec 16"
