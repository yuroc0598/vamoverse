from datetime import date, timedelta

import httpx

from app.core import db
from tests.stories.conftest import fresh_phone, keyed, onboard_coach, onboard_player, signup


async def _coach(api: httpx.AsyncClient, database: db.Db) -> dict[str, str]:
    headers = await onboard_coach(api, await signup(api, fresh_phone(), "Alex Rivera"), "Alex Rivera")
    connected = await api.post("/v1/coach/payouts/connect", headers=keyed(headers), json={})
    assert connected.is_success, connected.text[:200]
    provider = connected.text.split("id=")[1].split('"')[0]
    linked = await api.post("/api/dev/simulate", json={"action": "connect", "id": provider})
    assert linked.is_success, linked.text[:200]
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [provider])
    handle = await api.patch("/v1/coach/pay-methods", headers=keyed(headers), json={"venmoHandle": "alex-tennis"})
    assert handle.is_success, handle.text[:200]
    return headers


async def _weekly_offering(
    api: httpx.AsyncClient,
    coach_headers: dict[str, str],
    methods: list[str],
    capacity: int,
    end_days: int,
    accepts_credits: bool = False,
) -> str:
    court = await api.post("/v1/coach/courts", headers=keyed(coach_headers), json={"name": "Center Court"})
    assert court.status_code == 201, court.text[:200]
    start = date.today() + timedelta(days=2)
    offered = await api.post(
        "/v1/coach/offerings",
        headers=keyed(coach_headers),
        json={
            "kind": "group",
            "title": "Cardio Tennis",
            "audience": "all",
            "capacity": capacity,
            "priceCents": 2500,
            "methods": methods,
            "acceptsCredits": accepts_credits,
            "courtId": court.json()["id"],
            "startDate": start.isoformat(),
            "startTime": "18:00",
            "durationMinutes": 60,
            "repeatWeekdays": [start.weekday()],
            "endDate": (start + timedelta(days=end_days)).isoformat(),
            "allowOverlap": True,
            "holidays": "keep",
        },
    )
    assert offered.is_success, offered.text[:300]
    return offered.json()["offering"]["id"]


async def _session_dates(api: httpx.AsyncClient, database: db.Db, offering_id: str) -> list[dict]:
    rows = await database.query("SELECT id, starts_at FROM sessions WHERE offering_id = $1 AND status = 'scheduled' ORDER BY starts_at", [offering_id])
    return [{"id": r["id"], "date": r["starts_at"].date().isoformat()} for r in rows]


async def _mom(api: httpx.AsyncClient, name: str = "Maya Chen") -> tuple[dict[str, str], dict]:
    headers = await onboard_player(api, await signup(api, fresh_phone(), name), name)
    [me] = (await api.get("/v1/players", headers=headers)).json()["items"]
    return headers, me


async def _junior(api: httpx.AsyncClient, headers: dict[str, str], name: str) -> dict:
    created = await api.post(
        "/v1/players",
        headers=keyed(headers),
        json={"displayName": name, "birthYear": 2016, "gender": "female", "guardianConsent": True, "level": {"tier": "red_ball"}},
    )
    assert created.is_success, created.text[:300]
    return created.json()


async def _payments_for(database: db.Db, booking_id: str) -> int:
    rows = await database.query("SELECT count(*) AS n FROM payments WHERE booking_id = $1", [booking_id])
    return rows[0]["n"]


async def test_weekly_books_open_dates_and_waits_for_the_full_one(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    offering_id = await _weekly_offering(api, coach_headers, ["card", "cash"], 2, 21)
    dates = await _session_dates(api, database, offering_id)
    assert len(dates) == 3

    filler_headers, _ = await _mom(api, "June Park")
    june_kids = [(await _junior(api, filler_headers, n))["id"] for n in ("Amy June", "Zoe June")]
    filled = await api.post("/v1/bookings", headers=keyed(filler_headers), json={"sessionId": dates[1]["id"], "playerIds": june_kids, "method": "cash"})
    assert filled.status_code == 201, filled.text[:300]

    mom_headers, mom = await _mom(api)
    quote = await api.post(
        "/v1/quotes",
        headers=mom_headers,
        json={"sessionId": dates[0]["id"], "playerIds": [mom["id"]], "method": "card", "repeat": {"untilDate": dates[2]["date"]}},
    )
    assert quote.is_success, quote.text[:300]
    [player] = quote.json()["players"]
    assert player["lessons"] == 2
    assert [d["status"] for d in player["dates"]] == ["book", "wait", "book"]
    assert quote.json()["totalCents"] > 5000
    assert quote.json()["feeText"] is not None
    assert quote.json()["repeatVersion"]

    booked = await api.post(
        "/v1/bookings",
        headers=keyed(mom_headers),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [mom["id"]],
            "method": "card",
            "repeat": {"untilDate": dates[2]["date"]},
            "repeatVersion": quote.json()["repeatVersion"],
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    body = booked.json()
    assert sorted(b["sessionId"] for b in body["bookings"]) == sorted([dates[0]["id"], dates[2]["id"]])
    assert len(body["waitlisted"]) == 1
    [waiting] = body["waitlisted"]
    assert waiting["sessionId"] == dates[1]["id"]
    assert waiting["position"] == 1
    assert await _payments_for(database, waiting["id"]) == 0


async def test_two_children_both_wait_when_one_place_is_free(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    offering_id = await _weekly_offering(api, coach_headers, ["venmo", "cash"], 2, 14)
    dates = await _session_dates(api, database, offering_id)
    assert len(dates) == 2

    filler_headers, _ = await _mom(api, "June Park")
    june_kid = (await _junior(api, filler_headers, "Amy June"))["id"]
    filled = await api.post("/v1/bookings", headers=keyed(filler_headers), json={"sessionId": dates[0]["id"], "playerIds": [june_kid], "method": "cash"})
    assert filled.status_code == 201, filled.text[:300]

    mom_headers, _ = await _mom(api)
    kids = [(await _junior(api, mom_headers, n))["id"] for n in ("Noah Chen", "Leo Chen")]
    quote = await api.post(
        "/v1/quotes",
        headers=mom_headers,
        json={"sessionId": dates[0]["id"], "playerIds": kids, "method": "venmo", "repeat": {"untilDate": dates[1]["date"]}},
    )
    assert quote.is_success, quote.text[:300]
    assert quote.json()["totalCents"] == 5000
    for player in quote.json()["players"]:
        assert [d["status"] for d in player["dates"]] == ["wait", "book"]
        assert player["lessons"] == 1

    booked = await api.post(
        "/v1/bookings",
        headers=keyed(mom_headers),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": kids,
            "method": "venmo",
            "repeat": {"untilDate": dates[1]["date"]},
            "repeatVersion": quote.json()["repeatVersion"],
        },
    )
    assert booked.status_code == 201, booked.text[:300]
    body = booked.json()
    assert sorted(b["sessionId"] for b in body["bookings"]) == [dates[1]["id"], dates[1]["id"]]
    assert sorted(w["sessionId"] for w in body["waitlisted"]) == [dates[0]["id"], dates[0]["id"]]
    for waiting in body["waitlisted"]:
        assert await _payments_for(database, waiting["id"]) == 0


async def test_weekly_prepaid_spends_only_for_booked_dates(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    pack = await api.post(
        "/v1/coach/packages",
        headers=keyed(coach_headers),
        json={"name": "Three groups", "credits": 3, "priceCents": 6000, "kinds": ["group"]},
    )
    assert pack.status_code == 201, pack.text[:300]
    offering_id = await _weekly_offering(api, coach_headers, ["cash"], 2, 21, accepts_credits=True)
    dates = await _session_dates(api, database, offering_id)
    assert len(dates) == 3

    filler_headers, _ = await _mom(api, "June Park")
    june_kids = [(await _junior(api, filler_headers, n))["id"] for n in ("Amy June", "Zoe June")]
    filled = await api.post("/v1/bookings", headers=keyed(filler_headers), json={"sessionId": dates[1]["id"], "playerIds": june_kids, "method": "cash"})
    assert filled.status_code == 201, filled.text[:300]

    mom_headers, mom = await _mom(api)
    bought = await api.post(f"/v1/packages/{pack.json()['id']}/purchases", headers=keyed(mom_headers), json={"method": "cash"})
    assert bought.status_code == 201, bought.text[:300]
    [mine] = (await api.get("/v1/package-purchases", headers=mom_headers)).json()["items"]
    paid = await api.post(f"/v1/coach/package-purchases/{mine['id']}/mark-paid", headers=keyed(coach_headers), json={})
    assert (paid.status_code, paid.json()["purchase"]["status"]) == (200, "active")

    async def left() -> int:
        [credit] = (await api.get("/v1/credits", headers=mom_headers)).json()["items"]
        return credit["creditsTotal"] - credit["creditsUsed"]

    assert await left() == 3
    booked = await api.post(
        "/v1/bookings",
        headers=keyed(mom_headers),
        json={"sessionId": dates[0]["id"], "playerIds": [mom["id"]], "useCredit": True, "repeat": {"untilDate": dates[2]["date"]}},
    )
    assert booked.status_code == 201, booked.text[:300]
    body = booked.json()
    assert sorted(b["sessionId"] for b in body["bookings"]) == sorted([dates[0]["id"], dates[2]["id"]])
    assert all(b["paymentStatus"] == "credit" for b in body["bookings"])
    assert len(body["waitlisted"]) == 1
    assert await left() == 1


async def test_weekly_booking_stops_when_a_date_fills_up(api: httpx.AsyncClient, database: db.Db) -> None:
    coach_headers = await _coach(api, database)
    offering_id = await _weekly_offering(api, coach_headers, ["cash"], 1, 14)
    dates = await _session_dates(api, database, offering_id)
    assert len(dates) == 2

    mom_headers, mom = await _mom(api)
    quote = await api.post(
        "/v1/quotes",
        headers=mom_headers,
        json={"sessionId": dates[0]["id"], "playerIds": [mom["id"]], "method": "cash", "repeat": {"untilDate": dates[1]["date"]}},
    )
    assert quote.is_success, quote.text[:300]
    assert [d["status"] for d in quote.json()["players"][0]["dates"]] == ["book", "book"]

    filler_headers, filler = await _mom(api, "June Park")
    filled = await api.post("/v1/bookings", headers=keyed(filler_headers), json={"sessionId": dates[1]["id"], "playerIds": [filler["id"]], "method": "cash"})
    assert filled.status_code == 201, filled.text[:300]

    stale = await api.post(
        "/v1/bookings",
        headers=keyed(mom_headers),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [mom["id"]],
            "method": "cash",
            "repeat": {"untilDate": dates[1]["date"]},
            "repeatVersion": quote.json()["repeatVersion"],
        },
    )
    assert stale.status_code == 409, stale.text[:300]
    details = stale.json()["error"]["details"]
    assert details["reason"] == "version_changed"
    assert [d["status"] for d in details["quote"]["players"][0]["dates"]] == ["book", "wait"]
    mine = await api.get("/v1/bookings", headers=mom_headers)
    assert mine.json()["items"] == []

    retry = await api.post(
        "/v1/bookings",
        headers=keyed(mom_headers),
        json={
            "sessionId": dates[0]["id"],
            "playerIds": [mom["id"]],
            "method": "cash",
            "repeat": {"untilDate": dates[1]["date"]},
            "repeatVersion": details["quote"]["repeatVersion"],
        },
    )
    assert retry.status_code == 201, retry.text[:300]
    assert [b["sessionId"] for b in retry.json()["bookings"]] == [dates[0]["id"]]
    assert [w["sessionId"] for w in retry.json()["waitlisted"]] == [dates[1]["id"]]
