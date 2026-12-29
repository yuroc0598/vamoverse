from datetime import datetime

import httpx

from app.core import db as _db
from tests import world
from tests.api.people import on_the_phone
from tests.stories import people as help


def _day(n: int) -> str:
    return world.day_text(n)


async def _coach(api: httpx.AsyncClient) -> tuple[dict, dict]:
    teacher, headers = await help.coach()
    await help.pay_methods(api, headers)
    return teacher, headers


async def _pay_cards(api: httpx.AsyncClient, person: dict) -> list[dict]:
    seen = await api.get("/v1/todo", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return [c for c in seen.json()["cards"] if c["kind"] == "pay"]


async def _todo(api: httpx.AsyncClient, person: dict) -> dict:
    seen = await api.get("/v1/todo", headers=await on_the_phone(person))
    assert seen.status_code == 200, seen.text[:200]
    return seen.json()


async def _calendar_badge(api: httpx.AsyncClient, person: dict) -> int | None:
    me = await api.get("/v1/auth/session", headers=await on_the_phone(person))
    assert me.status_code == 200, me.text[:200]
    body = me.json()
    assert [t["badge"] for t in body["tabs"] if t["key"] == "calendar"] == [None]
    return body["chatBadge"]["todo"] or None


async def test_cash_lesson_is_todo_before_start(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    session = await help.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["cash", "venmo"], startDate=world.in_days(5))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, session, method="cash")
    [bill] = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()["items"]
    assert bill["bookingId"] == made["booking"]["id"] and bill["atCourt"] is True and bill["whose"] == ""
    assert bill["dueText"].startswith("Bring $60 cash")
    assert len(await _pay_cards(api, maya)) == 1
    assert (await _todo(api, maya))["badge"] == 1
    assert await _calendar_badge(api, maya) == 1
    await help.started(session)
    owed = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(maya))).json()["items"]
    assert next(i for i in owed if i["bookingId"] == made["booking"]["id"])["atCourt"] is False
    assert len(await _pay_cards(api, maya)) == 1


async def test_venmo_and_cash_are_todo(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    cash = await help.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["cash", "venmo"], startDate=world.in_days(5))
    card = await help.series(teacher, title="Cardio", capacity=4, priceCents=2500, methods=["cash", "venmo"], startDate=world.in_days(6))
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, cash, method="cash")
    await help.book(api, maya, card, method="venmo")
    assert [c["text"] for c in await _pay_cards(api, maya)] == [
        f"You need to pay Alex $60 for Clinic on {_day(5)}.",
        f"You need to pay Alex $25 for Cardio on {_day(6)}.",
    ]


async def test_own_name_absent_kid_name_kept(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    juniors = await help.series(teacher, title="Juniors", audience="juniors", capacity=4, priceCents=3000, methods=["venmo"], startDate=world.in_days(5))
    dave, _ = await help.player("Dave Kim")
    [mia] = await help.kids(dave, ("Mia Kim",), tier="green_ball")
    await help.book(api, dave, juniors, playerIds=[mia["id"]], method="venmo")
    [card] = await _pay_cards(api, dave)
    assert card["text"] == f"You need to pay Alex $30 for Mia’s Juniors on {_day(5)}."
    assert "Dave" not in card["text"]
    solo = await help.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startDate=world.in_days(6))
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, solo, method="venmo")
    [mine] = await _pay_cards(api, maya)
    assert mine["text"] == f"You need to pay Alex $60 for Clinic on {_day(6)}."
    assert "Maya" not in mine["text"] and "(" not in mine["text"]


async def test_single_child_possessive_never_doubled(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    dave, _ = await help.player("Dave Kim")
    [mia, leo] = await help.kids(dave, ("Mia Kim", "Leo Kim"), tier="green_ball")

    async def juniors(title: str, price: int, day: int) -> str:
        return await help.series(teacher, title=title, audience="juniors", capacity=6, priceCents=price, methods=["venmo"], startDate=world.in_days(day))

    dev = await juniors("Junior Development (10–14)", 3500, 5)
    owned = await juniors("Mia’s Clinic", 3000, 6)
    camp = await juniors("Camp Day", 2500, 7)
    await help.book(api, dave, dev, playerIds=[leo["id"]], method="venmo")
    await help.book(api, dave, owned, playerIds=[mia["id"]], method="venmo")
    await help.book(api, dave, camp, playerIds=[mia["id"], leo["id"]], method="venmo")
    texts = [c["text"] for c in await _pay_cards(api, dave)]
    assert f"You need to pay Alex $35 for Leo’s Junior Development (10–14) on {_day(5)}." in texts
    assert f"You need to pay Alex $30 for Mia’s Clinic on {_day(6)}." in texts
    assert len([t for t in texts if "Camp Day" in t]) == 1
    assert not any("Mia’s Mia’s" in t or "Leo’s Leo’s" in t for t in texts)


async def test_single_child_from_relationship_not_names(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    dave, _ = await help.player("Dave Kim")
    first = await world.junior(dave, "Mia Kim", 2014)
    second = await world.junior(dave, "Ava Kim", 2015)
    assert first["id"] != second["id"]
    await _db.db.query("UPDATE players SET tier = 'intermediate' WHERE id IN ($1, $2)", [first["id"], second["id"]])

    async def series(title: str, price: int, day: int) -> str:
        return await help.series(teacher, title=title, audience="all", capacity=6, priceCents=price, methods=["venmo"], startDate=world.in_days(day))

    twins = await series("Twin Camp", 2500, 5)
    alone = await series("Solo Clinic", 3000, 6)
    mixed = await series("Family Camp", 2000, 7)
    adult = await series("Adult Hour", 4000, 8)
    await help.book(api, dave, twins, playerIds=[first["id"], second["id"]], method="venmo")
    await help.book(api, dave, alone, playerIds=[first["id"]], method="venmo")
    await help.book(api, dave, mixed, playerIds=[(await help.player_id(dave["userId"])), second["id"]], method="venmo")
    lent = await help.book(api, dave, adult, playerIds=[first["id"]], method="venmo")
    ann, _ = await help.player("Ann Adult")
    await _db.db.query("UPDATE bookings SET player_id = $2 WHERE id = $1", [lent["bookings"][0]["id"], await help.player_id(ann["userId"])])
    texts = [c["text"] for c in await _pay_cards(api, dave)]

    def find(title):
        return [t for t in texts if title in t]

    assert find("Solo Clinic") == [f"You need to pay Alex $30 for Mia’s Solo Clinic on {_day(6)}."]
    assert len(find("Twin Camp")) == 1 and "’s" not in find("Twin Camp")[0]
    assert len(find("Family Camp")) == 1 and "’s" not in find("Family Camp")[0]
    assert len(find("Adult Hour")) == 1 and "’s" not in find("Adult Hour")[0]


async def test_generic_titles_sentence_case_authored_kept(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    dave, _ = await help.player("Dave Kim")
    [mia] = await help.kids(dave, ("Mia Kim",))

    async def series(title: str, kind: str, price: int, day: int) -> str:
        return await help.series(
            teacher,
            kind=kind,
            title=title,
            audience="all",
            capacity=1 if kind == "private" else 4,
            priceCents=price,
            methods=["venmo"],
            startDate=world.in_days(day),
        )

    generic = await series("Private lesson", "private", 9000, 5)
    authored = await series("Private Lesson Pro", "private", 8000, 6)
    named = await series("Junior Development (10–14)", "group", 3500, 7)
    mine = await series("Private lesson", "private", 7000, 8)
    await help.book(api, dave, generic, playerIds=[mia["id"]], method="venmo")
    await help.book(api, dave, authored, playerIds=[mia["id"]], method="venmo")
    await help.book(api, dave, named, playerIds=[mia["id"]], method="venmo")
    await help.book(api, dave, mine, method="venmo")
    assert sorted(c["text"] for c in await _pay_cards(api, dave)) == sorted(
        [
            f"You need to pay Alex $35 for Mia’s Junior Development (10–14) on {_day(7)}.",
            f"You need to pay Alex $70 for a private lesson on {_day(8)}.",
            f"You need to pay Alex $80 for Mia’s Private Lesson Pro on {_day(6)}.",
            f"You need to pay Alex $90 for Mia’s private lesson on {_day(5)}.",
        ]
    )


async def test_calendar_badge_matches_todo_cards(api: httpx.AsyncClient) -> None:
    teacher, _headers = await _coach(api)
    cardio = await help.series(teacher, title="Cardio Tennis", capacity=4, priceCents=2500, methods=["venmo"], startDate=world.in_days(4))
    maya, _ = await help.player("Maya Chen")
    await help.make_client(api, teacher, maya)
    assert await _calendar_badge(api, maya) == 1
    await help.book(api, maya, cardio, method="venmo")
    assert await _calendar_badge(api, maya) == 2
    await help.coach_invites(api, teacher, maya, startDate=world.in_days(8), startTime="10:00")
    todo = await _todo(api, maya)
    assert sorted(c["kind"] for c in todo["cards"]) == ["invite", "pay", "pay"]
    assert todo["badge"] == 3
    assert all(c["badge"] for c in todo["cards"])
    assert await _calendar_badge(api, maya) == 3
    assert await _calendar_badge(api, maya) == len(todo["cards"])


async def test_coach_badge_counts_every_card(api: httpx.AsyncClient) -> None:
    teacher, _headers = await _coach(api)
    clinic = await help.series(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], startDate=world.in_days(5))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, clinic, method="venmo")
    sent = await api.post(f"/v1/bookings/{made['booking']['id']}/mark-sent", headers=await on_the_phone(maya), json={"method": "venmo"})
    assert sent.status_code == 200, sent.text[:200]
    todo = await _todo(api, teacher)
    assert len(todo["cards"]) > 0
    assert await _calendar_badge(api, teacher) == len(todo["cards"])
    assert todo["badge"] == len(todo["cards"])


async def test_pay_card_uses_offering_time_zone(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    la = await world.lesson(
        teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], audience="all", startDate=world.in_days(5)
    )
    tokyo = await world.lesson(teacher, title="Clinic", capacity=4, priceCents=6000, methods=["venmo"], audience="all", startDate=world.in_days(6))
    [la_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [la["offering"]["id"]])
    [tokyo_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [tokyo["offering"]["id"]])
    maya, _ = await help.player("Maya Chen")
    a = await help.book(api, maya, la_session["id"], method="venmo")
    b = await help.book(api, maya, tokyo_session["id"], method="venmo")
    await _db.db.query("UPDATE sessions SET starts_at = '2026-12-04T03:30:00Z', ends_at = '2026-12-04T04:30:00Z' WHERE id = $1", [la_session["id"]])
    await _db.db.query("UPDATE offerings SET timezone = 'America/Los_Angeles' WHERE id = $1", [la["offering"]["id"]])
    await _db.db.query("UPDATE sessions SET starts_at = '2026-12-03T20:30:00Z', ends_at = '2026-12-03T21:30:00Z' WHERE id = $1", [tokyo_session["id"]])
    await _db.db.query("UPDATE offerings SET timezone = 'Asia/Tokyo' WHERE id = $1", [tokyo["offering"]["id"]])
    texts = {c["path"].split("?")[0]: c["text"] for c in await _pay_cards(api, maya)}
    assert texts[f"/b/{a['booking']['id']}"] == "You need to pay Alex $90 for a private lesson on Thu, Dec 3."
    assert texts[f"/b/{b['booking']['id']}"] == "You need to pay Alex $60 for Clinic on Fri, Dec 4."


async def test_same_weekday_bookings_stay_distinct(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    one = await help.series(teacher, title="Junior Development", audience="juniors", capacity=4, priceCents=3500, methods=["venmo"], startDate=world.in_days(5))
    two = await help.series(
        teacher, title="Junior Development", audience="juniors", capacity=4, priceCents=3500, methods=["venmo"], startDate=world.in_days(12)
    )
    dave, _ = await help.player("Dave Kim")
    [leo] = await help.kids(dave, ("Leo Kim",), tier="green_ball")
    first = await help.book(api, dave, one, playerIds=[leo["id"]], method="venmo")
    second = await help.book(api, dave, two, playerIds=[leo["id"]], method="venmo")
    cards = await _pay_cards(api, dave)
    assert sorted(c["text"] for c in cards) == sorted(
        [f"You need to pay Alex $35 for Leo’s Junior Development on {_day(5)}.", f"You need to pay Alex $35 for Leo’s Junior Development on {_day(12)}."]
    )
    assert _day(5).split(",")[0] == _day(12).split(",")[0]
    assert _day(5) != _day(12)
    assert sorted(c["path"].split("?")[0] for c in cards) == sorted([f"/b/{first['bookings'][0]['id']}", f"/b/{second['bookings'][0]['id']}"])
    assert all([a["label"] for a in c["actions"]] == ["Pay", "I paid"] for c in cards)


async def test_article_only_for_generic_private(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    priv = await world.lesson(
        teacher, kind="private", title="Private lesson", capacity=1, priceCents=9000, methods=["venmo"], audience="all", startDate=world.in_days(5)
    )
    group = await world.lesson(
        teacher, kind="group", title="Group lesson", capacity=4, priceCents=6000, methods=["venmo"], audience="all", startDate=world.in_days(6)
    )
    [priv_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [priv["offering"]["id"]])
    [group_session] = await _db.db.query("SELECT id FROM sessions WHERE offering_id = $1", [group["offering"]["id"]])
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, priv_session["id"], method="venmo")
    await help.book(api, maya, group_session["id"], method="venmo")
    assert sorted(c["text"] for c in await _pay_cards(api, maya)) == sorted(
        [f"You need to pay Alex $90 for a private lesson on {_day(5)}.", f"You need to pay Alex $60 for group lesson on {_day(6)}."]
    )


async def test_merged_event_order_names_every_day(api: httpx.AsyncClient) -> None:
    teacher, headers = await _coach(api)
    await help.connect_card(api, teacher)
    dave, _ = await help.player("Dave Kim")
    [mia, leo] = await help.kids(dave, ("Mia Kim", "Leo Kim"), tier="green_ball")
    start = world.in_days(10)
    end = world.in_days(15)
    created = await api.post(
        "/v1/host/events",
        headers=headers,
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Summer Camp",
            "audience": "juniors",
            "capacity": 10,
            "schedule": {"startDate": start, "endDate": end, "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
            "methods": ["venmo"],
            "options": [{"label": "All days", "priceCents": 15000}],
        },
    )
    assert created.status_code in (200, 201), created.text[:300]
    event_id = created.json()["event"]["id"]
    published = await api.post(f"/v1/host/events/{event_id}/publish", headers=headers, json={})
    assert published.json()["event"]["status"] == "published", published.text[:200]
    detail = (await api.get(f"/v1/host/events/{event_id}", headers=headers)).json()
    option = detail["options"][0]["id"]
    signed = await api.post(
        f"/v1/events/{event_id}/registrations",
        headers=await on_the_phone(dave),
        json={
            "optionId": option,
            "playerId": mia["id"],
            "entries": [{"playerId": mia["id"], "optionId": option}, {"playerId": leo["id"], "optionId": option}],
            "photoConsent": True,
            "method": "venmo",
        },
    )
    assert signed.status_code == 201, signed.text[:300]
    [late_reg, early_reg] = [r["id"] for r in signed.json()["registrations"]]
    days = await _db.db.query("SELECT id, date FROM event_days WHERE event_id = $1 ORDER BY date", [event_id])
    assert len(days) == 6
    before = [{"id": c["id"], "path": c["path"], "actions": c["actions"]} for c in await _pay_cards(api, dave)]
    bill_before = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(dave))).json()["items"]
    await _db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [late_reg, [d["id"] for d in days[3:6]]])
    await _db.db.query("UPDATE event_registrations SET day_ids = $2 WHERE id = $1", [early_reg, [d["id"] for d in days[1:3]]])

    def civil(d):
        return datetime.strptime(d, "%Y-%m-%d").strftime("%b %-d")

    cards = await _pay_cards(api, dave)
    assert len(cards) == 1
    assert cards[0]["id"] == f"pay:{late_reg}"
    kept = [civil(d["date"]) for d in days[1:]]
    assert cards[0]["text"] == f"You need to pay Alex $300 for Summer Camp (Mia and Leo) on {', '.join(kept[:-1])} and {kept[-1]}."
    assert civil(days[0]["date"]) not in cards[0]["text"]
    assert [{"id": c["id"], "path": c["path"], "actions": c["actions"]} for c in cards] == before
    bill_after = (await api.get("/v1/payments/to-pay", headers=await on_the_phone(dave))).json()["items"]

    def key(i):
        return (i.get("bookingId"), i.get("registrationId"), i["amountCents"])

    assert [key(i) for i in bill_after] == [key(i) for i in bill_before]
    assert [a["label"] for a in cards[0]["actions"]] == ["Pay", "I paid"]


async def test_template_tokens_stay_literal(api: httpx.AsyncClient) -> None:
    teacher, _ = await _coach(api)
    await _db.db.query("UPDATE users SET display_name = '{amount} Rivera' WHERE id = $1", [teacher["userId"]])
    a = await help.series(teacher, title="{date} Clinic", capacity=4, priceCents=6000, methods=["venmo"], startDate=world.in_days(6))
    b = await help.series(teacher, title="{what} & $& Clinic", capacity=4, priceCents=7000, methods=["venmo"], startDate=world.in_days(7))
    maya, _ = await help.player("Maya Chen")
    await help.book(api, maya, a, method="venmo")
    await help.book(api, maya, b, method="venmo")
    assert sorted(c["text"] for c in await _pay_cards(api, maya)) == sorted(
        [f"You need to pay {{amount}} $60 for {{date}} Clinic on {_day(6)}.", f"You need to pay {{amount}} $70 for {{what}} & $& Clinic on {_day(7)}."]
    )


async def test_held_card_spot_omits_coach_name(api: httpx.AsyncClient) -> None:
    teacher, _ = await help.coach()
    await help.connect_card(api, teacher)
    cardio = await help.series(teacher, title="Cardio", capacity=4, priceCents=2500, methods=["card"], startDate=world.in_days(6))
    maya, _ = await help.player("Maya Chen")
    made = await help.book(api, maya, cardio, method="card")
    assert made["booking"]["status"] == "held"
    cards = await _pay_cards(api, maya)
    assert len(cards) == 1
    assert "Alex" not in cards[0]["text"] and cards[0].get("person") is None
