import re
import uuid
from datetime import date, timedelta
from typing import Any

import httpx
import pytest

from app.core import clock, db
from app.domains.events.service.signup_quote import current_signup_quote
from tests import world
from tests.api.people import on_the_phone
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _card_coach(api: httpx.AsyncClient, name: str = "Alex Rivera") -> tuple[dict[str, str], str]:
    coach_headers = await onboard_coach(api, await signup(api, fresh_phone(), name), name)
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(coach_headers), json={})
    provider = re.search(r"id=(pro_[0-9a-f]+)", connected.text).group(1)
    await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    return coach_headers, provider


async def _self_player(api: httpx.AsyncClient, name: str) -> tuple[dict[str, str], str]:
    player_headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=player_headers)).json()["items"]
    return player_headers, me["id"]


async def _family_two(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    parent = await world.player("Pat Parent")
    first = await world.junior(parent, "Noah Kim", 2015)
    second = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[first["id"], second["id"]]])
    return await on_the_phone(parent), first["id"], second["id"]


async def _camp(api: httpx.AsyncClient, coach_headers: dict[str, str], start: str, end: str, price_cents: int, **extra: Any) -> tuple[str, str]:
    weekdays = extra.get("weekdays")
    body: dict[str, object] = {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Winter Junior Camp",
        "audience": "all",
        "capacity": extra.get("capacity", 20),
        "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
        "methods": extra.get("methods") or ["card"],
        "options": extra.get("options") or [{"label": "Whole camp", "priceCents": price_cents}],
    }
    if weekdays is not None:
        body["schedule"] = {**body["schedule"], "weekdays": weekdays}  # type: ignore[dict-item]
    created = await api.post("/v1/host/events", headers=keyed(coach_headers), json=body)
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    return event_id, created.json()["options"][0]["id"]


async def _day_ids(event_id: str) -> list[str]:
    rows = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at, id", [event_id])
    return [row["id"] for row in rows]


async def _pay_order(api: httpx.AsyncClient, made: httpx.Response) -> None:
    assert made.status_code == 201, made.text[:300]
    payment = re.search(r"id=(pay_[0-9a-f]+)", made.json()["checkoutUrl"]).group(1)
    await api.post("/api/dev/simulate", json={"action": "checkout", "id": payment})


def _in(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _weekday(days: int) -> int:
    return (date.today() + timedelta(days=days)).isoweekday() % 7


async def _connect(api: httpx.AsyncClient, coach_headers: dict[str, str], camper_headers: dict[str, str], camper_id: str) -> None:
    lesson = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Clinic",
            "audience": "all",
            "capacity": 8,
            "priceCents": 500,
            "methods": ["cash"],
            "startDate": _in(2),
            "startTime": "18:00",
            "durationMinutes": 60,
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert lesson.is_success, lesson.text[:300]
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson.json()["offering"]["id"]])
    made = await api.post(
        "/v1/bookings",
        headers={**camper_headers, "Idempotency-Key": uuid.uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [camper_id], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]


async def _paid_two_kid_camp(api: httpx.AsyncClient) -> tuple[dict, str, str, str, str, str, dict, dict]:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)])
    [first_day, second_day] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah, leo] = made.json()["registrations"]
    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first_day}/remove", headers=keyed(coach_headers), json={"reasonKey": "sick"})
    assert removed.status_code == 200, removed.text[:300]
    return coach_headers, event_id, option_id, second_day, noah["id"], leo["id"], parent, {"noah": noah_id, "leo": leo_id}


async def test_281_bulk_day_cancel_quote_and_confirm(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, day, noah_reg, leo_reg, parent, kids = await _paid_two_kid_camp(api)
    first = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})
    assert first.is_success, first.text[:300]
    quote = first.json()
    again = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})
    assert again.json()["version"] == quote["version"]
    assert [p["name"] for p in quote["players"]] == ["Leo Kim", "Noah Kim"]
    by_name = {p["name"]: p for p in quote["players"]}
    assert (by_name["Noah Kim"]["money"]["back"]["totalCents"], by_name["Leo Kim"]["money"]["back"]["totalCents"]) == (7731, 3750)
    assert quote["together"]["back"]["totalCents"] == 11481
    assert (by_name["Noah Kim"]["money"]["paidCents"], by_name["Leo Kim"]["money"]["paidCents"]) == (7731, 7734)
    assert (by_name["Noah Kim"]["money"]["cardFeeKeptCents"], by_name["Leo Kim"]["money"]["cardFeeKeptCents"]) == (0, 234)
    assert quote["together"]["paidCents"] == 15465
    assert quote["together"]["cardFeeKeptCents"] == 234
    assert all(p["isSelf"] is False for p in quote["players"])
    assert {p["registrationId"] for p in quote["players"]} == {noah_reg, leo_reg}
    assert quote["players"][0]["money"]["windowHours"] == 7 * 24
    assert quote["players"][0]["money"]["feePercent"] == 50

    one = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day, "playerIds": [kids["leo"]]})
    assert one.is_success, one.text[:300]
    assert ([p["name"] for p in one.json()["players"]], one.json()["together"]) == (["Leo Kim"], None)

    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day, "version": quote["version"], "reasonKey": "work_school"})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["togetherRefundedCents"] == 11481
    assert sorted(r["refundedCents"] for r in done.json()["results"]) == [3750, 7731]
    rows = await db.db.query(
        "SELECT registration_id AS id, COALESCE(sum(refund_requested_cents + fee_refund_requested_cents), 0)::int AS back "
        "FROM payments WHERE registration_id = ANY($1) GROUP BY registration_id",
        [[noah_reg, leo_reg]],
    )
    assert sorted(r["back"] for r in rows) == [3750, 7731 + 7731]


async def test_bulk_cancel_needs_a_reason_for_two(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, day, _noah_reg, _leo_reg, parent, _kids = await _paid_two_kid_camp(api)
    quote = (await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})).json()
    refused = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day, "version": quote["version"]})
    assert refused.status_code == 422, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "reason_required"
    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day, "version": quote["version"], "reasonKey": "sick"})
    assert done.status_code == 200, done.text[:300]


async def test_bulk_confirm_with_a_stale_version_gets_the_fresh_quote(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, day, noah_reg, _leo_reg, parent, _kids = await _paid_two_kid_camp(api)
    quote = (await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})).json()
    single = await api.post(f"/v1/registrations/{noah_reg}/days/{day}/cancel", headers=keyed(parent))
    assert single.is_success, single.text[:300]
    stale = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day, "version": quote["version"], "reasonKey": "sick"})
    assert stale.status_code == 409, stale.text[:300]
    details = stale.json()["error"]["details"]
    assert details["reason"] == "version_changed"
    assert [p["name"] for p in details["cancelQuote"]["players"]] == ["Leo Kim"]
    retry = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": day, "version": details["cancelQuote"]["version"], "reasonKey": "sick"},
    )
    assert retry.status_code == 200, retry.text[:300]
    assert retry.json()["togetherRefundedCents"] == 3750


async def test_single_day_cancel_carries_and_checks_the_quote(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, day, noah_reg, leo_reg, parent, _kids = await _paid_two_kid_camp(api)
    preview = await api.get(f"/v1/registrations/{leo_reg}/days/{day}/cancel-preview", headers=parent)
    assert preview.is_success, preview.text[:300]
    assert preview.json()["cancelQuote"]["players"][0]["money"]["back"]["totalCents"] == 3750
    assert preview.json()["cancelQuote"]["together"] is None
    done = await api.post(f"/v1/registrations/{leo_reg}/days/{day}/cancel", headers=keyed(parent), json={"version": preview.json()["cancelQuote"]["version"]})
    assert done.status_code == 200, done.text[:300]
    assert done.json()["refundedCents"] == 3750

    preview_noah = await api.get(f"/v1/registrations/{noah_reg}/days/{day}/cancel-preview", headers=parent)
    assert preview_noah.json()["cancelQuote"]["players"][0]["money"]["back"]["totalCents"] == 7731

    coach2, _ = await _card_coach(api, "Robin Coach")
    camp_id, camp_option = await _camp(api, coach2, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    [only_day, _other_day] = await _day_ids(camp_id)
    parent2, solo_id, _ = await _family_two(api)
    made = await api.post(
        f"/v1/events/{camp_id}/registrations",
        headers=keyed(parent2),
        json={"optionId": camp_option, "playerId": solo_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    solo_reg = made.json()["registration"]["id"]
    preview_solo = await api.get(f"/v1/registrations/{solo_reg}/days/{only_day}/cancel-preview", headers=parent2)
    version = preview_solo.json()["cancelQuote"]["version"]
    killed = await api.post(f"/v1/host/events/{camp_id}/days/{only_day}/cancel", headers=keyed(coach2), json={"reason": "Storm"})
    assert killed.status_code == 200, killed.text[:300]
    stale = await api.post(f"/v1/registrations/{solo_reg}/days/{only_day}/cancel", headers=keyed(parent2), json={"version": version})
    assert stale.status_code == 409, stale.text[:300]
    assert stale.json()["error"]["details"]["reason"] == "day_cancelled"


async def test_decline_checks_the_version(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    [first_day, _second_day] = await _day_ids(event_id)
    camper_headers, camper_id = await _self_player(api, "Kim Camper")
    await _connect(api, coach_headers, camper_headers, camper_id)
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": camper_id})
    assert invited.status_code == 201, invited.text[:300]
    [row] = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [event_id, camper_id])
    preview = await api.get(f"/v1/registrations/{row['id']}/decline-preview", headers=camper_headers)
    assert preview.is_success, preview.text[:300]
    assert len(preview.json()["days"]) == 2
    version = preview.json()["version"]
    killed = await api.post(f"/v1/host/events/{event_id}/days/{first_day}/cancel", headers=keyed(coach_headers), json={"reason": "Storm"})
    assert killed.status_code == 200, killed.text[:300]
    stale = await api.post(f"/v1/registrations/{row['id']}/decline", headers=keyed(camper_headers), json={"version": version})
    assert stale.status_code == 409, stale.text[:300]
    details = stale.json()["error"]["details"]
    assert details["reason"] == "version_changed"
    assert len(details["declinePreview"]["days"]) == 1
    retry = await api.post(f"/v1/registrations/{row['id']}/decline", headers=keyed(camper_headers), json={"version": details["declinePreview"]["version"]})
    assert retry.status_code == 200, retry.text[:300]


async def test_detail_shows_cancel_quote_self_and_waitlist(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, event_id, option_id, _day, noah_reg, _leo_reg, parent, _kids = await _paid_two_kid_camp(api)
    detail = await api.get(f"/v1/registrations/{noah_reg}", headers=parent)
    assert detail.is_success, detail.text[:300]
    quote = detail.json()["cancelQuote"]
    assert [p["name"] for p in quote["players"]] == ["Leo Kim", "Noah Kim"]
    by_name = {p["name"]: p for p in quote["players"]}
    assert (by_name["Noah Kim"]["money"]["back"]["totalCents"], by_name["Leo Kim"]["money"]["back"]["totalCents"]) == (7731, 7500)
    assert by_name["Noah Kim"]["money"]["freeBecause"] == "rule"
    assert by_name["Leo Kim"]["money"]["freeBecause"] is None
    assert quote["together"]["back"]["totalCents"] == 15231
    assert quote["together"]["lateFeeCents"] == 7500
    assert quote["together"]["cardFeeKeptCents"] == 465
    assert detail.json()["waitlistPosition"] is None
    assert detail.json()["waitlistCount"] == 0

    me_headers, me_id = await _self_player(api, "Sam Solo")
    mine = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(me_headers),
        json={"optionId": option_id, "playerId": me_id, "photoConsent": True, "method": "card"},
    )
    assert mine.status_code == 201, mine.text[:300]
    self_detail = await api.get(f"/v1/registrations/{mine.json()['registration']['id']}", headers=me_headers)
    [row] = self_detail.json()["cancelQuote"]["players"]
    assert row["isSelf"] is True

    tiny_coach, _ = await _card_coach(api, "Tiny Coach")
    tiny_id, tiny_option = await _camp(api, tiny_coach, _in(20), _in(21), 5000, capacity=1, methods=["card", "cash"])
    parent2, first_id, second_id = await _family_two(api)
    one = await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers=keyed(parent2),
        json={"optionId": tiny_option, "playerId": first_id, "photoConsent": True, "method": "cash"},
    )
    two = await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers=keyed(parent2),
        json={"optionId": tiny_option, "playerId": second_id, "photoConsent": True, "method": "cash"},
    )
    assert (one.json()["registration"]["status"], two.json()["registration"]["status"]) == ("confirmed", "waitlisted")
    waiting = await api.get(f"/v1/registrations/{two.json()['registration']['id']}", headers=parent2)
    assert (waiting.json()["waitlistPosition"], waiting.json()["waitlistCount"]) == (1, 1)
    assert waiting.json()["cancelQuote"] is None


async def test_signup_is_bound_to_the_quote(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    parent, noah_id, leo_id = await _family_two(api)
    quoted = await api.post(f"/v1/events/{event_id}/options/{option_id}/quote", headers=parent, json={"playerIds": [noah_id, leo_id]})
    assert quoted.is_success, quoted.text[:300]
    assert quoted.json()["option"]["priceCents"] == 15000
    version = quoted.json()["version"]
    edited = await api.patch(
        f"/v1/host/events/{event_id}", headers=keyed(coach_headers), json={"options": [{"id": option_id, "label": "Whole camp", "priceCents": 16000}]}
    )
    assert edited.is_success, edited.text[:300]
    stale = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}],
            "photoConsent": True,
            "method": "card",
            "version": version,
        },
    )
    assert stale.status_code == 409, stale.text[:400]
    assert stale.json()["error"]["details"]["reason"] == "version_changed"
    [only] = stale.json()["error"]["details"]["quotes"]
    assert only["option"]["priceCents"] == 16000
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}],
            "photoConsent": True,
            "method": "card",
            "version": only["version"],
        },
    )
    assert made.status_code == 201, made.text[:400]
    assert made.json()["order"]["totalCents"] == 32987

    old_app = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    assert old_app.status_code in (200, 201), old_app.text[:300]


async def test_payments_signup_quote_shape(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, _day, _noah_reg, leo_reg, _parent, kids = await _paid_two_kid_camp(api)
    quote = await current_signup_quote(db.db, leo_reg)
    assert quote is not None
    assert (quote["registrationId"], quote["status"], quote["priceCents"], quote["amountCents"]) == (leo_reg, "confirmed", 15000, 0)
    assert (quote["fullDaysBefore"], quote["latePct"]) == (7, 50)
    assert quote["freeUntil"] is not None
    assert len(quote["days"]) == 2
    assert quote["children"] == [{"playerId": kids["leo"], "name": "Leo Kim"}]
    assert quote["version"]
    assert await current_signup_quote(db.db, "reg_missing") is None


async def test_order_signup_checks_each_entry_version(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    created = await api.post(
        "/v1/host/events",
        headers=keyed(coach_headers),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Two Week Camp",
            "audience": "all",
            "capacity": 20,
            "schedule": {"startDate": _in(9), "endDate": _in(12), "startTime": "09:00", "endTime": "12:00", "weekdays": [_weekday(9), _weekday(12)]},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 50},
            "methods": ["card"],
            "options": [{"label": "Week 1", "priceCents": 15000}, {"label": "Week 2", "priceCents": 16000}],
        },
    )
    assert created.status_code == 201, created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=keyed(coach_headers))
    assert published.is_success, published.text[:200]
    opts = await db.db.query("SELECT id FROM event_options WHERE event_id = $1 ORDER BY label", [event_id])
    [week1, week2] = [o["id"] for o in opts]
    parent, noah_id, leo_id = await _family_two(api)
    q1 = (await api.post(f"/v1/events/{event_id}/options/{week1}/quote", headers=parent, json={"playerIds": [noah_id]})).json()
    q2 = (await api.post(f"/v1/events/{event_id}/options/{week2}/quote", headers=parent, json={"playerIds": [leo_id]})).json()
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={
            "entries": [
                {"playerId": noah_id, "optionId": week1, "version": q1["version"]},
                {"playerId": leo_id, "optionId": week2, "version": q2["version"]},
            ],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert made.status_code == 201, made.text[:400]

    parent2, jun1, jun2 = await _family_two(api)
    r1 = (await api.post(f"/v1/events/{event_id}/options/{week1}/quote", headers=parent2, json={"playerIds": [jun1]})).json()
    r2 = (await api.post(f"/v1/events/{event_id}/options/{week2}/quote", headers=parent2, json={"playerIds": [jun2]})).json()
    edited = await api.patch(
        f"/v1/host/events/{event_id}",
        headers=keyed(coach_headers),
        json={"options": [{"id": week1, "label": "Week 1", "priceCents": 15000}, {"id": week2, "label": "Week 2", "priceCents": 17000}]},
    )
    assert edited.is_success, edited.text[:300]
    stale = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent2),
        json={
            "entries": [
                {"playerId": jun1, "optionId": week1, "version": r1["version"]},
                {"playerId": jun2, "optionId": week2, "version": r2["version"]},
            ],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert stale.status_code == 409, stale.text[:400]
    assert stale.json()["error"]["details"]["reason"] == "version_changed"
    fresh = {q["option"]["id"]: q for q in stale.json()["error"]["details"]["quotes"]}
    assert (fresh[week1]["option"]["priceCents"], fresh[week2]["option"]["priceCents"]) == (15000, 17000)
    rows = await db.db.query("SELECT id FROM event_registrations WHERE event_id = $1 AND player_id = ANY($2)", [event_id, [jun1, jun2]])
    assert rows == []
    retry = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent2),
        json={
            "entries": [
                {"playerId": jun1, "optionId": week1, "version": fresh[week1]["version"]},
                {"playerId": jun2, "optionId": week2, "version": fresh[week2]["version"]},
            ],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert retry.status_code == 201, retry.text[:400]


async def test_bulk_day_cancel_names_children_who_are_not_booked(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)])
    [day, _other] = await _day_ids(event_id)
    parent = await world.player("Pat Parent")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    maxj = await world.junior(parent, "Max Kim", 2017)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = ANY($1)", [[noah["id"], leo["id"], maxj["id"]]])
    phone = await on_the_phone(parent)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(phone),
        json={
            "entries": [{"playerId": noah["id"], "optionId": option_id}, {"playerId": leo["id"], "optionId": option_id}],
            "photoConsent": True,
            "method": "card",
        },
    )
    assert made.status_code == 201, made.text[:300]
    await _connect(api, coach_headers, phone, noah["id"])
    invited = await api.post(f"/v1/host/events/{event_id}/options/{option_id}/invites", headers=keyed(coach_headers), json={"playerId": maxj["id"]})
    assert invited.status_code == 201, invited.text[:300]
    refused = await api.post("/v1/registrations/days/cancel-preview", headers=phone, json={"dayId": day, "playerIds": [noah["id"], maxj["id"]]})
    assert refused.status_code == 409, refused.text[:300]
    assert refused.json()["error"]["details"]["reason"] == "not_booked"
    assert refused.json()["error"]["details"]["playerId"] == maxj["id"]
    assert "Max Kim isn’t booked for this day." in refused.json()["error"]["message"]

    tiny_coach, _ = await _card_coach(api, "Tiny Coach")
    tiny_id, tiny_option = await _camp(api, tiny_coach, _in(20), _in(21), 5000, capacity=1, methods=["card", "cash"])
    parent2, first_id, second_id = await _family_two(api)
    await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers=keyed(parent2),
        json={"optionId": tiny_option, "playerId": first_id, "photoConsent": True, "method": "cash"},
    )
    await api.post(
        f"/v1/events/{tiny_id}/registrations",
        headers=keyed(parent2),
        json={"optionId": tiny_option, "playerId": second_id, "photoConsent": True, "method": "cash"},
    )
    [tiny_day, _tiny_other] = await _day_ids(tiny_id)
    waiting = await api.post("/v1/registrations/days/cancel-preview", headers=parent2, json={"dayId": tiny_day, "playerIds": [first_id, second_id]})
    assert waiting.status_code == 409, waiting.text[:300]
    assert waiting.json()["error"]["details"]["reason"] == "not_booked"


async def test_a_question_that_is_open_when_free_cancelling_ends_asks_again(api: httpx.AsyncClient, database: db.Db, monkeypatch: pytest.MonkeyPatch) -> None:
    coach, _ = await _card_coach(api, "Robin Coach")
    camp_id, camp_option = await _camp(api, coach, _in(9), _in(12), 15000, weekdays=[_weekday(9), _weekday(12)], methods=["cash"])
    [first_day, _] = await _day_ids(camp_id)
    parent, solo_id, _ = await _family_two(api)
    made = await api.post(
        f"/v1/events/{camp_id}/registrations",
        headers=keyed(parent),
        json={"optionId": camp_option, "playerId": solo_id, "photoConsent": True, "method": "cash"},
    )
    assert made.status_code == 201, made.text[:300]
    reg = made.json()["registration"]["id"]
    seen = (await api.get(f"/v1/registrations/{reg}/days/{first_day}/cancel-preview", headers=parent)).json()["cancelQuote"]
    again = (await api.get(f"/v1/registrations/{reg}/days/{first_day}/cancel-preview", headers=parent)).json()["cancelQuote"]
    assert seen["version"] == again["version"]
    later = clock.business_now() + timedelta(days=5)
    monkeypatch.setattr(clock, "business_now", lambda: later)
    refused = await api.post(f"/v1/registrations/{reg}/days/{first_day}/cancel", headers=keyed(parent), json={"version": seen["version"]})
    assert refused.status_code == 409, refused.text[:300]
    fresh = refused.json()["error"]["details"]["cancelQuote"]
    assert fresh["version"] != seen["version"]
    [row] = await db.db.query("SELECT status, day_ids FROM event_registrations WHERE id = $1", [reg])
    assert row["status"] == "confirmed"
    assert row["day_ids"] is None or first_day in row["day_ids"]


async def test_day_cancel_with_full_bill_claim_returns_only_the_day_share(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET zelle_contact = 'coach@example.com' WHERE id = $1", [provider])
    weekdays = [_weekday(9) % 7, _weekday(10) % 7, _weekday(11) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(11), 27000, weekdays=weekdays, methods=["zelle"])
    [first, _second, _third] = await _day_ids(event_id)
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "zelle"},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    sent = await api.post(f"/v1/registrations/{reg_id}/mark-sent", headers=keyed(parent), json={"method": "zelle"})
    assert sent.is_success, sent.text[:300]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first})
    assert preview.is_success, preview.text[:300]
    [player] = preview.json()["players"]
    ways = {line["way"]: line["priceCents"] for line in player["money"]["back"]["lines"]}
    assert ways == {"if_arrived": 9000}, "the report covers the whole bill, so nothing comes off it as well"
    assert (player["money"]["reportedCents"], player["money"]["remainingBillCents"]) == (27000, None)
    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": first, "version": preview.json()["version"]})
    assert done.is_success, done.text[:300]
    [row] = await db.db.query("SELECT sent_back_cents AS back, sent_cents AS sent FROM event_registrations WHERE id = $1", [reg_id])
    assert (row["sent"], row["back"]) == (27000, 9000)


async def test_venmo_paid_day_cancel_counts_outside_money(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    weekdays = [_weekday(5) % 7, _weekday(8) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=weekdays, methods=["venmo"])
    [first_day, second_day] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    [noah, _leo] = made.json()["registrations"]
    for child in (noah, _leo):
        got_it = await api.post(f"/v1/host/registrations/{child['id']}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
        assert got_it.is_success, got_it.text[:300]
    removed = await api.post(f"/v1/host/registrations/{noah['id']}/days/{first_day}/remove", headers=keyed(coach_headers), json={"reasonKey": "sick"})
    assert removed.is_success, removed.text[:300]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second_day})
    assert preview.is_success, preview.text[:300]
    by_name = {p["name"]: p for p in preview.json()["players"]}
    noah_money, leo_money = by_name["Noah Kim"]["money"], by_name["Leo Kim"]["money"]
    assert (noah_money["paidCents"], noah_money["lateFeeCents"], noah_money["back"]["totalCents"]) == (7500, 0, 7500)
    assert {(line["way"], line["method"]) for line in noah_money["back"]["lines"]} == {("coach_sends", "venmo")}
    assert (leo_money["paidCents"], leo_money["lateFeeCents"], leo_money["back"]["totalCents"]) == (7500, 3750, 3750)
    assert {(line["way"], line["method"]) for line in leo_money["back"]["lines"]} == {("coach_sends", "venmo")}


async def _outside_paid_camp(api: httpx.AsyncClient, method: str, start: int, end: int, price_cents: int = 15000) -> tuple[dict, dict, str, str, str, str]:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo', zelle_contact = 'coach@example.com' WHERE id = $1", [provider])
    weekdays = [_weekday(start) % 7, _weekday(end) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(start), _in(end), price_cents, weekdays=weekdays, methods=[method])
    parent, noah_id, _leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": method},
    )
    assert made.status_code == 201, made.text[:300]
    reg_id = made.json()["registration"]["id"]
    got_it = await api.post(f"/v1/host/registrations/{reg_id}/mark-paid", headers=keyed(coach_headers), json={"method": method})
    assert got_it.is_success, got_it.text[:300]
    return coach_headers, parent, event_id, option_id, reg_id, noah_id


async def test_whole_signup_outside_money_free_and_late(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, parent, _event, _option, reg_id, _kid = await _outside_paid_camp(api, "zelle", 9, 12)
    detail = await api.get(f"/v1/registrations/{reg_id}", headers=parent)
    assert detail.is_success, detail.text[:200]
    free_money = detail.json()["cancelQuote"]["players"][0]["money"]
    assert (free_money["paidCents"], free_money["lateFeeCents"], free_money["back"]["totalCents"]) == (15000, 0, 15000)
    assert {(line["way"], line["method"]) for line in free_money["back"]["lines"]} == {("coach_sends", "zelle")}

    _coach2, parent2, _event2, _option2, reg_id2, _kid2 = await _outside_paid_camp(api, "zelle", 2, 5)
    detail2 = await api.get(f"/v1/registrations/{reg_id2}", headers=parent2)
    late_money = detail2.json()["cancelQuote"]["players"][0]["money"]
    assert (late_money["paidCents"], late_money["lateFeeCents"], late_money["back"]["totalCents"]) == (15000, 7500, 7500)
    assert {(line["way"], line["method"]) for line in late_money["back"]["lines"]} == {("coach_sends", "zelle")}


async def test_cash_day_and_reported_claim_day(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, parent, event_id, _option, _reg, noah_id = await _outside_paid_camp(api, "cash", 5, 8)
    [first, _second] = await _day_ids(event_id)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first, "playerIds": [noah_id]})
    assert preview.is_success, preview.text[:300]
    [player] = preview.json()["players"]
    assert (player["money"]["paidCents"], player["money"]["lateFeeCents"], player["money"]["back"]["totalCents"]) == (7500, 3750, 3750)
    assert {(line["way"], line["method"]) for line in player["money"]["back"]["lines"]} == {("coach_sends", "cash")}

    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    weekdays = [_weekday(9) % 7, _weekday(12) % 7]
    event_id2, option_id2 = await _camp(api, coach_headers, _in(9), _in(12), 30000, weekdays=weekdays, methods=["venmo"])
    [first2, _second2] = await _day_ids(event_id2)
    parent2, noah2, _leo2 = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id2}/registrations",
        headers=keyed(parent2),
        json={"optionId": option_id2, "playerId": noah2, "photoConsent": True, "method": "venmo"},
    )
    reg2 = made.json()["registration"]["id"]
    sent = await api.post(f"/v1/registrations/{reg2}/mark-sent", headers=keyed(parent2), json={"method": "venmo"})
    assert sent.is_success, sent.text[:300]
    preview2 = await api.post("/v1/registrations/days/cancel-preview", headers=parent2, json={"dayId": first2, "playerIds": [noah2]})
    assert preview2.is_success, preview2.text[:300]
    [player2] = preview2.json()["players"]
    ways = {line["way"]: line["priceCents"] for line in player2["money"]["back"]["lines"]}
    assert player2["money"]["paidCents"] == 0
    assert ways == {"if_arrived": 15000}


async def test_mixed_card_and_outside_back_lines(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    weekdays = [_weekday(9) % 7, _weekday(12) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=weekdays, methods=["card", "venmo"])
    [first, _second] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    venmo_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": noah_id, "photoConsent": True, "method": "venmo"},
    )
    assert venmo_made.status_code == 201, venmo_made.text[:300]
    noah_reg = venmo_made.json()["registration"]["id"]
    got_it = await api.post(f"/v1/host/registrations/{noah_reg}/mark-paid", headers=keyed(coach_headers), json={"method": "venmo"})
    assert got_it.is_success, got_it.text[:300]
    card_made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"optionId": option_id, "playerId": leo_id, "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, card_made)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first})
    assert preview.is_success, preview.text[:300]
    by_name = {p["name"]: p for p in preview.json()["players"]}
    noah_money, leo_money = by_name["Noah Kim"]["money"], by_name["Leo Kim"]["money"]
    assert {(line["way"], line["method"]) for line in noah_money["back"]["lines"]} == {("coach_sends", "venmo")}
    assert noah_money["back"]["totalCents"] == 7500
    assert {(line["way"], line["method"]) for line in leo_money["back"]["lines"]} == {("card", None)}
    assert preview.json()["together"]["back"]["totalCents"] == 7500 + leo_money["back"]["totalCents"]
    assert preview.json()["together"]["paidCents"] == 15239


async def test_bulk_whole_cancel_quote_and_confirm(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    weekdays = [_weekday(9) % 7, _weekday(12) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=weekdays)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah, leo] = made.json()["registrations"]
    preview = await api.post("/v1/registrations/cancel-preview", headers=parent, json={"eventId": event_id})
    assert preview.is_success, preview.text[:300]
    quote = preview.json()
    assert [p["name"] for p in quote["players"]] == ["Leo Kim", "Noah Kim"]
    assert quote["together"]["back"]["totalCents"] == sum(p["money"]["back"]["totalCents"] for p in quote["players"])
    assert quote["together"]["back"]["totalCents"] == 30927
    assert quote["together"]["paidCents"] == 30000

    refused = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "version": quote["version"]})
    assert refused.status_code == 422, refused.text[:300]

    done = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "version": quote["version"], "reasonKey": "sick"})
    assert done.is_success, done.text[:300]
    assert done.json()["togetherRefundedCents"] == quote["together"]["back"]["totalCents"]
    rows = await db.db.query("SELECT status FROM event_registrations WHERE id = ANY($1)", [[noah["id"], leo["id"]]])
    assert [r["status"] for r in rows] == ["cancelled", "cancelled"]


async def test_bulk_whole_cancel_is_all_or_nothing(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    weekdays = [_weekday(9) % 7, _weekday(12) % 7]
    event_id, option_id = await _camp(api, coach_headers, _in(9), _in(12), 15000, weekdays=weekdays)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah, leo] = made.json()["registrations"]
    preview = await api.post("/v1/registrations/cancel-preview", headers=parent, json={"eventId": event_id})
    version = preview.json()["version"]
    single = await api.post(f"/v1/registrations/{noah['id']}/cancel", headers=keyed(parent), json={})
    assert single.is_success, single.text[:300]
    stale = await api.post("/v1/registrations/cancel", headers=keyed(parent), json={"eventId": event_id, "version": version, "reasonKey": "sick"})
    assert stale.status_code == 409, stale.text[:300]
    assert stale.json()["error"]["details"]["cancelQuote"]["version"] != version
    [row] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [leo["id"]])
    assert row["status"] == "confirmed"


async def test_dayless_signup_leaves_roster_and_counts(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers, _ = await _card_coach(api)
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)])
    [first_day, second_day] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "card"},
    )
    await _pay_order(api, made)
    [noah, _leo] = made.json()["registrations"]
    dropped = await api.post(f"/v1/host/events/{event_id}/days/{first_day}/cancel", headers=keyed(coach_headers), json={"reason": "rain"})
    assert dropped.is_success, dropped.text[:300]
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second_day, "playerIds": [noah_id]})
    assert preview.is_success, preview.text[:300]
    done = await api.post(
        "/v1/registrations/days/cancel",
        headers=keyed(parent),
        json={"dayId": second_day, "playerIds": [noah_id], "version": preview.json()["version"], "reasonKey": "sick"},
    )
    assert done.status_code == 200, done.text[:300]
    [status] = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [noah["id"]])
    assert status["status"] not in ("held", "confirmed", "offered")
    mine = (await api.get("/v1/registrations", headers=parent)).json()
    assert all(r["playerId"] != noah_id or r["status"] not in ("held", "confirmed", "offered") for r in mine["items"])
    seen = (await api.get(f"/v1/host/events/{event_id}", headers=coach_headers)).json()
    assert seen["counts"]["confirmed"] == 1


async def test_day_cancel_refund_rows_name_only_that_day(api: httpx.AsyncClient, database: db.Db) -> None:
    _coach, _event_id, _option_id, day, _noah_reg, _leo_reg, parent, _kids = await _paid_two_kid_camp(api)
    quote = (await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": day})).json()
    done = await api.post("/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": day, "version": quote["version"], "reasonKey": "work_school"})
    assert done.status_code == 200, done.text[:300]
    days = await db.db.query(
        'SELECT starts_at AS "startsAt" FROM event_days WHERE event_id = (SELECT event_id FROM event_days WHERE id = $1) ORDER BY starts_at', [day]
    )
    wants = sorted(f"For {d['startsAt'].strftime('%a')}, {d['startsAt'].strftime('%b')} {d['startsAt'].day}" for d in [days[0], days[1], days[1]])
    ledger = (await api.get("/v1/money/ledger", headers=parent)).json()
    texts = sorted(r["forText"] for m in ledger["completed"] for r in m["rows"] if (r["forText"] or "").startswith("For ") and r["amountText"].startswith("+"))
    assert texts == wants, texts


async def _unpaid_two_kid_camp(api: httpx.AsyncClient) -> tuple[dict, str, str, str, str, dict]:
    coach_headers, provider = await _card_coach(api)
    await db.db.query("UPDATE providers SET venmo_handle = 'coachvenmo' WHERE id = $1", [provider])
    event_id, option_id = await _camp(api, coach_headers, _in(5), _in(8), 15000, weekdays=[_weekday(5), _weekday(8)], methods=["venmo"])
    [first_day, second_day] = await _day_ids(event_id)
    parent, noah_id, leo_id = await _family_two(api)
    made = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=keyed(parent),
        json={"entries": [{"playerId": noah_id, "optionId": option_id}, {"playerId": leo_id, "optionId": option_id}], "photoConsent": True, "method": "venmo"},
    )
    assert made.status_code == 201, made.text[:300]
    return coach_headers, event_id, option_id, first_day, second_day, parent


async def test_281_unpaid_late_day_names_owed_not_paid(api: httpx.AsyncClient, database: db.Db) -> None:
    _, _, _, first_day, _, parent = await _unpaid_two_kid_camp(api)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day})
    assert preview.is_success, preview.text[:400]
    together = preview.json()["together"]
    assert (together["paidCents"], together["owedCents"], together["lateFeeCents"]) == (0, 15000, 7500)
    assert (together["back"]["totalCents"], together["remainingBillCents"]) == (7500, 22500)
    for player in preview.json()["players"]:
        assert (player["money"]["paidCents"], player["money"]["owedCents"], player["money"]["lateFeeCents"]) == (0, 7500, 3750)


async def test_281_unpaid_last_day_names_the_fee(api: httpx.AsyncClient, database: db.Db) -> None:
    _, _, _, first_day, second_day, parent = await _unpaid_two_kid_camp(api)
    await db.db.query(
        "UPDATE event_days SET moved_by_coach = true, moved_at = now(), moved_from_start = starts_at, moved_from_end = ends_at WHERE id = $1", [first_day]
    )
    first = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day})
    done = await api.post(
        "/v1/registrations/days/cancel", headers=keyed(parent), json={"dayId": first_day, "version": first.json()["version"], "reasonKey": "sick"}
    )
    assert done.is_success, done.text[:400]
    [second] = await db.db.query("SELECT starts_at AS at FROM event_days WHERE id = $1", [second_day])
    clock.pin(second["at"] - timedelta(days=6))
    try:
        preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": second_day})
    finally:
        clock.pin(None)
    assert preview.is_success, preview.text[:400]
    together = preview.json()["together"]
    assert (together["paidCents"], together["owedCents"], together["lateFeeCents"]) == (0, 15000, 7500)
    assert (together["back"]["totalCents"], together["remainingBillCents"]) == (7500, 7500)


async def test_281_moved_day_cancels_free(api: httpx.AsyncClient, database: db.Db) -> None:
    _, _, _, first_day, _, parent = await _unpaid_two_kid_camp(api)
    await db.db.query(
        "UPDATE event_days SET moved_by_coach = true, moved_at = now(), moved_from_start = starts_at, moved_from_end = ends_at WHERE id = $1", [first_day]
    )
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day})
    assert preview.is_success, preview.text[:400]
    body = preview.json()
    assert body["together"]["freeBecause"] == "coach_moved"
    assert all(p["money"]["freeBecause"] == "coach_moved" for p in body["players"])
    assert (body["together"]["lateFeeCents"], body["together"]["back"]["totalCents"]) == (0, 15000)


async def test_281_unpaid_day_back_is_off_bill_per_child(api: httpx.AsyncClient, database: db.Db) -> None:
    _, _, _, first_day, _, parent = await _unpaid_two_kid_camp(api)
    preview = await api.post("/v1/registrations/days/cancel-preview", headers=parent, json={"dayId": first_day})
    assert preview.is_success, preview.text[:400]
    for player in preview.json()["players"]:
        assert [line["way"] for line in player["money"]["back"]["lines"]] == ["off_bill"]
        assert player["money"]["back"]["totalCents"] == 3750
