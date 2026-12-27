import re

import httpx

from app.core import db
from app.domains.packages.schemas import NewPackage
from app.domains.packages.service import packages as packages_svc
from app.domains.packages.service.sell import buy_package
from app.domains.schedule.service.day_cancel import cancel_provider_day, preview_day_cancel
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import keyed


def _cents(text: str) -> int:
    whole, _, frac = text.replace("$", "").replace(",", "").partition(".")
    return int(whole) * 100 + int((frac + "00")[:2])


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict, dict[str, str]]:
    teacher = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET safety_status = 'verified', venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1",
        [teacher["providerId"]],
    )
    headers = await on_the_phone(teacher)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    return teacher, headers


async def _camp(teacher: dict, start: int, end: int, price_cents: int, methods: list[str] | None = None, refund: dict | None = None) -> dict:
    return await world.camp(
        teacher,
        methods=methods or ["card", "cash"],
        audience="juniors",
        schedule={"startDate": world.in_days(start), "endDate": world.in_days(end), "startTime": "09:00", "endTime": "12:00"},
        refund=refund or {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        options=[{"label": "Whole camp", "priceCents": price_cents}],
    )


async def _paid_signup(api: httpx.AsyncClient, event_id: str, option_id: str, headers: dict[str, str], player_id: str) -> str:
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": player_id, "photoConsent": True, "method": "card"},
    )
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    return made.json()["registration"]["id"]


async def _lesson(teacher: dict, day: int, at: str, methods: list[str] | None = None, card_timing: str | None = None) -> str:
    extra = {"cardTiming": card_timing} if card_timing else {}
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        title="Private lesson",
        priceCents=9000,
        methods=methods or ["cash"],
        audience="juniors",
        startDate=world.in_days(day),
        startTime=at,
        durationMinutes=60,
        **extra,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    return row["id"]


async def _refunded(registration_id: str | None, booking_id: str | None) -> int:
    [row] = await db.db.query(
        "SELECT COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS n FROM payments"
        " WHERE registration_id IS NOT DISTINCT FROM $1 AND booking_id IS NOT DISTINCT FROM $2",
        [registration_id, booking_id],
    )
    return row["n"]


async def test_day_question_names_camp_day_and_counts_shared_family_once(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    dave = await world.player("Dave Parent")
    dave_headers = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2016)
    noah_reg = await _paid_signup(api, event_id, option_id, dave_headers, noah["id"])
    await world.booked(dave, session_id, playerIds=[leo["id"]], method="cash")
    eve = await world.player("Eve Parent")
    mia = await world.junior(eve, "Mia Park", 2016)
    await _paid_signup(api, event_id, option_id, await on_the_phone(eve), mia["id"])
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    question = preview["question"]
    assert [(s["title"], s["startsAt"]) for s in question["sessions"]] == sorted(
        [(s["title"], s["startsAt"]) for s in question["sessions"]], key=lambda s: s[1]
    )
    assert [s["title"] for s in question["sessions"]] == ["Summer Camp day 1", "Private lesson"]
    assert (question["told"]["count"], question["told"]["unit"]) == (2, "family")
    [dave_family] = [f for f in question["families"] if f["name"].startswith("Dave")]
    assert sorted(line["way"] for line in dave_family["lines"]) == ["card", "open"]
    assert question["cardCents"] > 0
    assert preview["sessionsText"] == "Summer Camp day 1 at 9 AM and Private lesson at 5 PM"
    done = await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    assert (done["lessons"], done["campDays"], done["notified"]) == (1, 1, 2)
    assert [i["title"] for i in preview["items"]] == ["Summer Camp day 1", "Private lesson"]
    assert preview["told"] == question["told"]["count"]
    assert _cents(preview["cardRefunds"]["totalText"]) == question["cardCents"]
    assert await _refunded(noah_reg, None) > 0


async def test_day_cancel_refuses_stale_version_and_cancels_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    await _paid_signup(api, event_id, option_id, await on_the_phone(dave), noah["id"])
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    newcomer = await world.player("Newcomer Parent")
    new_kid = await world.junior(newcomer, "New Kid", 2017)
    await _paid_signup(api, event_id, option_id, await on_the_phone(newcomer), new_kid["id"])
    try:
        await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    except Exception as exc:
        assert exc.details["reason"] == "version_changed", str(exc)[:300]
    else:
        raise AssertionError("stale version was accepted")
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    late = await world.player("Late Parent")
    late_kid = await world.junior(late, "Late Kid", 2017)
    await world.booked(late, session_id, playerIds=[late_kid["id"]], method="cash")
    try:
        await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    except Exception as exc:
        assert exc.details["reason"] == "version_changed", str(exc)[:300]
    else:
        raise AssertionError("stale version was accepted")
    [session] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session_id])
    [day] = await db.db.query("SELECT status FROM event_days WHERE event_id = $1", [event_id])
    assert (session["status"], day["status"]) == ("scheduled", "scheduled")


async def test_day_cancel_refuses_without_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    await _camp(teacher, 2, 2, 9000)
    await _lesson(teacher, 2, "17:00")
    date = world.in_days(2)
    try:
        await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"reasonKey": "weather"})
    except Exception as exc:
        assert exc.details["reason"] == "version_missing", str(exc)[:300]
    else:
        raise AssertionError("cancel without version was accepted")


async def test_day_card_refunds_count_only_this_cancellation(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 3, 9000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    reg_id = await _paid_signup(api, event_id, option_id, await on_the_phone(dave), noah["id"])
    first = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(2))
    await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], world.in_days(2), None, {"version": first["version"], "reasonKey": "weather"})
    before = await _refunded(reg_id, None)
    assert before > 0
    second = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(3))
    await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], world.in_days(3), None, {"version": second["version"], "reasonKey": "weather"})
    assert _cents(second["cardRefunds"]["totalText"]) == second["question"]["cardCents"] == await _refunded(reg_id, None) - before


async def test_day_cancel_leaves_coach_own_player_booking_alone(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    await _camp(teacher, 2, 2, 9000)
    await _lesson(teacher, 2, "17:00")
    ben, _ = await _coach(api, "Ben Coach")
    ben_lesson = await world.lesson(
        ben, kind="group", capacity=8, priceCents=2500, methods=["cash"], audience="adults", startDate=world.in_days(2), startTime="10:00", durationMinutes=60
    )
    [ben_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [ben_lesson["offering"]["id"]])
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [teacher["userId"]])
    mine = await world.booked(teacher, ben_session["id"], method="cash")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    assert all("Ben" not in s["title"] for s in preview["question"]["sessions"])
    done = await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    assert (done["lessons"], done["campDays"]) == (1, 1)
    [kept] = await db.db.query("SELECT status FROM bookings WHERE id = $1", [mine["booking"]["id"]])
    [kept_session] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [ben_session["id"]])
    assert (kept["status"], kept_session["status"]) == ("confirmed", "scheduled")


async def test_day_question_counts_camp_invite_staying_for_other_days(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _coach(api)
    camp = await _camp(teacher, 2, 3, 17000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    parent = await world.player("Pat Parent")
    camper = await world.junior(parent, "Camper Kid", 2015)
    link = await world.lesson(
        teacher, kind="group", capacity=8, priceCents=500, methods=["cash"], audience="all", startDate=world.in_days(9), startTime="18:00", durationMinutes=60
    )
    [link_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [link["offering"]["id"]])
    await world.booked(parent, link_session["id"], playerIds=[camper["id"]], method="cash")
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": camper["id"]})
    assert invite.status_code == 201, invite.text[:300]
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(2))
    assert preview["question"]["invitesStay"] == 1
    done = await cancel_provider_day(
        db.db, teacher["providerId"], teacher["userId"], world.in_days(2), None, {"version": preview["version"], "reasonKey": "weather"}
    )
    assert done["campDays"] == 1
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [invite.json()["registrationId"]])
    assert row["status"] == "invited"


async def _stale_after(teacher: dict, date: str, preview: dict) -> None:
    try:
        await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    except Exception as exc:
        assert exc.details["reason"] == "version_changed", str(exc)[:300]
    else:
        raise AssertionError("stale version was accepted")


async def _day_open(event_id: str, session_id: str) -> None:
    [session] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session_id])
    [day] = await db.db.query("SELECT status FROM event_days WHERE event_id = $1 ORDER BY starts_at, id LIMIT 1", [event_id])
    assert (session["status"], day["status"]) == ("scheduled", "scheduled")


async def test_day_reported_lesson_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id = camp["event"]["id"]
    session_id = await _lesson(teacher, 2, "17:00", ["venmo", "cash"])
    dave = await world.player("Dave Parent")
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await world.booked(dave, session_id, playerIds=[leo["id"]], method="venmo")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=keyed(await on_the_phone(dave)), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_confirmed_lesson_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id = camp["event"]["id"]
    session_id = await _lesson(teacher, 2, "17:00", ["venmo", "cash"])
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Parent")
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await world.booked(dave, session_id, playerIds=[leo["id"]], method="venmo")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    paid = await api.post(f"/v1/coach/bookings/{made['booking']['id']}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_card_paid_lesson_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id = camp["event"]["id"]
    session_id = await _lesson(teacher, 2, "17:00", ["card", "cash"])
    dave = await world.player("Dave Parent")
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await world.booked(dave, session_id, playerIds=[leo["id"]], method="cash")
    headers = await on_the_phone(dave)
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    link = await api.post(f"/v1/bookings/{made['booking']['id']}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_prepaid_lesson_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id = camp["event"]["id"]
    pack = await packages_svc.add_package(
        db.db,
        teacher["providerId"],
        NewPackage.model_validate({"name": "Private pack", "credits": 4, "priceCents": 8000, "kinds": ["private"], "durationMinutes": 60}),
    )
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        title="Private lesson",
        priceCents=4000,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(2),
        startTime="17:00",
        durationMinutes=60,
        acceptsCredits=True,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = row["id"]
    buyer = await world.player("Prepaid Pat")
    buyer_phone = await on_the_phone(buyer)
    purchase = await buy_package(db.db, buyer["userId"], buyer["displayName"], pack["id"], "cash", None)
    await db.db.query("UPDATE package_purchases SET status = 'active' WHERE id = $1", [purchase["purchase"]["id"]])
    kid = await world.junior(buyer, "Prepaid Kid", 2016)
    made = await world.booked(buyer, session_id, playerIds=[kid["id"]], method="cash")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    paid = await api.post(f"/v1/bookings/{made['booking']['id']}/use-prepaid", headers=keyed(buyer_phone))
    assert paid.is_success, paid.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_sibling_late_cancel_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    await db.db.query("UPDATE providers SET cancel_window_hours = 72, late_cancel_fee_pct = 50 WHERE id = $1", [teacher["providerId"]])
    await _camp(teacher, 2, 2, 9000)
    lesson = await world.lesson(
        teacher,
        kind="group",
        capacity=4,
        title="Group class",
        priceCents=2000,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(2),
        startTime="14:00",
        durationMinutes=60,
    )
    [row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    session_id = row["id"]
    dave = await world.player("Dave Parent")
    dave_headers = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await api.post("/v1/bookings", headers=keyed(dave_headers), json={"sessionId": session_id, "playerIds": [noah["id"], leo["id"]], "method": "cash"})
    assert made.status_code == 201, made.text[:300]
    [second] = await db.db.query("SELECT id FROM bookings WHERE session_id = $1 AND player_id = $2", [session_id, leo["id"]])
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    late = await api.post(f"/v1/bookings/{second['id']}/cancel", headers=keyed(dave_headers), json={})
    assert late.is_success, late.text[:300]
    [fee] = await db.db.query("SELECT status, late_cancel_fee_pct AS pct FROM bookings WHERE id = $1", [second["id"]])
    assert (fee["status"], fee["pct"]) == ("late_cancelled", 50)
    await _stale_after(teacher, date, preview)
    [kept] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [session_id])
    assert kept["status"] == "scheduled"


async def test_day_refund_asked_on_camp_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000, refund={"fullRefundDaysBefore": 7, "lateRefundPct": 50})
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    headers = await on_the_phone(dave)
    reg_id = await _paid_signup(api, event_id, option_id, headers, noah["id"])
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    gone = await api.post(f"/v1/registrations/{reg_id}/cancel", headers=keyed(headers), json={})
    assert gone.is_success, gone.text[:300]
    assert await _refunded(reg_id, None) > 0
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_accepted_move_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id = camp["event"]["id"]
    lesson = await world.lesson(
        teacher,
        kind="private",
        capacity=1,
        title="Private lesson",
        priceCents=9000,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(2),
        startTime="17:00",
        durationMinutes=60,
        repeatWeekdays=[world.weekday_in(2)],
        endDate=world.in_days(9),
    )
    [first_id, second_id] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [lesson["offering"]["id"]])
    first_id, second_id = first_id["id"], second_id["id"]
    dave = await world.player("Dave Parent")
    leo = await world.junior(dave, "Leo Kim", 2016)
    made = await world.booked(dave, first_id, playerIds=[leo["id"]], method="cash")
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    moved = await api.post(f"/v1/bookings/{made['booking']['id']}/move", headers=keyed(await on_the_phone(dave)), json={"sessionId": second_id})
    assert moved.is_success, moved.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, first_id)
    [kept] = await db.db.query("SELECT status FROM sessions WHERE id = $1", [second_id])
    assert kept["status"] == "scheduled"


async def test_day_reported_camp_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000, ["venmo", "cash"])
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"optionId": option_id, "playerId": noah["id"], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(await on_the_phone(dave)), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_confirmed_camp_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000, ["venmo", "cash"])
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [teacher["providerId"]])
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(dave)),
        json={"optionId": option_id, "playerId": noah["id"], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    paid = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach), json={"method": "venmo"})
    assert paid.is_success, paid.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def test_day_card_paid_camp_flips_version(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, _ = await _coach(api)
    camp = await _camp(teacher, 2, 2, 9000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    session_id = await _lesson(teacher, 2, "17:00")
    dave = await world.player("Dave Parent")
    noah = await world.junior(dave, "Noah Kim", 2015)
    headers = await on_the_phone(dave)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(headers),
        json={"optionId": option_id, "playerId": noah["id"], "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    link = await api.post(f"/v1/registrations/{reg_id}/pay-balance", headers=keyed(headers))
    assert link.is_success, link.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", link.json()["checkoutUrl"]).group(1)
    done = await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})
    assert done.is_success, done.text[:300]
    await _stale_after(teacher, date, preview)
    await _day_open(event_id, session_id)


async def _notices(user_id: str) -> int:
    [row] = await db.db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1", [user_id])
    return row["n"]


async def _thread_updates(provider_id: str, user_id: str) -> int:
    [row] = await db.db.query(
        "SELECT count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE c.kind = 'direct' AND c.provider_id = $1 AND c.direct_user_id = $2 AND m.kind = 'update'",
        [provider_id, user_id],
    )
    return row["n"]


async def test_day_question_matches_database_after_confirm(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher, coach = await _coach(api)
    camp = await _camp(teacher, 2, 3, 9000)
    event_id, option_id = camp["event"]["id"], camp["options"][0]["id"]
    klass = await world.lesson(
        teacher,
        kind="group",
        capacity=1,
        title="Group class",
        priceCents=2000,
        methods=["cash"],
        audience="juniors",
        startDate=world.in_days(2),
        startTime="14:00",
        durationMinutes=60,
    )
    [klass_row] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id", [klass["offering"]["id"]])
    class_id = klass_row["id"]
    lesson_id = await _lesson(teacher, 2, "17:00")
    dave = await world.player("Dave Parent")
    dave_headers = await on_the_phone(dave)
    noah = await world.junior(dave, "Noah Kim", 2015)
    leo = await world.junior(dave, "Leo Kim", 2016)
    noah_reg = await _paid_signup(api, event_id, option_id, dave_headers, noah["id"])
    await world.booked(dave, class_id, playerIds=[leo["id"]], method="cash")
    eve = await world.player("Eve Parent")
    mia = await world.junior(eve, "Mia Park", 2016)
    mia_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(await on_the_phone(eve)),
        json={"optionId": option_id, "playerId": mia["id"], "photoConsent": True, "method": "cash"},
    )
    assert mia_made.status_code == 201, mia_made.text[:300]
    mia_reg = mia_made.json()["registration"]["id"]
    fay = await world.player("Fay Parent")
    wyatt = await world.junior(fay, "Wyatt Fay", 2017)
    await world.booked(fay, class_id, playerIds=[wyatt["id"]], method="cash")
    gus = await world.player("Gus Parent")
    sam = await world.junior(gus, "Sam Gus", 2015)
    await world.booked(gus, lesson_id, playerIds=[sam["id"]], method="cash")
    pat = await world.player("Pat Parent")
    camper = await world.junior(pat, "Camper Kid", 2015)
    link = await world.lesson(
        teacher, kind="group", capacity=8, priceCents=500, methods=["cash"], audience="all", startDate=world.in_days(9), startTime="18:00", durationMinutes=60
    )
    [link_session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [link["offering"]["id"]])
    await world.booked(pat, link_session["id"], playerIds=[camper["id"]], method="cash")
    invite = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach), json={"playerId": camper["id"]})
    assert invite.status_code == 201, invite.text[:300]
    [wyatt_booking] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [class_id, wyatt["id"]])
    assert wyatt_booking["status"] == "waitlisted"
    date = world.in_days(2)
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], date)
    question = preview["question"]
    assert question["waitlistCount"] == 1
    [mia_due] = await db.db.query("SELECT balance_due_cents AS due, price_cents AS price FROM event_registrations WHERE id = $1", [mia_reg])
    refunds_before = await _refunded(noah_reg, None)
    chats_before = {u: await _thread_updates(teacher["providerId"], u) for u in (dave["userId"], gus["userId"])}
    notices_before = {u: await _notices(u) for u in (dave["userId"], eve["userId"], gus["userId"], fay["userId"], pat["userId"])}
    done = await cancel_provider_day(db.db, teacher["providerId"], teacher["userId"], date, None, {"version": preview["version"], "reasonKey": "weather"})
    assert (done["lessons"], done["campDays"], done["notified"]) == (2, 1, 4)
    assert [s["title"] for s in question["sessions"]] == [i["title"] for i in preview["items"]]
    assert preview["told"] == 4
    assert question["told"]["count"] == 3
    assert len(question["families"]) == 3
    assert all(not f["name"].startswith("Fay") for f in question["families"])
    assert _cents(preview["cardRefunds"]["totalText"]) == question["cardCents"] == await _refunded(noah_reg, None) - refunds_before
    assert sum(_cents(d["amountText"]) for d in preview["directRefunds"]) == question["coachCents"]
    [eve_family] = [f for f in question["families"] if f["name"].startswith("Eve")]
    [mia_due_after] = await db.db.query("SELECT balance_due_cents AS due FROM event_registrations WHERE id = $1", [mia_reg])
    [bill] = [line for line in eve_family["lines"] if line["way"] == "open"]
    assert bill["amountCents"] == (mia_due["due"] or mia_due["price"]) - (mia_due_after["due"] or 0) > 0
    assert (question["invitesStay"], question["invitesClose"]) == (1, 0)
    [stay] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [invite.json()["registrationId"]])
    assert stay["status"] == "invited"
    [moved] = await db.db.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [class_id, wyatt["id"]])
    assert moved["status"] != "waitlisted"
    [camp_line] = await db.db.query(
        "SELECT count(*)::int AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id"
        " WHERE c.kind = 'event' AND c.event_id = $1 AND m.kind = 'update' AND m.update_kind = 'camp_day_cancelled'",
        [event_id],
    )
    assert camp_line["n"] >= 1
    for who, user_id in (("dave", dave["userId"]), ("gus", gus["userId"])):
        now = await _thread_updates(teacher["providerId"], user_id)
        assert now > chats_before[user_id], (who, now, chats_before[user_id])
    for who, user_id in (
        ("dave", dave["userId"]),
        ("eve", eve["userId"]),
        ("gus", gus["userId"]),
        ("fay", fay["userId"]),
        ("pat", pat["userId"]),
    ):
        now = await _notices(user_id)
        assert now > notices_before[user_id], (who, now, notices_before[user_id])


async def test_day_question_counts_booked_families_not_the_waitlist(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    lesson = await world.lesson(teacher, kind="group", capacity=14, priceCents=500, methods=["cash"], audience="all", title="Big clinic")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    for n in range(14):
        parent = await world.player(f"Booked Parent {n}")
        kid = await world.junior(parent, f"Booked Kid {n}", 2015)
        await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    for name in ("Maya Wait", "Kate Wait"):
        parent = await world.player(f"{name} Parent")
        kid = await world.junior(parent, name, 2016)
        await world.booked(parent, session["id"], playerIds=[kid["id"]], method="cash")
    [waiting] = await db.db.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND status = 'waitlisted'", [session["id"]])
    assert waiting["n"] == 2
    preview = await preview_day_cancel(teacher["providerId"], teacher["userId"], world.in_days(2))
    assert preview["question"]["told"]["count"] == 14
    assert preview["question"]["waitlistCount"] == 2
