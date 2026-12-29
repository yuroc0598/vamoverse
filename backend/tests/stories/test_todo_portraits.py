import re

import httpx

from app.core import db as _db
from app.domains.accounts.repo.photo_policy import photo_user_ok_part
from app.domains.payments.repo.ledger import photo_user_ok
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


def _photo(c: str) -> str:
    return f"/api/photos/pho_{c * 32}"


PHOTO = {"sarah": _photo("a"), "dave": _photo("b"), "mia": _photo("c"), "sam": _photo("d"), "stranger": _photo("e"), "twin": _photo("f"), "kid2": _photo("1")}


async def _set_photo(user_id: str, url: str | None) -> None:
    await _db.db.query("UPDATE users SET avatar_url = $2 WHERE id = $1", [user_id, url])


async def _cards(api: httpx.AsyncClient, person: dict) -> list[dict]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()["cards"]


async def _claim_card(api: httpx.AsyncClient, person: dict, title: str) -> dict:
    return next(c for c in await _cards(api, person) if c["kind"] == "claim" and title in c["text"])


async def _world(api: httpx.AsyncClient) -> dict:
    teacher, headers = await help.coach()
    await help.connect_card(api, teacher)
    await help.pay_methods(api, headers)
    saved = await api.patch("/v1/coach/pay-methods", headers=headers, json={"zelleContact": "alex@example.com"})
    assert saved.status_code == 200, saved.text[:200]
    sarah, _ = await help.player("Sarah Patel")
    dave, _ = await help.player("Dave Kim")
    sam, _ = await help.player("Sam Okafor")
    olive, _ = await help.player("Olive Quinn")
    for person, key in ((sarah, "sarah"), (dave, "dave"), (sam, "sam")):
        await _set_photo(person["userId"], PHOTO[key])
    [mia] = await help.kids(dave, ("Mia Kim",), tier="green_ball")
    noah = await world.junior(dave, "Noah Kim", 2015)
    await _db.db.query("UPDATE players SET tier = 'green_ball', avatar_url = $2 WHERE id = $1", [noah["id"], PHOTO["kid2"]])
    await _db.db.query("UPDATE players SET avatar_url = $2 WHERE id = $1", [mia["id"], PHOTO["mia"]])
    return {"teacher": teacher, "sarah": sarah, "dave": dave, "sam": sam, "olive": olive, "mia": mia, "noah": noah}


async def _open(api: httpx.AsyncClient, teacher: dict, title: str, **changes) -> str:
    base = {
        "title": title,
        "audience": "all",
        "capacity": 4,
        "methods": ["venmo", "zelle"],
        "priceCents": 3000,
        "startDate": world.in_days(5),
        "startTime": "17:00",
    }
    return await help.series(teacher, **{**base, **changes})


async def _claim(api: httpx.AsyncClient, person: dict, session: str, player_ids: list[str] | None = None, method: str = "venmo") -> list[str]:
    made = await help.book(api, person, session, **({"playerIds": player_ids} if player_ids else {}), method=method)
    ids = [b["id"] for b in made["bookings"]]
    if made.get("order"):
        sent = await api.post(f"/v1/orders/{made['order']['id']}/mark-sent", headers=await on_the_phone(person), json={"method": method})
    else:
        sent = await api.post(f"/v1/bookings/{ids[0]}/mark-sent", headers=await on_the_phone(person), json={"method": method})
    assert sent.status_code == 200, sent.text[:200]
    return ids


async def test_claim_says_they_paid_with_method(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    own = await _claim_card(api, w["teacher"], "Saturday Match Play")
    assert own["text"].startswith("Sarah Patel says they paid $30 by Venmo for Saturday Match Play on ")
    assert " she " not in own["text"].lower() and " her " not in own["text"].lower() and "sent" not in own["text"].lower()
    zelle = await _open(api, w["teacher"], "Zelle Clinic", priceCents=4500, startTime="19:00")
    await _claim(api, w["sarah"], zelle, None, "zelle")
    zelle_card = await _claim_card(api, w["teacher"], "Zelle Clinic")
    assert zelle_card["text"].startswith("Sarah Patel says they paid $45 by Zelle for Zelle Clinic on ")


async def test_claim_names_guardian_payer_and_combined_amount(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [w["mia"]["id"]])
    junior_card = await _claim_card(api, w["teacher"], "Junior Clinic")
    assert junior_card["text"].startswith("Dave Kim says they paid $25 by Venmo for Mia’s Junior Clinic on ")
    duo = await _open(api, w["teacher"], "Duo Clinic", priceCents=2000, startTime="19:00")
    await _claim(api, w["dave"], duo, [w["mia"]["id"], w["noah"]["id"]])
    order = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim" and "Duo Clinic" in c["text"])
    assert order["text"].startswith("Dave Kim says they paid $40 by Venmo for ")
    assert "Duo Clinic on " in order["text"] and "sent" not in order["text"]


async def test_claim_keeps_actions_and_money_wording(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    [bid] = await _claim(api, w["sarah"], match, None)
    card = await _claim_card(api, w["teacher"], "Saturday Match Play")
    assert card["actions"][0]["key"] == "yes" and card["actions"][0]["command"] == "bookings.markPaid"
    assert card["actions"][0]["input"]["bookingId"] == bid and card["actions"][0]["input"]["method"] == "venmo"
    assert card["actions"][0]["input"]["seenCents"] == 3000
    assert sorted(card["actions"][0]["input"]) == ["bookingId", "method", "seenCents", "shown"]
    money = await api.get("/v1/coach/money/summary", headers=await on_the_phone(w["teacher"]))
    assert money.status_code == 200, money.text[:200]
    assert "Says they sent $30 by Venmo" in money.text


async def test_self_payer_shows_own_portrait(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": PHOTO["sarah"]}
    await _set_photo(w["sarah"]["userId"], "")
    await _db.db.query("UPDATE users SET avatar_url = NULL WHERE id = $1", [w["sarah"]["userId"]])
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": None}


async def test_guardian_shows_own_portrait_never_childs(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    twin = await world.junior(w["dave"], "Dave Kim", 2015)
    await _db.db.query("UPDATE players SET tier = 'green_ball', avatar_url = $2 WHERE id = $1", [twin["id"], PHOTO["twin"]])
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [twin["id"]])
    assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    wire = str(await _cards(api, w["teacher"]))
    assert PHOTO["mia"] not in wire and PHOTO["twin"] not in wire and PHOTO["kid2"] not in wire


async def test_possessive_follows_payer_not_names(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    twin = await world.junior(w["dave"], "Dave Kim", 2015)
    await _db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [twin["id"]])
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [twin["id"]])
    assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["text"].startswith("Dave Kim says they paid $25 by Venmo for Dave’s Junior Clinic on ")
    own = await _open(api, w["teacher"], "Adult Clinic", startTime="19:00")
    await _claim(api, w["dave"], own, None)
    assert (await _claim_card(api, w["teacher"], "Adult Clinic"))["text"].startswith("Dave Kim says they paid $30 by Venmo for Adult Clinic on ")


async def test_different_adult_payer_names_payer_drops_portrait(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    [bid] = await _claim(api, w["sarah"], match, None)
    await _db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [bid, w["olive"]["userId"]])
    await _set_photo(w["olive"]["userId"], _photo("9"))
    card = await _claim_card(api, w["teacher"], "Saturday Match Play")
    assert card["text"].startswith("Olive Quinn says they paid $30 by Venmo for Sarah’s Saturday Match Play on ")
    assert card["person"] == {"name": "Olive", "photoUrl": None}
    assert _photo("9") not in str(card)


async def test_money_claim_rows_keep_shape(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    money = await api.get("/v1/coach/money/summary", headers=await on_the_phone(w["teacher"]))
    assert money.status_code == 200, money.text[:200]
    [row] = [r for r in money.json()["claims"]["rows"] if "Saturday Match Play" in r["title"]]
    for internal in ("sentMethod", "payerLabel", "payerIsPlayer"):
        assert internal not in row
    assert sorted(row.keys()) == sorted(
        [
            "amountCents",
            "bookingId",
            "bookingIds",
            "eventId",
            "markPaidConfirm",
            "markPaidMethod",
            "markPaidMethods",
            "orderId",
            "payerName",
            "photoUrl",
            "playerId",
            "playerName",
            "registrationId",
            "registrationIds",
            "sessionId",
            "student",
            "text",
            "title",
            "whenText",
            "whoText",
        ]
    )


async def test_no_portrait_borrowed_by_name(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    stranger, _ = await help.player("Sarah Patel")
    await _set_photo(stranger["userId"], PHOTO["stranger"])
    await _db.db.query("UPDATE users SET avatar_url = NULL WHERE id = $1", [w["sarah"]["userId"]])
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": None}
    assert PHOTO["stranger"] not in str(await _cards(api, w["teacher"]))


async def _broken_world(api: httpx.AsyncClient, how: str) -> dict:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": PHOTO["sarah"]}
    if how == "archived":
        [sarah_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["sarah"]["userId"]])
        await _db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [w["teacher"]["providerId"], sarah_player["id"]])
        await _db.db.query(
            "DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [w["teacher"]["userId"], w["sarah"]["userId"]]
        )
    elif how == "deleted":
        await _db.db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [w["sarah"]["userId"]])
    elif how == "unconfirmed":
        await _db.db.query("UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", [w["sarah"]["userId"]])
    elif how == "onboard":
        await _db.db.query("UPDATE users SET onboarded_at = NULL WHERE id = $1", [w["sarah"]["userId"]])
    elif how == "coach-blocks":
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["teacher"]["userId"], w["sarah"]["userId"]])
    elif how == "payer-blocks":
        await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["sarah"]["userId"], w["teacher"]["userId"]])
    elif how == "provider-blocks":
        await _db.db.query("INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", [w["teacher"]["providerId"], w["sarah"]["userId"]])
    return w


async def test_no_portrait_when_payer_unauthorized(api: httpx.AsyncClient) -> None:
    for how in ("archived", "deleted", "unconfirmed", "onboard"):
        w = await _broken_world(api, how)
        card = next((c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim"), None)
        if card is not None:
            assert card["person"]["photoUrl"] is None, how


async def test_no_portrait_when_blocked(api: httpx.AsyncClient) -> None:
    for how in ("coach-blocks", "payer-blocks", "provider-blocks"):
        w = await _broken_world(api, how)
        card = next((c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim"), None)
        if card is not None:
            assert card["person"]["photoUrl"] is None, how


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s)


async def test_portrait_policy_matches_money_ledger(api: httpx.AsyncClient) -> None:
    assert _norm(photo_user_ok_part("$v")) == _norm(photo_user_ok("$v"))


async def test_waitlisted_and_requesting_portraits(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    full = await _open(api, w["teacher"], "Saturday Match Play", capacity=1)
    await help.book(api, w["olive"], full, method="venmo")
    await help.book(api, w["sam"], full, method="venmo")
    await help.book(api, w["dave"], full, playerIds=[w["mia"]["id"]], method="venmo")
    waiting = [c for c in await _cards(api, w["teacher"]) if c["kind"] == "waiting"]
    assert sorted([[c["person"]["name"], c["person"]["photoUrl"]] for c in waiting]) == [["Mia", None], ["Sam", PHOTO["sam"]]]
    requested = await _open(api, w["teacher"], "Request Clinic", startTime="19:30")
    sam_made = await help.book(api, w["sam"], requested, method="venmo")
    noah_made = await help.book(api, w["dave"], requested, playerIds=[w["noah"]["id"]], method="venmo")
    sam_bid = [sam_made["bookings"][0]["id"]]
    noah_bid = [noah_made["bookings"][0]["id"]]
    await _db.db.query("UPDATE bookings SET status = 'requested' WHERE id = ANY($1::text[])", [[sam_bid[0], noah_bid[0]]])
    asks = [c for c in await _cards(api, w["teacher"]) if c["kind"] == "join_request"]
    assert sorted([[c["person"]["name"], c["person"]["photoUrl"]] for c in asks]) == [["Noah", None], ["Sam", PHOTO["sam"]]]
    [sam_player] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [w["sam"]["userId"]])
    await _db.db.query("UPDATE clients SET status = 'archived' WHERE provider_id = $1 AND player_id = $2", [w["teacher"]["providerId"], sam_player["id"]])
    got = [c for c in await _cards(api, w["teacher"]) if c["kind"] == "join_request" and c["person"]["name"] == "Sam"]
    assert [c["person"]["photoUrl"] for c in got] == [None]


async def test_claim_check_shows_authorized_portrait(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    [bid] = await _claim(api, w["sarah"], match, None)
    await _db.db.query("UPDATE bookings SET sent_at = NULL, sent_method = NULL, sent_cents = NULL WHERE id = $1", [bid])
    await _db.db.query(
        "INSERT INTO claim_checks (id, provider_id, booking_id, claim_cents, method, claimed_at, back_cents, fee_cents, kind, reason) VALUES "
        "('clc_t1', $1, $2, 3000, 'venmo', now(), 0, 0, 'closed', 'Cancelled')",
        [w["teacher"]["providerId"], bid],
    )
    check = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim_check")
    assert check["person"] == {"name": "Sarah", "photoUrl": PHOTO["sarah"]}
    await _db.db.query("INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", [w["sarah"]["userId"], w["teacher"]["userId"]])
    again = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim_check")
    assert again["person"] == {"name": "Sarah", "photoUrl": None}


async def test_other_coach_sees_no_portraits_or_ids(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    beth, _ = await help.coach("Beth Coach")
    assert PHOTO["sarah"] not in str(await _cards(api, beth))
    wire = str(await _cards(api, w["teacher"]))
    for secret in (w["sarah"]["userId"], w["dave"]["userId"]):
        assert secret not in wire
    for word in ("gender", "pronoun", "birth"):
        assert word not in wire


async def _camp(api: httpx.AsyncClient, teacher: dict, headers: dict, title: str = "Winter Junior Camp") -> tuple[str, str]:
    start = world.in_days(10)
    end = world.in_days(12)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": title,
            "audience": "juniors",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "All three days", "priceCents": 24000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()
    return event_id, detail["options"][0]["id"]


async def _register(api: httpx.AsyncClient, person: dict, event_id: str, option: str, kids: list[str]) -> list[str]:
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(person),
        json={
            "optionId": option,
            "playerId": kids[0],
            "entries": [{"playerId": kid, "optionId": option} for kid in kids],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    ids = [r["id"] for r in signed.json()["registrations"]]
    if signed.json().get("order"):
        sent = await api.post(f"/v1/orders/{signed.json()['order']['id']}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    else:
        sent = await api.post(f"/v1/registrations/{ids[0]}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    return ids


async def _camp_card(api: httpx.AsyncClient, person: dict, title: str) -> dict:
    return next(c for c in await _cards(api, person) if c["kind"] == "claim" and title in c["text"])


async def test_guardian_portrait_on_booking_and_registration(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [w["mia"]["id"]])
    assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    headers = await on_the_phone(w["teacher"])
    event_id, option = await _camp(api, w["teacher"], headers)
    await _register(api, w["dave"], event_id, option, [w["noah"]["id"]])
    assert (await _camp_card(api, w["teacher"], "Winter Junior Camp"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    wire = str(await _cards(api, w["teacher"]))
    assert PHOTO["mia"] not in wire and PHOTO["kid2"] not in wire


async def test_same_name_twin_portrait_on_both(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    twin = await world.junior(w["dave"], "Dave Kim", 2015)
    await _db.db.query("UPDATE players SET tier = 'green_ball', avatar_url = $2 WHERE id = $1", [twin["id"], PHOTO["twin"]])
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [twin["id"]])
    assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    headers = await on_the_phone(w["teacher"])
    event_id, option = await _camp(api, w["teacher"], headers)
    await _register(api, w["dave"], event_id, option, [twin["id"]])
    assert (await _camp_card(api, w["teacher"], "Winter Junior Camp"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    assert PHOTO["twin"] not in str(await _cards(api, w["teacher"]))


async def test_two_kid_order_portrait_and_mixed_initials(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    headers = await on_the_phone(w["teacher"])
    event_id, option = await _camp(api, w["teacher"], headers)
    ids = await _register(api, w["dave"], event_id, option, [w["mia"]["id"], w["noah"]["id"]])
    assert len(ids) == 2
    order = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim" and "Winter Junior Camp" in c["text"])
    assert order["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}
    await _db.db.query("UPDATE event_registrations SET booked_by_user_id = $2 WHERE id = $1", [ids[1], w["sarah"]["userId"]])
    mixed = next(c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim" and "Winter Junior Camp" in c["text"])
    assert mixed["person"]["photoUrl"] is None
    assert PHOTO["sarah"] not in str(await _cards(api, w["teacher"]))


async def test_disconnect_leaves_initials(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
    await _claim(api, w["dave"], juniors, [w["mia"]["id"]])
    await _db.db.query(
        "DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [w["teacher"]["userId"], w["dave"]["userId"]]
    )
    assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["person"] == {"name": "Dave", "photoUrl": None}
    headers = await on_the_phone(w["teacher"])
    event_id, option = await _camp(api, w["teacher"], headers)
    await _register(api, w["dave"], event_id, option, [w["noah"]["id"]])
    await _db.db.query(
        "DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [w["teacher"]["userId"], w["dave"]["userId"]]
    )
    assert (await _camp_card(api, w["teacher"], "Winter Junior Camp"))["person"] == {"name": "Dave", "photoUrl": None}


async def test_camp_unauthorized_states_show_initials(api: httpx.AsyncClient) -> None:
    states = (
        ("coach-blocks", "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", ("teacher", "dave")),
        ("payer-blocks", "INSERT INTO user_blocks (blocker_user_id, blocked_user_id) VALUES ($1, $2)", ("dave", "teacher")),
        ("provider-blocks", "INSERT INTO provider_blocks (provider_id, user_id) VALUES ($1, $2)", ("teacherProvider", "dave")),
        ("unconfirmed", "UPDATE users SET adult_confirmed_at = NULL WHERE id = $1", ("dave",)),
        ("onboard", "UPDATE users SET onboarded_at = NULL WHERE id = $1", ("dave",)),
        ("deleted", "UPDATE users SET deleted_at = now() WHERE id = $1", ("dave",)),
        ("avatar", "UPDATE users SET avatar_url = NULL WHERE id = $1", ("dave",)),
    )
    for label, sql, who in states:
        w = await _world(api)
        juniors = await _open(api, w["teacher"], "Junior Clinic", priceCents=2500)
        await _claim(api, w["dave"], juniors, [w["mia"]["id"]])
        assert (await _claim_card(api, w["teacher"], "Junior Clinic"))["person"] == {"name": "Dave", "photoUrl": PHOTO["dave"]}, label
        args = [w["teacher"]["providerId"] if k == "teacherProvider" else w[k]["userId"] for k in who]
        await _db.db.query(sql, args)
        card = next((c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim"), None)
        if card is not None:
            assert card["person"]["photoUrl"] is None, label


async def test_other_coach_booking_keeps_no_portrait(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    beth, beth_headers = await help.coach("Beth Coach")
    await help.connect_card(api, beth)
    await api.patch("/v1/coach/pay-methods", headers=beth_headers, json={"venmoHandle": "beth-tennis"})
    beth_session = await help.series(
        beth, title="Beth Clinic", audience="all", capacity=4, methods=["venmo"], priceCents=2000, startDate=world.in_days(5), startTime="17:00"
    )
    made = await help.book(api, w["dave"], beth_session, playerIds=[w["mia"]["id"]], method="venmo")
    sent = await api.post(f"/v1/bookings/{made['bookings'][0]['id']}/mark-sent", headers=await on_the_phone(w["dave"]), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    await _db.db.query("DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [beth["userId"], w["dave"]["userId"]])
    assert (next((c for c in await _cards(api, beth) if c["kind"] == "claim"), None) or {"person": {"photoUrl": None}})["person"]["photoUrl"] is None
    assert PHOTO["dave"] not in str(await _cards(api, beth))


async def test_self_payer_keeps_portrait_without_connection(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    match = await _open(api, w["teacher"], "Saturday Match Play")
    await _claim(api, w["sarah"], match, None)
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": PHOTO["sarah"]}
    await _db.db.query(
        "DELETE FROM connections WHERE (user_a = $1 AND user_b = $2) OR (user_a = $2 AND user_b = $1)", [w["teacher"]["userId"], w["sarah"]["userId"]]
    )
    assert (await _claim_card(api, w["teacher"], "Saturday Match Play"))["person"] == {"name": "Sarah", "photoUrl": PHOTO["sarah"]}


async def test_camp_claims_follow_option_label_order(api: httpx.AsyncClient) -> None:
    w = await _world(api)
    headers = await on_the_phone(w["teacher"])
    start = world.in_days(10)
    end = world.in_days(13)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Winter Camp",
            "audience": "adults",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [
                {"label": "Charlie pass", "priceCents": 30000},
                {"label": "Alpha pass", "priceCents": 10000},
                {"label": "Bravo pass", "priceCents": 20000},
                {"label": "Delta pass", "priceCents": 15000},
            ],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    options = {o["label"]: o["id"] for o in (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()["options"]}
    people = {}
    for name in ("Ann Lee", "Bea Lee", "Cy Lee", "Dee Lee"):
        person, _ = await help.player(name)
        [mine] = await _db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [person["userId"]])
        people[name] = (person, mine["id"])
    photos = {"Ann Lee": _photo("f"), "Bea Lee": _photo("e"), "Cy Lee": _photo("d"), "Dee Lee": None}
    for name, label in (("Dee Lee", "Delta pass"), ("Cy Lee", "Charlie pass"), ("Bea Lee", "Bravo pass"), ("Ann Lee", "Alpha pass")):
        person, player = people[name]
        if photos[name]:
            await _set_photo(person["userId"], photos[name])
        signed = await api.post(
            f"/v1/events/{event_id}/registrations",
            headers=await on_the_phone(person),
            json={
                "optionId": options[label],
                "playerId": player,
                "entries": [{"playerId": player, "optionId": options[label]}],
                "photoConsent": True,
                "method": "venmo",
            },
        )
        assert signed.status_code == 201, signed.text[:300]
        sent = await api.post(
            f"/v1/registrations/{signed.json()['registrations'][0]['id']}/mark-sent", headers=await on_the_phone(person), json={"method": "venmo"}
        )
        assert sent.status_code == 200, sent.text[:200]
    money = await api.get("/v1/coach/money/summary", headers=headers)
    assert money.status_code == 200, money.text[:200]
    rows = [r for r in money.json()["claims"]["rows"] if r["title"].startswith("Winter Camp")]
    assert [r["title"] for r in rows] == ["Winter Camp", "Winter Camp", "Winter Camp", "Winter Camp"]
    assert [r["amountCents"] for r in rows] == [10000, 20000, 30000, 15000]
    todo = [c for c in await _cards(api, w["teacher"]) if c["kind"] == "claim" and "Winter Camp" in c["text"]]
    assert [c["person"]["name"] for c in todo] == ["Ann", "Bea", "Cy", "Dee"]
    assert [c["person"]["photoUrl"] for c in todo] == [_photo("f"), _photo("e"), _photo("d"), None]
