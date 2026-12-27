from uuid import uuid4

import httpx

from app.core import db
from app.domains.chat.service import adult_group as groups
from app.domains.students.service.my_coaches import join_coach
from tests import world
from tests.api.people import on_the_phone

CLIENTS = "/v1/coach/clients"
INVITES = "/v1/coach/client-invites"
GROUPS = "/v1/coach/groups"
COACHES = "/v1/me/coaches"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


async def _client_of(coach: dict, player: dict) -> str:
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [coach["providerId"]])
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    await join_coach(player, prow["code"], plrow["id"])
    return plrow["id"]


async def test_student_page_camp_over_flag(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Cora Camps")
    headers = await on_the_phone(teacher)
    player = await world.player("Cam Camper")
    player_id = await _client_of(teacher, player)
    camp = await world.camp(teacher)
    await world.registered(player, camp)
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert [c["over"] for c in page["camps"]] == [False]
    await database.query(
        "UPDATE event_days SET date = date - interval '30 days', starts_at = starts_at - interval '30 days',"
        " ends_at = ends_at - interval '30 days' WHERE event_id = $1",
        [camp["event"]["id"]],
    )
    past = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert [c["over"] for c in past["camps"]] == [True]


async def test_student_page_kinds_chats_and_child_labels(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Holly Header")
    headers = await on_the_phone(teacher)
    player = await world.player("Abe Adult")
    player_id = await _client_of(teacher, player)
    lesson = await world.lesson(teacher, kind="private", capacity=1, priceCents=0, audience="adults")
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    await world.booked(player, session["id"])
    camp = await world.camp(teacher)
    await world.registered(player, camp)
    crew = await groups.new_group(teacher, {"requestId": f"req-{uuid4().hex[:8]}", "name": "Crew", "userIds": [player["userId"]]})
    drills = await groups.new_group(teacher, {"requestId": f"req-{uuid4().hex[:8]}", "name": "Drills", "userIds": []})
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert page["ageText"] is None
    assert [r["kind"] for r in page["lessons"] if r["eventId"] is None] == ["private"]
    assert {r["kind"] for r in page["lessons"] if r["eventId"] is not None} == {"camp"}
    assert [r["kind"] for r in page["camps"]] == ["camp"]
    assert [(c["threadId"], c["title"]) for c in page["groupChats"]] == [(crew["threadId"], "Crew")]
    assert page["groupChats"][0]["kind"] == "adult_group"
    assert [(c["threadId"], c["title"]) for c in page["addableGroupChats"]] == [(drills["threadId"], "Drills")]
    parent = await world.player("Pam Parent")
    kid = await world.junior(parent, "Kim Kid", 2013)
    [kidrow] = await database.query("SELECT id FROM players WHERE id = $1", [kid["id"]])
    [prow] = await database.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(parent, prow["code"], kidrow["id"])
    kid_page = (await api.get(f"{CLIENTS}/{kidrow['id']}", headers=headers)).json()
    assert kid_page["ageText"] is not None and kid_page["ageText"].startswith("Age ")
    assert kid_page["contactName"] == "Pam Parent"


async def test_a_coach_keeps_a_client_list(api: httpx.AsyncClient) -> None:
    other = await on_the_phone(await world.coach())
    player = await world.player("Robin Client")
    teacher = await world.coach("Coach List")
    headers = await on_the_phone(teacher)
    player_id = await _client_of(teacher, player)
    listed = (await api.get(CLIENTS, headers=headers)).json()
    assert [row["playerId"] for row in listed["items"]] == [player_id]
    found = (await api.post(f"{CLIENTS}/search", headers=headers, json={"search": "robin"})).json()
    assert [row["playerId"] for row in found["items"]] == [player_id]
    assert (await api.post(f"{CLIENTS}/search", headers=headers, json={"search": "nobody here"})).json()["items"] == []
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert page["playerId"] == player_id
    assert (await api.patch(f"{CLIENTS}/{player_id}", headers=headers, json={"note": "  Strong forehand  "})).status_code == 204
    assert (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()["notes"] == "Strong forehand"
    assert (await api.patch(f"{CLIENTS}/{player_id}", headers=headers, json={"status": "archived"})).status_code == 204
    assert (await api.get(CLIENTS, headers=headers)).json()["items"] == []
    assert [row["playerId"] for row in (await api.get(CLIENTS, headers=headers, params={"includeArchived": "true"})).json()["items"]] == [player_id]
    assert (await api.delete(f"{CLIENTS}/{player_id}", headers=headers)).status_code == 204
    assert [row["status"] for row in (await api.get(CLIENTS, headers=headers, params={"includeArchived": "true"})).json()["items"]] == ["archived"]
    assert (await api.get(CLIENTS, headers=other)).json()["items"] == []


async def test_invited_contacts_wait_their_turn(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    added = (await api.post(INVITES, headers=_new(coach), json={"contacts": [{"name": "Maya Chen", "email": "maya@example.com"}]})).json()
    assert (added["added"], added["duplicates"]) == (1, 0)
    again = (await api.post(INVITES, headers=_new(coach), json={"text": "Maya Chen, maya@example.com"})).json()
    assert (again["added"], again["duplicates"]) == (0, 1)
    preview = (await api.post(f"{INVITES}/preview", headers=coach, json={"text": "Sam Lee\t(415) 555-0100\nJust A Name"})).json()
    assert ([row["name"] for row in preview["rows"]], preview["skipped"]) == (["Sam Lee"], ["Just A Name"])
    assert (preview["ready"], preview["repeated"], preview["already"]) == (1, 0, 0)
    counted = (
        await api.post(
            f"{INVITES}/preview",
            headers=coach,
            json={"text": "Maya Chen, maya@example.com\nSam Lee, (415) 555-0100\nSam Lee, (415) 555-0100\nNobody Here"},
        )
    ).json()
    assert (counted["ready"], counted["repeated"], counted["already"]) == (1, 1, 1)
    assert counted["skipped"] == ["Nobody Here"]
    pending = (await api.get(INVITES, headers=coach)).json()["items"]
    assert len(pending) == 1
    assert (await api.delete(f"{INVITES}/{pending[0]['id']}", headers=coach)).status_code == 204
    assert (await api.get(INVITES, headers=coach)).json()["items"] == []


async def test_a_coach_groups_players(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    player = await world.player("Gus Group")
    [plrow] = await db.db.query("SELECT id FROM players WHERE user_id = $1", [player["userId"]])
    await _client_of(teacher, player)
    made = (await api.post(GROUPS, headers=_new(coach), json={"name": "Saturday drills", "playerIds": [plrow["id"]]})).json()
    assert (made["groupId"][:4], bool(made["threadId"])) == ("grp_", True)
    person = (await api.get(f"/v1/coach/players/{plrow['id']}", headers=coach)).json()
    assert (person["playerId"], person["removed"]) == (plrow["id"], False)
    renamed = await api.patch(f"{GROUPS}/{made['groupId']}", headers=coach, json={"name": "Sunday crew"})
    assert renamed.status_code == 204
    assert (await api.post(f"{GROUPS}/{made['groupId']}/members/remove", headers=_new(coach), json={"playerIds": [plrow["id"]]})).status_code == 204
    assert (await api.post(f"{GROUPS}/{made['groupId']}/members", headers=_new(coach), json={"playerIds": [plrow["id"]]})).status_code == 204
    assert (await api.delete(f"{GROUPS}/{made['groupId']}", headers=coach)).status_code == 204


async def test_invites_bring_people_to_lessons(api: httpx.AsyncClient) -> None:
    teacher = await world.coach()
    coach = await on_the_phone(teacher)
    page = (await api.get("/v1/coach/invite-page", headers=coach)).json()
    assert (page["inviteUrl"].startswith("http"), page["pending"]) == (True, [])
    player = await world.player("Ivy Invite")
    player_id = await _client_of(teacher, player)
    targets = (await api.get(f"{CLIENTS}/{player_id}/invite-targets", headers=coach)).json()
    assert targets["player"]["id"] == player_id
    offer = await world.lesson(teacher)
    sent = (await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "offeringId": offer["offering"]["id"]})).json()
    assert sent["sent"] >= 0
    texted = (await api.post("/v1/coach/text-invites", headers=_new(coach), json={"people": [{"name": "Jo", "phone": "+14155550005"}]})).json()
    assert (texted["invited"], texted["texted"]) == (1, 1)


async def test_people_join_and_leave_coaches(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Coach Join")
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    player = await on_the_phone(await world.player("Joe Joiner"))
    joined = (await api.post(COACHES, headers=_new(player), json={"code": prow["code"]})).json()
    assert (joined["providerName"], joined["invitedLessons"], joined["invitedEvents"]) == ("Coach Join", 0, 0)
    mine = (await api.get(COACHES, headers=player)).json()["items"]
    assert [row["providerId"] for row in mine] == [teacher["providerId"]]
    assert (await api.delete(f"{COACHES}/{teacher['providerId']}", headers=player)).status_code == 204
    assert (await api.get(COACHES, headers=player)).json()["items"] == []


async def _thread_invite_cards(api: httpx.AsyncClient, headers: dict[str, str]) -> list[dict]:
    threads = (await api.get("/v1/threads", headers=headers)).json()["items"]
    cards = []
    for thread in threads:
        if thread["kind"] != "direct":
            continue
        messages = (await api.get(f"/v1/threads/{thread['id']}/messages", headers=headers)).json()["messages"]
        cards.extend(m for m in messages if (m.get("update") or {}).get("kind") == "invite")
    return cards


async def test_invite_makes_real_session_invite(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    player = await world.player("Maya Chen")
    headers = await on_the_phone(player)
    player_id = await _client_of(teacher, player)
    offer = await world.lesson(teacher, kind="group", capacity=6, priceCents=2500, audience="adults", title="Friday Group", methods=["cash"])
    [session] = await database.query("SELECT id FROM sessions WHERE offering_id = $1 ORDER BY starts_at LIMIT 1", [offer["offering"]["id"]])
    sent = await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "offeringId": offer["offering"]["id"]})
    assert (sent.status_code, sent.json()) == (201, {"sent": 1, "skipped": []})
    [booking] = await database.query("SELECT status, offer_expires_at FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], player_id])
    assert booking["status"] == "invited" and booking["offer_expires_at"] is not None
    [card] = [c for c in (await api.get("/v1/todo", headers=headers)).json()["cards"] if c["kind"] == "invite"]
    assert [a["label"] for a in card["actions"]] == ["Accept", "Decline"]
    assert await _thread_invite_cards(api, headers) != []
    assert await _thread_invite_cards(api, coach) != []
    assert (await api.post("/v1/bookings", headers=_new(headers), json={"sessionId": session["id"]})).status_code == 409
    assert (await api.post("/v1/bookings", headers=_new(headers), json={"sessionId": session["id"], "waitlistPlayerIds": [player_id]})).status_code == 409
    [count] = await database.query("SELECT count(*)::int AS n FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], player_id])
    [still] = await database.query("SELECT status FROM bookings WHERE session_id = $1 AND player_id = $2", [session["id"], player_id])
    assert (count["n"], still["status"]) == (1, "invited")
    twice = await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "offeringId": offer["offering"]["id"]})
    assert twice.json() == {"sent": 0, "skipped": [{"name": "Maya Chen", "reason": "Already signed up"}]}


async def test_invite_reaches_each_child(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    parent = await world.player("Dave Dad")
    await database.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    noah = await world.junior(parent, "Noah Dad", 2015)
    leo = await world.junior(parent, "Leo Dad", 2017)
    [prow] = await database.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(parent, prow["code"], noah["id"])
    await join_coach(parent, prow["code"], leo["id"])
    offer = await world.lesson(teacher, kind="group", capacity=6, priceCents=0, audience="juniors", title="Friday Group")
    sent = await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [noah["id"], leo["id"]], "offeringId": offer["offering"]["id"]})
    assert (sent.status_code, sent.json()["sent"]) == (201, 2)
    rows = await database.query(
        "SELECT player_id AS player, b.status AS status FROM bookings b JOIN sessions s ON s.id = b.session_id WHERE s.offering_id = $1 ORDER BY player",
        [offer["offering"]["id"]],
    )
    assert sorted((r["player"], r["status"]) for r in rows) == sorted([(leo["id"], "invited"), (noah["id"], "invited")])


async def test_invite_starts_chat_with_stranger(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    player = await world.player("Omar Odd")
    headers = await on_the_phone(player)
    player_id = await _client_of(teacher, player)
    assert await _thread_invite_cards(api, headers) == []
    offer = await world.lesson(teacher, kind="group", capacity=6, priceCents=0, audience="adults", title="Friday Group")
    sent = await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "offeringId": offer["offering"]["id"]})
    assert (sent.status_code, sent.json()) == (201, {"sent": 1, "skipped": []})
    assert await _thread_invite_cards(api, headers) != []


async def test_invite_makes_real_camp_invite(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Alex Rivera")
    coach = await on_the_phone(teacher)
    player = await world.player("Maya Chen")
    player_id = await _client_of(teacher, player)
    camp = await world.camp(teacher, methods=["cash"], options=[{"label": "Whole camp", "priceCents": 30000}, {"label": "One day", "priceCents": 10000}])
    [cheap] = await database.query("SELECT id FROM event_options WHERE event_id = $1 AND price_cents = 10000", [camp["event"]["id"]])
    targets = (await api.get(f"{CLIENTS}/{player_id}/invite-targets", headers=coach)).json()
    [camped] = [e for e in targets["events"] if e["eventId"] == camp["event"]["id"]]
    assert (camped["priceText"], camped["optionId"]) == ("$100", cheap["id"])
    sent = await api.post("/v1/coach/invites", headers=_new(coach), json={"playerIds": [player_id], "eventId": camp["event"]["id"]})
    assert (sent.status_code, sent.json()) == (201, {"sent": 1, "skipped": []})
    [reg] = await database.query("SELECT status, option_id FROM event_registrations WHERE event_id = $1 AND player_id = $2", [camp["event"]["id"], player_id])
    assert (reg["status"], reg["option_id"]) == ("invited", cheap["id"])


async def test_student_page_not_paid_rows(api: httpx.AsyncClient, database: db.Db) -> None:
    teacher = await world.coach("Nina Notpaid")
    headers = await on_the_phone(teacher)
    player = await world.player("Ken Kid")
    player_id = await _client_of(teacher, player)
    first = await world.lesson(teacher, kind="private", capacity=1, priceCents=6000, audience="adults", methods=["cash"], title="Private lesson")
    [one] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [first["offering"]["id"]])
    placed = await world.booked(player, one["id"], method="cash")
    await database.query("UPDATE bookings SET payment_status = 'due', balance_due_cents = 6000 WHERE id = $1", [placed["booking"]["id"]])
    second = await world.lesson(
        teacher, kind="private", capacity=1, priceCents=3500, audience="adults", methods=["cash"], startTime="19:00", title="Private lesson"
    )
    [two] = await database.query("SELECT id FROM sessions WHERE offering_id = $1", [second["offering"]["id"]])
    sent = await world.booked(player, two["id"], method="cash")
    await database.query(
        "UPDATE bookings SET payment_status = 'due', balance_due_cents = 3500, sent_method = 'venmo', sent_at = now(), sent_cents = 3500 WHERE id = $1",
        [sent["booking"]["id"]],
    )
    page = (await api.get(f"{CLIENTS}/{player_id}", headers=headers)).json()
    assert page["notPaid"]["amountCents"] == 9500
    assert page["notPaid"]["text"] == "$95 not paid"
    by_id = {r["bookingId"]: r for r in page["notPaid"]["rows"]}
    due_row = by_id[placed["booking"]["id"]]
    reported_row = by_id[sent["booking"]["id"]]
    assert (due_row["title"], due_row["amountCents"], due_row["reportedText"]) == ("Private lesson", 6000, None)
    assert (reported_row["title"], reported_row["amountCents"]) == ("Private lesson", 3500)
    assert due_row["path"] is not None and reported_row["path"] is not None
    assert reported_row["reportedText"] == "Ken says it’s paid"
    assert (reported_row["markPaidConfirm"], reported_row["markPaidMethods"]) == (
        "Mark Ken Kid\u2019s $35 for Private lesson paid? How did they pay?",
        ["venmo", "cash"],
    )
    assert "paid" not in due_row["whenText"].lower() and "paid" not in reported_row["whenText"].lower()
    assert due_row["markPaidMethods"] != [] and due_row.get("receivedConfirm") is None


async def test_a_bill_for_two_children_names_both(api: httpx.AsyncClient) -> None:
    teacher = await world.coach("Nina Notpaid")
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    leo = await world.junior(parent, "Leo Kim", 2016)
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    clinic = await world.lesson(teacher, kind="group", capacity=6, priceCents=2500, audience="juniors", methods=["cash"], title="Little Aces")
    [session] = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [clinic["offering"]["id"]])
    await world.booked(parent, session["id"], playerIds=[noah["id"], leo["id"]], method="cash")
    page = (await api.get(f"{CLIENTS}/{noah['id']}", headers=await on_the_phone(teacher))).json()
    assert [(r["title"], r["amountCents"]) for r in page["notPaid"]["rows"]] == [("Little Aces · Noah and Leo", 5000)]
    [row] = page["notPaid"]["rows"]
    assert (row["markPaidMethods"], row["path"].split("/")[1]) == ([], "money"), "one tap here would record one child of a bill for two"
    [coming] = [r for r in page["comingUp"]["rows"] if r["bookingId"] == row["bookingId"]]
    assert (coming["amountCents"], coming["markPaidMethods"]) == (2500, ["cash"])


async def _invite_camp(api: httpx.AsyncClient) -> tuple[dict[str, str], str, str]:
    teacher = await world.coach("Alex Rivera")
    assert teacher["providerId"] is not None
    await db.db.query("UPDATE providers SET safety_status = 'verified' WHERE id = $1", [teacher["providerId"]])
    coach = await on_the_phone(teacher)
    parent = await world.player("Dave Kim")
    noah = await world.junior(parent, "Noah Kim", 2015)
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE id = $1", [noah["id"]])
    await _client_of(teacher, parent)
    [prow] = await db.db.query("SELECT invite_code AS code FROM providers WHERE id = $1", [teacher["providerId"]])
    await join_coach(parent, prow["code"], noah["id"])
    camp = await world.camp(
        teacher,
        title="Junior Camp",
        audience="juniors",
        methods=["cash"],
        schedule={"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Whole camp", "priceCents": 15000}],
    )
    return coach, noah["id"], camp["event"]["id"]


async def _invite_days(api: httpx.AsyncClient, coach: dict[str, str], player_id: str, event_id: str) -> tuple[str, str]:
    targets = (await api.get(f"{CLIENTS}/{player_id}/invite-targets", headers=coach)).json()
    [camped] = [e for e in targets["events"] if e["eventId"] == event_id]
    return camped["dateText"], camped["whenText"]


async def test_invite_targets_skip_cancelled_camp_day(api: httpx.AsyncClient) -> None:
    from app.shared.events_format import event_days_label

    coach, noah_id, event_id = await _invite_camp(api)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [days[1]["id"]])
    want = f"{event_days_label([world.in_days(2), world.in_days(4)])} · 9 AM–noon"
    assert await _invite_days(api, coach, noah_id, event_id) == (want, want)


async def test_invite_targets_name_full_camp_span(api: httpx.AsyncClient) -> None:
    from app.shared.events_format import event_date_range

    coach, noah_id, event_id = await _invite_camp(api)
    want = f"{event_date_range(world.in_days(2), world.in_days(4))} · 9 AM–noon"
    assert await _invite_days(api, coach, noah_id, event_id) == (want, want)


async def test_invite_targets_name_last_day_left(api: httpx.AsyncClient) -> None:
    from datetime import date

    from app.shared.events_format import event_days_label

    coach, noah_id, event_id = await _invite_camp(api)
    days = await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [event_id])
    assert len(days) == 3
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = ANY($1)", [[days[0]["id"], days[1]["id"]]])
    last = world.in_days(4)
    want = f"{date.fromisoformat(last).strftime('%a')}, {event_days_label([last])} · 9 AM–noon"
    assert await _invite_days(api, coach, noah_id, event_id) == (want, want)
