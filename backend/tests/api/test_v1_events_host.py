from uuid import uuid4

import httpx

from app.core import db
from app.domains.events.schemas import NewEvent
from app.domains.events.service import host_events as host_events_svc
from app.domains.events.service.family import register_family
from app.domains.events.service.host import mark_signup_paid
from app.domains.events.service.host_draws import make_draw
from app.domains.events.signup_schemas import NewRegistration
from tests import world
from tests.api.people import on_the_phone

HOST = "/v1/host"
EVENTS = f"{HOST}/events"


def _new(person: dict[str, str]) -> dict[str, str]:
    return {**person, "Idempotency-Key": uuid4().hex}


def _camp() -> dict[str, object]:
    return {
        "kind": "camp",
        "locationName": "Central Park Courts",
        "title": "Summer Camp",
        "capacity": 20,
        "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
        "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
        "methods": [],
        "options": [{"label": "Whole camp", "priceCents": 0}],
    }


async def _draft(api: httpx.AsyncClient, coach: dict[str, str]) -> dict[str, object]:
    created = await api.post(EVENTS, headers=_new(coach), json=_camp())
    assert created.status_code == 201
    return created.json()


async def test_host_runs_a_camp(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    detail = await _draft(api, coach)
    event_id = detail["event"]["id"]
    assert detail["event"]["status"] == "draft"
    seen = (await api.get(f"{EVENTS}/{event_id}", headers=coach)).json()
    assert seen["event"]["title"] == "Summer Camp"
    changed = (await api.patch(f"{EVENTS}/{event_id}", headers=coach, json={"title": "Summer Camp 2"})).json()
    assert (changed["event"]["title"], changed["notified"]) == ("Summer Camp 2", 0)
    published = (await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))).json()
    assert published["event"]["status"] == "published"
    hosted = (await api.get(EVENTS, headers=coach)).json()
    assert any(item["id"] == event_id for item in hosted["items"])
    found = (await api.get("/v1/events", headers=coach)).json()
    assert any(item["id"] == event_id for item in found["items"])
    public = (await api.get(f"/v1/events/{event_id}")).json()
    assert public["event"]["title"] == "Summer Camp 2"
    preview = (await api.get(f"{EVENTS}/{event_id}/cancel-preview", headers=coach)).json()
    assert preview["notified"] == 0
    cancelled = (await api.post(f"{EVENTS}/{event_id}/cancel", headers=_new(coach), json={})).json()
    assert cancelled["summary"] == "Cancelled. Everyone is told."


async def test_host_clears_age_range_with_null(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    created = await api.post(EVENTS, headers=_new(coach), json={**_camp(), "ageMin": 8, "ageMax": 12})
    assert created.status_code == 201
    event_id = created.json()["event"]["id"]
    changed = await api.patch(f"{EVENTS}/{event_id}", headers=coach, json={"ageMin": None, "ageMax": None})
    assert changed.status_code == 200
    seen = (await api.get(f"{EVENTS}/{event_id}", headers=coach)).json()
    assert seen["event"]["ageMin"] is None and seen["event"]["ageMax"] is None


async def test_one_price_for_the_whole_camp(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    body = {**_camp(), "methods": ["cash"], "pricing": {"mode": "full", "priceCents": 12000}}
    del body["options"]
    created = await api.post(EVENTS, headers=_new(coach), json=body)
    assert created.status_code == 201, created.json()
    event_id, [option] = created.json()["event"]["id"], created.json()["options"]
    assert (option["label"], option["priceCents"]) == ("Whole camp", 12000)
    changed = await api.patch(f"{EVENTS}/{event_id}", headers=coach, json={"pricing": {"mode": "full", "priceCents": 13000}})
    assert changed.status_code == 200, changed.json()
    assert [(o["id"], o["priceCents"]) for o in changed.json()["options"]] == [(option["id"], 13000)]


async def test_host_methods_come_back_without_duplicates(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    body = {**_camp(), "methods": ["cash", "cash"], "options": [{"label": "Whole camp", "priceCents": 500}]}
    created = await api.post(EVENTS, headers=_new(coach), json=body)
    assert created.status_code == 201, created.json()
    assert created.json()["event"]["methods"] == ["cash"]


async def test_host_deletes_a_draft(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    detail = await _draft(api, coach)
    assert (await api.delete(f"{EVENTS}/{detail['event']['id']}", headers=coach)).status_code == 204


async def test_host_invites_a_cohost(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    friend_actor = await world.coach("Casey Lee")
    friend = await on_the_phone(friend_actor)
    detail = await _draft(api, coach)
    event_id = detail["event"]["id"]
    invited = await api.post(f"{EVENTS}/{event_id}/hosts", headers=_new(coach), json={"userId": friend_actor["userId"]})
    assert invited.status_code == 201
    answered = await api.post(f"{EVENTS}/{event_id}/host-invite/respond", headers=_new(friend), json={"accept": True})
    assert answered.status_code == 204
    seen = (await api.get(f"{EVENTS}/{event_id}", headers=coach)).json()
    assert next(host["userId"] for host in seen["hosts"] if host["userId"] == friend_actor["userId"])
    host_id = next(host["hostId"] for host in seen["hosts"] if host["userId"] == friend_actor["userId"])
    assert (await api.delete(f"{EVENTS}/{event_id}/hosts/{host_id}", headers=coach)).status_code == 204


async def test_host_posts_a_day_plan(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    detail = await _draft(api, coach)
    event_id, day_id = detail["event"]["id"], detail["days"][0]["id"]
    posted = (await api.post(f"{EVENTS}/{event_id}/days/{day_id}/plan/post", headers=_new(coach), json={"skills": ["serve"]})).json()
    assert posted["plan"] == "serve"
    days = (await api.get("/v1/event-days", headers=coach, params={"days": 30})).json()
    assert any(day["dayId"] == day_id for day in days["items"])
    await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))
    preview = (await api.get(f"{EVENTS}/{event_id}/days/{day_id}/cancel-preview", headers=coach)).json()
    assert preview["notified"] == 0


async def _player_id(actor: dict[str, object]) -> str:
    rows = await db.db.query("SELECT id FROM players WHERE user_id = $1 AND removed_at IS NULL", [actor["userId"]])
    return rows[0]["id"]


async def _paid_camp(api: httpx.AsyncClient, coach: dict[str, str], coach_actor: dict[str, object], price: int = 1000) -> dict[str, object]:
    created = await api.post(
        EVENTS,
        headers=_new(coach),
        json={
            "kind": "camp",
            "locationName": "Central Park Courts",
            "title": "Paid Camp",
            "capacity": 20,
            "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
            "refund": {"fullRefundDaysBefore": 0, "lateRefundPct": 0},
            "methods": ["cash"],
            "options": [{"label": "Whole camp", "priceCents": price}],
        },
    )
    assert created.status_code == 201
    detail = created.json()
    event_id, option_id = detail["event"]["id"], detail["options"][0]["id"]
    await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(coach))
    regs = []
    for name in ("Paid Ana", "Paid Bo"):
        actor = await world.player(name)
        signed = await register_family(
            db.db,
            actor,
            event_id,
            NewRegistration(player_id=await _player_id(actor), option_id=option_id, photo_consent=True, method="cash"),
            f"paid-{actor['userId']}",
            None,
        )
        await mark_signup_paid(db.db, coach_actor, signed["registration"]["id"], "cash")
        regs.append(signed["registration"]["id"])
    return {"eventId": event_id, "optionId": option_id, "dayIds": [day["id"] for day in detail["days"]], "regs": regs}


async def test_host_cancels_a_paid_camp(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    camp = await _paid_camp(api, coach, coach_actor)
    cancelled = (await api.post(f"{EVENTS}/{camp['eventId']}/cancel", headers=_new(coach), json={"reason": "Rain"})).json()
    assert cancelled["notified"] == 2
    assert cancelled["refundedCents"] == 0
    assert [(item["amountCents"], item["method"]) for item in cancelled["directRefunds"]] == [(1000, "cash"), (1000, "cash")]
    assert cancelled["summary"] == "Cancelled. Everyone is told."
    rows = await db.db.query("SELECT status, price_cents, balance_due_cents FROM event_registrations WHERE id = ANY($1)", [camp["regs"]])
    assert [(row["status"], row["price_cents"], row["balance_due_cents"]) for row in rows] == [("cancelled", 1000, None), ("cancelled", 1000, None)]


async def test_host_cancels_one_paid_day(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    camp = await _paid_camp(api, coach, coach_actor)
    done = (await api.post(f"{EVENTS}/{camp['eventId']}/days/{camp['dayIds'][0]}/cancel", headers=_new(coach), json={"reason": "Rain"})).json()
    assert done["notified"] == 2
    assert done["refundedCents"] == 0
    assert done["owedReducedCents"] == 0
    assert [(item["amountCents"], item["method"]) for item in done["directRefunds"]] == [(333, "cash"), (333, "cash")]
    assert done["summary"] == "Cancelled. Everyone is told."
    day = await db.db.query("SELECT status FROM event_days WHERE id = $1", [camp["dayIds"][0]])
    assert day[0]["status"] == "cancelled"
    regs = await db.db.query("SELECT price_cents FROM event_registrations WHERE id = ANY($1)", [camp["regs"]])
    assert [row["price_cents"] for row in regs] == [667, 667]


async def test_host_cannot_shrink_below_taken(api: httpx.AsyncClient) -> None:
    coach_actor = await world.coach()
    coach = await on_the_phone(coach_actor)
    camp = await _paid_camp(api, coach, coach_actor)
    refused = await api.patch(f"{EVENTS}/{camp['eventId']}", headers=coach, json={"capacity": 1})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (409, "capacity_below_taken")
    changed = (
        await api.patch(
            f"{EVENTS}/{camp['eventId']}",
            headers=coach,
            json={"options": [{"id": camp["optionId"], "label": "Whole camp", "priceCents": 2000}]},
        )
    ).json()
    assert changed["options"][0]["priceCents"] == 2000


async def test_cohost_cannot_cancel(api: httpx.AsyncClient) -> None:
    coach = await on_the_phone(await world.coach())
    friend_actor = await world.coach("Casey Fox")
    friend = await on_the_phone(friend_actor)
    detail = await _draft(api, coach)
    event_id = detail["event"]["id"]
    await api.post(f"{EVENTS}/{event_id}/hosts", headers=_new(coach), json={"userId": friend_actor["userId"]})
    await api.post(f"{EVENTS}/{event_id}/host-invite/respond", headers=_new(friend), json={"accept": True})
    refused = await api.post(f"{EVENTS}/{event_id}/cancel", headers=_new(friend), json={})
    assert (refused.status_code, refused.json()["error"]["details"]["reason"]) == (403, "creator_only")
    assert (await api.post(f"{EVENTS}/{event_id}/publish", headers=_new(friend))).status_code == 403


async def test_schedule_match_answers_204(api: httpx.AsyncClient) -> None:
    actor = await world.coach()
    coach = await on_the_phone(actor)
    assert actor["providerId"] is not None
    made = await host_events_svc.create_event(
        db.db,
        actor["providerId"],
        actor,
        NewEvent.model_validate(
            {
                "kind": "match",
                "title": "Club Champs",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": [],
                "options": [{"label": "Open", "priceCents": 0, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    event_id = made["event"]["id"]
    await host_events_svc.publish_event(db.db, actor, event_id)
    option_id = made["options"][0]["id"] if "options" in made else None
    if option_id is None:
        [row] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
        option_id = row["id"]
    players = []
    for name in ("Quinn A", "Quinn B"):
        player = await world.player(name)
        players.append(player)
        await db.db.query("UPDATE players SET wtn = 20.5 WHERE id = $1", [player["playerId"]])
        await register_family(
            db.db,
            player,
            event_id,
            NewRegistration(player_id=player["playerId"], option_id=option_id, photo_consent=True),
            f"champ-{player['userId']}",
            None,
        )
    view = await make_draw(db.db, actor, option_id, "single_elimination", "random")
    assert [rating["value"] for entry in view["entries"] for ratings in entry["ratings"] for rating in ratings] == [20.5, 20.5]
    match_id = view["rounds"][0]["matches"][0]["id"]
    saved = await api.put(f"{HOST}/matches/{match_id}/schedule", headers=coach, json={"startsAt": None, "courtLabel": "Court 1"})
    assert saved.status_code == 204, saved.text[:200]
    published = await api.post(f"{HOST}/event-options/{option_id}/draw/publish", headers=_new(coach), json={})
    assert published.status_code == 200, published.text[:200]
    [mine] = (await api.get("/v1/registrations", headers=await on_the_phone(players[0]))).json()["items"]
    assert mine["nextMatch"]["id"] == match_id
    assert {"sets", "matchTiebreak", "winner", "scoreLabel"} <= mine["nextMatch"].keys()


async def test_host_cancels_a_match_says_only_cancelled(api: httpx.AsyncClient) -> None:
    actor = await world.coach()
    coach = await on_the_phone(actor)
    assert actor["providerId"] is not None
    made = await host_events_svc.create_event(
        db.db,
        actor["providerId"],
        actor,
        NewEvent.model_validate(
            {
                "kind": "match",
                "title": "Club Champs",
                "capacity": 20,
                "schedule": {"startDate": world.in_days(2), "endDate": world.in_days(4), "startTime": "09:00", "endTime": "12:00"},
                "refund": {"fullRefundDaysBefore": 7, "lateRefundPct": 0},
                "methods": [],
                "options": [{"label": "Open", "priceCents": 0, "capacity": 8, "division": {"format": "singles", "gender": "open"}}],
            }
        ),
    )
    event_id = made["event"]["id"]
    await host_events_svc.publish_event(db.db, actor, event_id)
    [row] = await db.db.query("SELECT id FROM event_options WHERE event_id = $1", [event_id])
    for name in ("Quinn A", "Quinn B"):
        player = await world.player(name)
        await register_family(
            db.db, player, event_id, NewRegistration(player_id=player["playerId"], option_id=row["id"], photo_consent=True), f"champ-{player['userId']}", None
        )
    cancelled = (await api.post(f"{EVENTS}/{event_id}/cancel", headers=_new(coach), json={"reason": "Rain"})).json()
    assert cancelled["summary"] == "Cancelled. Everyone is told."
    assert cancelled["notified"] == 2
