import asyncio
from uuid import uuid4

import httpx

from app.core import db
from app.domains.events.service.family import register_family
from app.domains.events.signup_schemas import NewRegistration
from tests import world
from tests.api.people import on_the_phone, refusal

HOST = "/v1/host"
EVENTS = f"{HOST}/events"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _player_id(actor: dict[str, object]) -> str:
    rows = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    return rows[0]["id"]


async def _tournament(api: httpx.AsyncClient, coach: dict[str, str], names: tuple[str, ...] = ("Alf", "Bo", "Cy", "Dee")) -> dict[str, object]:
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "match",
            "title": "Club Doubles",
            "capacity": 8,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "17:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Open doubles", "priceCents": 0, "capacity": 4, "division": {"format": "doubles", "gender": "open"}}],
        },
    )
    assert created.status_code == 201, created.text
    detail = created.json()
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))
    regs = []
    for name in names:
        actor = await world.player(name)
        signed = await register_family(
            db.db,
            actor,
            event_id,
            NewRegistration(player_id=await _player_id(actor), option_id=option_id, photo_consent=True),
            f"game-{actor['userId']}",
            None,
        )
        regs.append({**signed["registration"], "actor": actor})
    return {"eventId": event_id, "optionId": option_id, "regs": regs}


async def test_host_runs_a_doubles_tournament(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    cup = await _tournament(api, coach)
    event_id, option_id = cup["eventId"], cup["optionId"]
    a, b, c, d = (reg["id"] for reg in cup["regs"])
    assert {reg["status"] for reg in cup["regs"]} == {"confirmed"}

    assert (await api.post(f"{HOST}/registrations/{a}/pair", headers=_new(coach), json={"partnerRegistrationId": b})).status_code == 204
    assert (await api.post(f"{HOST}/registrations/{c}/pair", headers=_new(coach), json={"partnerRegistrationId": d})).status_code == 204
    assert (await api.post(f"{HOST}/registrations/{a}/unpair", headers=_new(coach), json={})).status_code == 204
    assert (await api.post(f"{HOST}/registrations/{a}/pair", headers=_new(coach), json={"partnerRegistrationId": b})).status_code == 204

    made = (await api.post(f"{HOST}/event-options/{option_id}/draw", headers=_new(coach), json={"format": "single_elimination", "seeding": "random"})).json()
    assert (made["status"], len(made["entries"])) == ("draft", 2)
    keys = [entry["key"] for entry in made["entries"]]
    seeded = (await api.put(f"{HOST}/event-options/{option_id}/draw/seeds", headers=coach, json={"order": list(reversed(keys))})).json()
    assert [entry["seed"] for entry in seeded["entries"]] == [1, 2]
    published = (await api.post(f"{HOST}/event-options/{option_id}/draw/publish", headers=_new(coach), json={})).json()
    assert published["status"] == "published"
    seen = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw")).json()
    assert (seen["status"], len(seen["rounds"][0]["matches"])) == ("published", 1)

    match_id = seen["rounds"][0]["matches"][0]["id"]
    scheduled = await api.put(
        f"{HOST}/matches/{match_id}/schedule",
        headers=coach,
        json={"startsAt": seen["rounds"][0]["matches"][0]["startsAt"], "courtLabel": "Court 1"},
    )
    assert scheduled.status_code == 204
    drawn = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw", headers=coach)).json()
    assert drawn["rounds"][0]["matches"][0]["courtLabel"] == "Court 1"
    done = (await api.put(f"{HOST}/matches/{match_id}/result", headers=coach, json={"outcome": "completed", "winner": "a", "sets": [{"a": 6, "b": 4}]})).json()
    final = next(match for round in done["rounds"] for match in round["matches"] if match["id"] == match_id)
    assert (final["status"], final["winner"], final["scoreLabel"]) == ("completed", "a", "6-4")
    cleared = (await api.delete(f"{HOST}/matches/{match_id}/result", headers=coach)).json()
    replay = next(match for round in cleared["rounds"] for match in round["matches"] if match["id"] == match_id)
    assert (replay["status"], replay["winner"]) == ("pending", None)

    gone = await api.post(f"{HOST}/registrations/{c}/withdraw", headers=_new(coach), json={})
    assert gone.status_code == 200
    after = (await api.get(f"/v1/events/{event_id}/options/{option_id}/draw")).json()
    walkover = next(match for round in after["rounds"] for match in round["matches"] if match["id"] == match_id)
    before = next(match for round in seen["rounds"] for match in round["matches"] if match["id"] == match_id)
    c_side = "a" if c in before["a"]["registrationIds"] else "b"
    assert (walkover["status"], walkover["outcome"], walkover["winner"]) == ("completed", "walkover", "b" if c_side == "a" else "a")


async def test_host_pair_race_leaves_one_pair(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    cup = await _tournament(api, coach, names=("Alf", "Bo", "Cy"))
    a, b, c = (reg["id"] for reg in cup["regs"])
    first, second = await asyncio.gather(
        api.post(f"{HOST}/registrations/{a}/pair", headers=_new(coach), json={"partnerRegistrationId": c}),
        api.post(f"{HOST}/registrations/{b}/pair", headers=_new(coach), json={"partnerRegistrationId": c}),
    )
    assert sorted([first.status_code, second.status_code]) == [204, 409]
    loser = first if first.status_code == 409 else second
    assert refusal(loser) == (409, "conflict", "partner_taken")
    partners = await db.db.query("SELECT id, partner_registration_id FROM event_registrations WHERE id = ANY($1)", [[a, b, c]])
    by_id = {row["id"]: row["partner_registration_id"] for row in partners}
    assert by_id[c] in (a, b)
    winner = by_id[c]
    assert by_id[winner] == c


async def _camp_event(api: httpx.AsyncClient, coach: dict[str, str]) -> dict[str, str]:
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Host Camp",
            "capacity": 20,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text
    return {"eventId": created.json()["event"]["id"]}


async def _fresh_coach_with_number(number: str) -> tuple[dict[str, object], dict[str, str]]:
    from app.domains.events.service.hosts import attach_pending_invites

    actor = await world.coach()
    await db.db.query("UPDATE users SET phone = $2, phone_verified_at = now() WHERE id = $1", [actor["userId"], number])
    await attach_pending_invites(db.db, actor["userId"])
    return actor, await on_the_phone(actor)


async def _host_ids(api: httpx.AsyncClient, coach: dict[str, str], event_id: str) -> list[dict[str, object]]:
    return (await api.get(f"{EVENTS}/{event_id}", headers=coach)).json()["hosts"]


async def test_hosts_come_and_go(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    event_id = (await _camp_event(api, coach))["eventId"]

    mate_actor = await world.coach("Casey Fox")
    mate = await on_the_phone(mate_actor)
    invited = (await api.post(f"{EVENTS}/{event_id}/hosts", headers=_new(coach), json={"userId": mate_actor["userId"]})).json()
    assert invited["status"] == "invited"
    accepted = await api.post(f"{EVENTS}/{event_id}/host-invite/respond", headers=_new(mate), json={"accept": True})
    assert accepted.status_code == 204

    await api.post(f"{EVENTS}/{event_id}/hosts", headers=_new(coach), json={"phone": "+14155559901"})
    fresh_actor, fresh = await _fresh_coach_with_number("+14155559901")
    responded = await api.post(f"{EVENTS}/{event_id}/host-invite/respond", headers=_new(fresh), json={"accept": True})
    assert responded.status_code == 204
    pending = next(host for host in await _host_ids(api, coach, event_id) if host["userId"] == fresh_actor["userId"])
    assert pending["status"] == "pending_host_approval"
    allowed = (await api.post(f"{EVENTS}/{event_id}/hosts/{pending['hostId']}/allow", headers=_new(coach), json={})).json()
    assert allowed["event"]["id"] == event_id
    assert next(host for host in await _host_ids(api, coach, event_id) if host["userId"] == fresh_actor["userId"])["status"] == "accepted"

    await api.post(f"{EVENTS}/{event_id}/hosts", headers=_new(coach), json={"phone": "+14155559902"})
    fourth_actor, fourth = await _fresh_coach_with_number("+14155559902")
    await api.post(f"{EVENTS}/{event_id}/host-invite/respond", headers=_new(fourth), json={"accept": True})
    denied = next(host for host in await _host_ids(api, coach, event_id) if host["userId"] == fourth_actor["userId"])
    assert denied["status"] == "pending_host_approval"
    assert (await api.post(f"{EVENTS}/{event_id}/hosts/{denied['hostId']}/deny", headers=_new(coach), json={})).status_code == 204
    assert all(host["userId"] != fourth_actor["userId"] for host in await _host_ids(api, coach, event_id))

    assert (await api.post(f"{EVENTS}/{event_id}/leave", headers=_new(mate), json={})).status_code == 204
    assert all(host["userId"] != mate_actor["userId"] or host["status"] != "accepted" for host in await _host_ids(api, coach, event_id))

    assert (await api.get(f"{EVENTS}/{event_id}", headers=fresh)).status_code == 200
    assert refusal(await api.post(f"{EVENTS}/{event_id}/cancel", headers=_new(fresh), json={})) == (403, "forbidden", "creator_only")
    assert refusal(await api.patch(f"{EVENTS}/{event_id}", headers=fresh, json={"title": "Hijacked"})) == (403, "forbidden", "creator_only")


async def _priced_camp(api: httpx.AsyncClient, coach: dict[str, str]) -> dict[str, str]:
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Invite Camp",
            "capacity": 20,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": 1000}],
        },
    )
    assert created.status_code == 201, created.text
    detail = created.json()
    await api.post(f"{EVENTS}/{detail['event']['id']}/publish", headers=_new(coach))
    return {"eventId": detail["event"]["id"], "optionId": detail["options"][0]["id"]}


async def _connected_player(api: httpx.AsyncClient, coach_actor: dict[str, object]) -> dict[str, object]:
    lesson = await world.lesson(coach_actor, priceCents=500, methods=["cash"])
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at, id LIMIT 1", [lesson["offering"]["id"]])
    player = await world.player()
    made = await api.post(
        "/v1/bookings",
        headers={**await on_the_phone(player), "Idempotency-Key": uuid4().hex},
        json={"sessionId": session["id"], "playerIds": [await _player_id(player)], "method": "cash"},
    )
    assert made.status_code == 201, made.text[:200]
    return player


async def test_event_invitations_round_trip(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    camp = await _priced_camp(api, coach)
    event_id, option_id = camp["eventId"], camp["optionId"]

    player = await _connected_player(api, coach_actor)
    player_id = await _player_id(player)
    invite = (await api.post(f"{EVENTS}/{event_id}/options/{option_id}/invites", headers=_new(coach), json={"playerId": player_id})).json()
    assert invite["registrationId"] and invite["expiresAt"]
    rows = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [invite["registrationId"]])
    assert rows[0]["status"] == "invited"
    reminded = (await api.post(f"{HOST}/registrations/{invite['registrationId']}/remind-invite", headers=_new(coach), json={})).json()
    assert reminded["message"]
    cancelled = (await api.post(f"{HOST}/registrations/{invite['registrationId']}/cancel-invite", headers=_new(coach), json={})).json()
    assert cancelled["message"]
    rows = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [invite["registrationId"]])
    assert rows[0]["status"] == "withdrawn"

    held = await register_family(
        db.db,
        player,
        event_id,
        NewRegistration(player_id=player_id, option_id=option_id, photo_consent=True, method="cash"),
        f"held-{player_id}",
        None,
    )
    due = held["registration"]["id"]
    nudge = (await api.post(f"{HOST}/registrations/{due}/remind", headers=_new(coach), json={})).json()
    assert nudge["remindedAt"] and nudge["nextAllowedAt"] is None

    phone = (await api.post(f"{EVENTS}/{event_id}/options/{option_id}/phone-invites", headers=_new(coach), json={"phone": "+14155559903"})).json()
    assert (phone["ok"], phone["registrationId"], phone["inviteId"] is not None) == (True, None, True)
    newcomer = await world.player("New Kid")
    await db.db.query("UPDATE users SET phone = '+14155559903', phone_verified_at = now() WHERE id = $1", [newcomer["userId"]])
    signed = await register_family(
        db.db,
        newcomer,
        event_id,
        NewRegistration(player_id=await _player_id(newcomer), option_id=option_id, photo_consent=True, method="cash"),
        f"newcomer-{newcomer['userId']}",
        None,
    )
    assert signed["registration"]["status"] in ("held", "confirmed")

    second = (await api.post(f"{EVENTS}/{event_id}/options/{option_id}/phone-invites", headers=_new(coach), json={"phone": "+14155559904"})).json()
    dropped = await api.post(f"{HOST}/event-invites/{second['inviteId']}/cancel", headers=_new(coach), json={})
    assert dropped.status_code == 200


async def test_host_fills_a_full_camp(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Tiny Camp",
            "capacity": 1,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(3), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0, "capacity": 1}],
        },
    )
    assert created.status_code == 201, created.text
    detail = created.json()
    event_id, option_id, day_id = detail["event"]["id"], detail["options"][0]["id"], detail["days"][0]["id"]
    await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))

    first = await world.player("First Kid")
    one = await register_family(
        db.db, first, event_id, NewRegistration(player_id=await _player_id(first), option_id=option_id, photo_consent=True), f"first-{first['userId']}", None
    )
    second = await world.player("Second Kid")
    two = await register_family(
        db.db,
        second,
        event_id,
        NewRegistration(player_id=await _player_id(second), option_id=option_id, photo_consent=True),
        f"second-{second['userId']}",
        None,
    )
    assert (one["registration"]["status"], two["registration"]["status"]) == ("confirmed", "waitlisted")

    preview = (
        await api.post(
            f"{EVENTS}/{event_id}/update-preview",
            headers=coach,
            json={"capacity": 2, "options": [{"id": option_id, "label": "Whole camp", "priceCents": 0, "capacity": 2}]},
        )
    ).json()
    assert "Second Kid" in preview["names"]
    changed = (
        await api.patch(
            f"{EVENTS}/{event_id}", headers=coach, json={"capacity": 2, "options": [{"id": option_id, "label": "Whole camp", "priceCents": 0, "capacity": 2}]}
        )
    ).json()
    assert changed["event"]["capacity"] == 2
    rows = await db.db.query("SELECT status FROM event_registrations WHERE id = $1", [two["registration"]["id"]])
    assert rows[0]["status"] == "confirmed"

    first_waiver = (await api.put(f"{EVENTS}/{event_id}/waiver", headers=coach, json={"body": "Play safe v1."})).json()
    second_waiver = (await api.put(f"{EVENTS}/{event_id}/waiver", headers=coach, json={"body": "Play safe v2."})).json()
    assert first_waiver["waiver"]["id"] != second_waiver["waiver"]["id"]
    stale = await db.db.query(
        "SELECT count(*)::int AS n FROM event_registrations WHERE event_id = $1 AND (waiver_id IS NULL OR waiver_id <> $2)",
        [event_id, second_waiver["waiver"]["id"]],
    )
    assert stale[0]["n"] == 2

    plan = (await api.put(f"/v1/host/events/{event_id}/days/{day_id}/plan", headers=coach, json={"skills": ["serve", "forehand"]})).json()
    assert (plan["dayId"], plan["skills"]) == (day_id, ["forehand", "serve"])


async def test_host_marks_everyone_came(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Today Camp",
            "capacity": 8,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(2), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": [],
            "options": [{"label": "Whole camp", "priceCents": 0}],
        },
    )
    assert created.status_code == 201, created.text
    detail = created.json()
    event_id, option_id, day_id = detail["event"]["id"], detail["options"][0]["id"], detail["days"][0]["id"]
    published = await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))
    assert published.status_code == 200, published.text
    for name in ("Camper One", "Camper Two"):
        actor = await world.player(name)
        await register_family(
            db.db,
            actor,
            event_id,
            NewRegistration(player_id=await _player_id(actor), option_id=option_id, photo_consent=True),
            f"camper-{actor['userId']}",
            None,
        )
    await db.db.query("UPDATE event_days SET starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' WHERE id = $1", [day_id])
    marked = (await api.post(f"{EVENTS}/{event_id}/days/{day_id}/everyone-came", headers=_new(coach), json={})).json()
    assert marked["marked"] == 2
    present = await db.db.query("SELECT count(*)::int AS n FROM event_attendance WHERE event_day_id = $1 AND status = 'present'", [day_id])
    assert present[0]["n"] == 2
