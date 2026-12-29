import httpx

from app.core import db
from tests import world
from tests.api.people import on_the_phone, refusal
from tests.stories.test_calendar_series import _add_days as _shift

DAY = world.in_days(4)
SLOT = [0]


def _slot_time() -> str:
    SLOT[0] += 1
    return f"{6 + (SLOT[0] % 12):02d}:00"


async def _junior(parent: dict, name: str, years_ago: int) -> dict:
    kid = await world.junior(parent, name, world.now_utc().year - years_ago)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [kid["id"]])
    return kid


async def _coach(api: httpx.AsyncClient, name: str = "Alex Rivera", hitting: bool = False, coaching: bool = True) -> dict:
    coach = await world.coach(name)
    await db.db.query(
        "UPDATE providers SET private_minutes = 60, timezone = 'America/Los_Angeles', safety_status = 'verified' WHERE id = $1",
        [coach["providerId"]],
    )
    await db.db.query("UPDATE providers SET offers_hitting = $2, offers_coaching = $3 WHERE id = $1", [coach["providerId"], hitting, coaching])
    saved = await api.post("/v1/coach/courts", headers={**await on_the_phone(coach), "Idempotency-Key": f"court-side-{name}"}, json={"name": "Acorn Park"})
    assert saved.status_code == 201, saved.text[:200]
    return {"coach": coach, "phone": await on_the_phone(coach)}


async def _playing(name: str) -> dict:
    coach = await world.coach(name)
    await db.db.query("UPDATE providers SET timezone = 'America/Los_Angeles' WHERE id = $1", [coach["providerId"]])
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [coach["userId"]])
    return {"coach": coach, "phone": await on_the_phone(coach)}


async def _session(actor: dict, title: str, **over) -> dict:
    start = over.pop("startDate", DAY)
    lesson = await world.lesson(
        actor,
        kind="group",
        title=title,
        capacity=4,
        priceCents=0,
        methods=[],
        startDate=start,
        startTime=_slot_time(),
        allowOverlap=True,
        **over,
    )
    rows = await db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [lesson["offering"]["id"]])
    return {"session": rows[0]["id"], "offering": lesson["offering"]["id"]}


async def _read(api: httpx.AsyncClient, phone: dict, start: str = DAY, end: str = DAY) -> dict:
    found = await api.get("/v1/coach/calendar/days", headers=phone, params={"from": start, "to": end})
    assert found.status_code == 200, found.text[:200]
    return found.json()


def _by_title(body: dict) -> dict:
    return {i["title"]: i for d in body["days"] for i in d["items"]}


async def _seat(session_id: str, status: str, user) -> str:
    await db.db.query("UPDATE players SET tier = 'intermediate' WHERE user_id = $1", [user["userId"]])
    made = await world.booked(user, session_id, method="cash")
    booking_id = made["bookings"][0]["id"] if isinstance(made.get("bookings"), list) else made["booking"]["id"]
    if status != "confirmed":
        extra = ", offer_expires_at = now() + interval '1 day'" if status == "offered" else ""
        await db.db.query(f"UPDATE bookings SET status = $2{extra} WHERE id = $1", [booking_id, status])
    return booking_id


async def test_seat_status_maps_to_state(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    want = {}
    for status, state in [
        ("confirmed", "confirmed"),
        ("attended", "confirmed"),
        ("no_show", "confirmed"),
        ("held", "pending"),
        ("invited", "pending"),
        ("offered", "pending"),
        ("requested", "unbooked"),
        ("waitlisted", "unbooked"),
        ("cancelled", "unbooked"),
        ("declined", "unbooked"),
    ]:
        made_session = await _session(made["coach"], f"S {status}")
        await _seat(made_session["session"], status, await world.player(f"Guest {status}"))
        want[f"S {status}"] = state
    await _session(made["coach"], "S empty")
    want["S empty"] = "unbooked"
    items = _by_title(await _read(api, made["phone"]))
    assert sorted(items) == sorted(want)
    for title, state in want.items():
        assert (items[title]["state"], items[title]["side"]) == (state, "teach"), title


async def test_one_confirmed_wins_mixed_seats(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    made_session = await _session(made["coach"], "Mixed")
    for n, status in enumerate(["confirmed", "invited", "offered", "held"]):
        await _seat(made_session["session"], status, await world.player(f"Mix {n} {status}"))
    assert _by_title(await _read(api, made["phone"]))["Mixed"]["state"] == "confirmed"


async def test_cancelled_session_reports_cancelled(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    made_session = await _session(made["coach"], "Called off")
    booking_id = await _seat(made_session["session"], "confirmed", await world.player("Guest off"))
    await db.db.query("UPDATE bookings SET status = 'cancelled' WHERE id = $1", [booking_id])
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [made_session["session"]])
    item = _by_title(await _read(api, made["phone"]))["Called off"]
    assert (item["side"], item["state"], item["cancelled"]) == ("teach", "cancelled", True)


async def test_own_family_other_sides(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Side")
    me = await _playing("Sam Teacher")
    kid = await _junior(me["coach"], "Mia Teacher", 11)
    own = await _session(other["coach"], "Own booking", audience="all")
    child = await _session(other["coach"], "Child booking", audience="all")
    proxy = await _session(other["coach"], "Booked for a friend", audience="all")
    await world.booked(me["coach"], own["session"], method="cash")
    await world.booked(me["coach"], child["session"], playerIds=[kid["id"]], method="cash")
    friend = await world.player("Fran Friend")
    proxy_id = await _seat(proxy["session"], "confirmed", friend)
    await db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [proxy_id, me["coach"]["userId"]])
    items = _by_title(await _read(api, me["phone"]))

    def row(prefix: str) -> dict:
        return next(i for t, i in items.items() if t.startswith(prefix))

    assert (row("Own booking")["side"], row("Own booking")["state"]) == ("play", "confirmed")
    assert (row("Child booking")["side"], row("Child booking")["state"]) == ("family", "confirmed")
    assert (row("Booked for a friend")["side"], row("Booked for a friend")["state"]) == ("other", "confirmed")


async def test_scopes_come_from_ownership(api: httpx.AsyncClient) -> None:
    plain = await _coach(api, "Scope Coach")
    await _session(plain["coach"], "Only teaching")
    assert (await _read(api, plain["phone"]))["scopes"] == []
    other = await _coach(api, "Other Scope")
    me = await _playing("Sam Scope")
    made_session = await _session(other["coach"], "Sam plays", audience="all")
    await world.booked(me["coach"], made_session["session"], method="cash")
    assert (await _read(api, me["phone"]))["scopes"] == [
        {"key": "all", "label": "All"},
        {"key": "teach", "label": "I teach"},
        {"key": "play", "label": "I play"},
    ]


async def _camp(actor: dict, title: str, start: str, days: int = 1, capacity: int = 20, price: int = 12000) -> dict:

    end = _shift(start, days)
    created = await world.camp(
        actor,
        title=title,
        audience="all",
        methods=["venmo"],
        capacity=capacity,
        schedule={"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
        options=[{"label": "Days", "priceCents": price}],
    )
    return {"event": created["event"]["id"], "option": created["options"][0]["id"], "start": start, "end": end}


async def test_camp_sides_and_cancelled_days(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Camp")
    await api.patch("/v1/coach/pay-methods", headers=other["phone"], json={"venmoHandle": "alex-tennis"})
    me = await _playing("Sam Camp")
    kid = await _junior(me["coach"], "Mia Camp", 10)
    start = world.in_days(10)
    made = await _camp(other["coach"], "Open Camp", start, days=1)

    async def register(player_id: str) -> str:
        made_reg = await world.registered(
            me["coach"], {"event": {"id": made["event"]}, "options": [{"id": made["option"]}]}, optionId=made["option"], playerId=player_id, photoConsent=True
        )
        return made_reg["registrations"][0]["id"]

    me_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [me["coach"]["userId"]]))[0]["id"]
    mine = await register(me_id)
    kids = await register(kid["id"])
    friend = await world.player("Fran Camp")
    friend_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [friend["userId"]]))[0]["id"]
    friend_reg = await world.registered(
        friend, {"event": {"id": made["event"]}, "options": [{"id": made["option"]}]}, optionId=made["option"], playerId=friend_id, photoConsent=True
    )
    theirs = friend_reg["registrations"][0]["id"]
    await db.db.query("UPDATE event_registrations SET booked_by_user_id = $2 WHERE id = $1", [theirs, me["coach"]["userId"]])
    body = await _read(api, me["phone"], start, made["end"])
    sides = {i["link"]["registrationId"]: i["side"] for d in body["days"] for i in d["items"] if i["link"]["registrationId"]}
    assert sides == {mine: "play", kids: "family", theirs: "other"}
    assert all(i["state"] == "confirmed" for d in body["days"] for i in d["items"] if i["link"]["registrationId"])
    assert [s["key"] for s in body["scopes"]] == ["all", "teach", "play"]
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE event_id = $1", [made["event"]])
    after = await _read(api, me["phone"], start, made["end"])
    assert all(i["state"] == "cancelled" and i["cancelled"] for d in after["days"] for i in d["items"] if i["link"]["registrationId"])


async def test_family_only_and_friend_scopes(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Fam")
    me = await _playing("Sam Fam")
    kid = await _junior(me["coach"], "Mia Fam", 11)
    made_session = await _session(other["coach"], "Mia plays", audience="all")
    await world.booked(me["coach"], made_session["session"], playerIds=[kid["id"]], method="cash")
    result = await _read(api, me["phone"])
    assert result["scopes"] == []
    assert [i["side"] for d in result["days"] for i in d["items"]] == ["family"]
    friend = await world.player("Fran Fam")
    proxy = await _session(other["coach"], "For a friend", audience="all")
    proxy_id = await _seat(proxy["session"], "confirmed", friend)
    await db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [proxy_id, me["coach"]["userId"]])
    again = await _read(api, me["phone"])
    assert [i["side"] for d in again["days"] for i in d["items"] if i["title"].startswith("For a friend")] == ["other"]


async def test_chips_and_hitting_scope(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Chip")
    me = await _playing("Sam Chip")
    made_session = await _session(other["coach"], "Sam plays", audience="all")
    await world.booked(me["coach"], made_session["session"], method="cash")
    found = await api.get("/v1/calendar", headers=me["phone"], params={"from": DAY, "to": DAY})
    assert [(c["key"], c["label"]) for c in found.json()["chips"]] == [("all", "All"), ("teach", "I teach"), ("me", "I play")]
    assert [(c["key"], c["label"]) for c in (await _read(api, me["phone"]))["scopes"]] == [("all", "All"), ("teach", "I teach"), ("play", "I play")]
    pat = await _playing("Pat Chip")
    await db.db.query("UPDATE providers SET offers_hitting = true, offers_coaching = false WHERE id = $1", [pat["coach"]["providerId"]])
    pat_session = await _session(other["coach"], "Pat plays", audience="all")
    await world.booked(pat["coach"], pat_session["session"], method="cash")
    chips = (await api.get("/v1/calendar", headers=pat["phone"], params={"from": DAY, "to": DAY})).json()["chips"]
    assert [c["label"] for c in chips] == ["All", "Paid hitting", "I play"]
    assert [c["label"] for c in (await _read(api, pat["phone"]))["scopes"]] == ["All", "Paid hitting", "I play"]


async def test_event_day_teach_states(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    await api.patch("/v1/coach/pay-methods", headers=made["phone"], json={"venmoHandle": "alex-tennis"})
    dave = await world.player("Dave Camp")
    noah = await world.junior(dave, "Noah Camp", world.now_utc().year - 10)
    await db.db.query("UPDATE players SET tier = 'green_ball' WHERE id = $1", [noah["id"]])
    start = world.in_days(10)
    camp = await _camp(made["coach"], "Winter Camp", start, days=2, capacity=10, price=24000)
    day_ids = [r["id"] for r in await db.db.query("SELECT id FROM event_days WHERE event_id = $1 ORDER BY starts_at", [camp["event"]])]
    signed = await world.registered(
        dave, {"event": {"id": camp["event"]}, "options": [{"id": camp["option"]}]}, optionId=camp["option"], playerId=noah["id"], photoConsent=True
    )
    await db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [signed["registrations"][0]["id"], day_ids[1:]])
    await db.db.query("UPDATE event_days SET status = 'cancelled' WHERE id = $1", [day_ids[2]])
    body = await _read(api, made["phone"], start, camp["end"])
    by_day = {i["link"]["dayId"]: i for d in body["days"] for i in d["items"] if i["link"]["dayId"]}
    assert (by_day[day_ids[0]]["side"], by_day[day_ids[0]]["state"]) == ("teach", "unbooked")
    assert (by_day[day_ids[1]]["side"], by_day[day_ids[1]]["state"]) == ("teach", "confirmed")
    assert (by_day[day_ids[2]]["side"], by_day[day_ids[2]]["state"], by_day[day_ids[2]]["cancelled"]) == ("teach", "cancelled", True)


async def test_no_player_row_is_play(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Row")
    me = await _playing("Sam Row")
    made_session = await _session(other["coach"], "No player row", audience="all")
    stranger = await world.player("Sol Row")
    booking_id = await _seat(made_session["session"], "confirmed", stranger)
    await db.db.query("UPDATE bookings SET player_id = NULL, booked_by_user_id = $2 WHERE id = $1", [booking_id, me["coach"]["userId"]])
    items = {i["title"]: i for d in (await _read(api, me["phone"]))["days"] for i in d["items"]}
    item = next(i for t, i in items.items() if t.startswith("No player row"))
    assert (item["side"], item["state"]) == ("play", "confirmed")
    assert [s["key"] for s in (await _read(api, me["phone"]))["scopes"]] == ["all", "teach", "play"]


async def test_own_cancelled_keeps_side(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Off")
    me = await _playing("Sam Off")
    made_session = await _session(other["coach"], "Called off own", audience="all")
    await world.booked(me["coach"], made_session["session"], method="cash")
    await db.db.query("UPDATE sessions SET status = 'cancelled' WHERE id = $1", [made_session["session"]])
    items = {i["title"]: i for d in (await _read(api, me["phone"]))["days"] for i in d["items"]}
    item = next(i for t, i in items.items() if t.startswith("Called off own"))
    assert (item["side"], item["state"], item["cancelled"]) == ("play", "cancelled", True)


async def test_non_owned_statuses_show_nothing(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Own")
    me = await _playing("Sam Own")
    for status in ["invited", "requested", "waitlisted", "held", "offered"]:
        made_session = await _session(other["coach"], f"Own {status}", audience="all")
        await world.booked(me["coach"], made_session["session"], method="cash")
        await db.db.query(
            "UPDATE bookings SET status = $2 WHERE session_id = $1 AND booked_by_user_id = $3", [made_session["session"], status, me["coach"]["userId"]]
        )
    assert [i for d in (await _read(api, me["phone"]))["days"] for i in d["items"]] == []


async def test_child_chips_and_scopes(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Kid")
    me = await _playing("Sam Kid")
    kid = await _junior(me["coach"], "Mia Kid", 11)
    own = await _session(other["coach"], "Sam plays", audience="all")
    await world.booked(me["coach"], own["session"], method="cash")
    found = await api.get("/v1/calendar", headers=me["phone"], params={"from": DAY, "to": DAY})
    assert [c["key"] for c in found.json()["chips"]] == ["all", "teach", "me", kid["id"]]
    assert [c["key"] for c in (await _read(api, me["phone"]))["scopes"]] == ["all", "teach", "play"]


async def test_only_child_chips_without_scopes(api: httpx.AsyncClient) -> None:
    me = await _playing("Sam Only")
    kid = await _junior(me["coach"], "Mia Only", 11)
    found = await api.get("/v1/calendar", headers=me["phone"], params={"from": DAY, "to": DAY})
    assert [c["key"] for c in found.json()["chips"]] == ["all", "teach", kid["id"]]
    assert (await _read(api, me["phone"]))["scopes"] == []


async def test_shape_keys_and_note_privacy(api: httpx.AsyncClient) -> None:
    made = await _coach(api)
    made_session = await _session(made["coach"], "Shape check")
    await _seat(made_session["session"], "confirmed", await world.player("Guest Shape"))
    await api.post(
        "/v1/coach/time-off",
        headers={**made["phone"], "Idempotency-Key": "off-shape-1"},
        json={"date": DAY, "startTime": "20:00", "endTime": "21:00", "weekly": False, "note": "private note"},
    )
    body = await _read(api, made["phone"])
    assert sorted(body) == ["days", "scopes", "timezone", "title", "today"]
    day = body["days"][0]
    assert sorted(day) == ["addStart", "blocks", "canAdd", "date", "emptyText", "isToday", "items", "title"]
    assert sorted(day["items"][0]) == [
        "alerts",
        "cancelReason",
        "cancelled",
        "dayText",
        "droppedWho",
        "endsAt",
        "id",
        "invitees",
        "isInvite",
        "kind",
        "kindLabel",
        "link",
        "notPaid",
        "open",
        "payTag",
        "photoUrl",
        "place",
        "side",
        "startsAt",
        "state",
        "statusLabel",
        "timeText",
        "title",
        "wasCancelled",
        "who",
    ]
    assert len(day["blocks"]) == 1
    assert sorted(day["blocks"][0]) == ["endsAt", "hasNote", "id", "repeatText", "startsAt", "timeText", "title", "weekly"]
    assert "private note" not in str(body)
    assert "side" not in day["blocks"][0] and "state" not in day["blocks"][0]


async def test_days_provider_only_range_limits(api: httpx.AsyncClient) -> None:
    player = await world.player("Dave Days")
    denied = await api.get("/v1/coach/calendar/days", headers=await on_the_phone(player), params={"from": DAY, "to": DAY})
    assert denied.status_code == 403
    made = await _coach(api)
    long = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": DAY, "to": world.in_days(46)})
    assert refusal(long)[2] == "range_invalid"
    wide = await api.get("/v1/coach/calendar/days", headers=made["phone"], params={"from": DAY, "to": world.in_days(45)})
    assert len(wide.json()["days"]) == 42


async def test_no_ids_beyond_links(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Ids")
    me = await _playing("Sam Ids")
    kid = await _junior(me["coach"], "Mia Ids", 11)
    friend = await world.player("Fran Ids")
    friend_id = (await db.db.query("SELECT id FROM players WHERE user_id = $1", [friend["userId"]]))[0]["id"]
    kid_session = await _session(other["coach"], "Kid day", audience="all")
    await world.booked(me["coach"], kid_session["session"], playerIds=[kid["id"]], method="cash")
    friend_session = await _session(other["coach"], "Friend day", audience="all", startDate=world.in_days(5))
    proxy_id = await _seat(friend_session["session"], "confirmed", friend)
    await db.db.query("UPDATE bookings SET booked_by_user_id = $2 WHERE id = $1", [proxy_id, me["coach"]["userId"]])
    wide = await _read(api, me["phone"], DAY, world.in_days(6))
    text = str(wide)
    for secret in (kid["id"], friend["userId"], friend_id, me["coach"]["userId"]):
        assert secret not in text
    narrow = await _read(api, me["phone"])
    assert next(i for d in wide["days"] for i in d["items"] if i["title"].startswith("Kid day"))["side"] == "family"
    assert next(i for d in narrow["days"] for i in d["items"] if i["title"].startswith("Kid day"))["side"] == "family"


async def test_list_days_agree_on_sides(api: httpx.AsyncClient) -> None:
    other = await _coach(api, "Other Agree")
    me = await _playing("Sam Agree")
    await api.post("/v1/coach/courts", headers={**me["phone"], "Idempotency-Key": "court-agree-1"}, json={"name": "Sam Court"})
    kid = await _junior(me["coach"], "Mia Agree", 11)
    mine = await _session(me["coach"], "My own lesson")
    await _seat(mine["session"], "confirmed", await world.player("Guest Agree"))
    own = await _session(other["coach"], "I play here", audience="all")
    child = await _session(other["coach"], "Mia plays here", audience="all")
    await world.booked(me["coach"], own["session"], method="cash")
    await world.booked(me["coach"], child["session"], playerIds=[kid["id"]], method="cash")
    days = {i["id"]: i["side"] for d in (await _read(api, me["phone"]))["days"] for i in d["items"]}
    listed = (await api.get("/v1/calendar", headers=me["phone"], params={"from": DAY, "to": DAY})).json()["items"]
    whose = {i["id"]: i["whose"]["key"] for i in listed}
    assert whose == {i: {"teach": "teach", "play": "me", "family": kid["id"]}[days[i]] for i in whose}
