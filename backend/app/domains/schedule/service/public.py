from __future__ import annotations

from typing import TYPE_CHECKING, Any

from app.core.db import Db
from app.core.errors import fail
from app.domains.accounts.service.visibility import readable_lines
from app.domains.coaches.repo import mypage as mypage_repo
from app.domains.coaches.service.courts import list_courts
from app.domains.coaches.service.mypage import my_page_public_filter
from app.domains.coaches.service.profile import require_public_provider
from app.domains.coaches.service.setup import setup_flow
from app.domains.events.service.lists import event_cards, my_event_states
from app.domains.schedule.repo import commands as repo
from app.domains.schedule.service.sessions import list_offering_sessions, list_public_sessions, mine_child_names, my_session_states
from app.domains.students.service.blocks import pair_block_state, provider_user_id
from app.domains.students.service.students import is_client_user
from app.shared.wording import BOOKING_COPY

if TYPE_CHECKING:
    from app.domains.accounts.types import Actor
    from app.domains.schedule.types import CoachEvent, CoachSchedule, PublicSession, ScheduleCourt, SeriesView


async def view_series(db: Db, actor: Actor | None, offering_id: str) -> SeriesView:
    rows = await db.query(repo.SERIES_ROW_SQL, [offering_id])
    if not rows:
        raise fail.not_found("Series")
    series = rows[0]
    if (
        series["visibility"] != "public"
        and (actor is None or actor.get("providerId") != series["providerId"])
        and not (series["visibility"] == "clients" and actor is not None and await is_client_user(db, series["providerId"], actor["userId"]))
    ):
        raise fail.forbidden(
            "This series is by invitation from the coach." if series["visibility"] == "invite" else "This series is for people the coach already coaches."
        )
    found = await list_offering_sessions(db, offering_id)
    states = await my_session_states(db, actor["userId"], [s["id"] for s in found]) if actor else None
    return {
        "series": series,
        "sessions": [{**s, "mine": states.get(s["id"]) if states is not None else None} for s in found],
        "signedOutNote": None if actor else BOOKING_COPY["signedOutNote"],
    }


async def coach_schedule(db: Db, actor: Actor | None, slug: str) -> CoachSchedule:
    provider = await require_public_provider(db, slug, actor["userId"] if actor else "")
    flow = await setup_flow(db, provider["id"])
    page_prefs = await my_page_public_filter(db, provider["id"])
    if not page_prefs["showCredentials"]:
        provider["certifications"] = []
    listed = list(await list_public_sessions(db, provider["id"])) if page_prefs["showUpcoming"] else []
    is_self = bool(actor and actor["providerId"] == provider["id"])
    hidden_offerings = set() if is_self else set(await mypage_repo.hidden_offerings(db, provider["id"]))
    listed = [
        s
        for s in listed
        if (flow["canTakeBookings"] or s["priceCents"] == 0) and s["id"] not in page_prefs["hidden"] and s["offeringId"] not in hidden_offerings
    ]
    states = await my_session_states(db, actor["userId"], [s["id"] for s in listed]) if actor else None
    children = await mine_child_names(db, actor["userId"], [s["id"] for s in listed]) if actor else None
    sessions: list[PublicSession] = [
        {**s, "mine": states.get(s["id"]), "mineChild": children.get(s["id"])} if states is not None and children is not None else s for s in listed
    ]
    cards = list(await event_cards(db, provider["id"])) if flow["canTakeBookings"] else []
    cards = [e for e in cards if e["id"] not in page_prefs["hiddenEvents"]]
    event_states = await my_event_states(db, actor["userId"], [e["id"] for e in cards]) if actor else None
    found: Any = [{**e, "mine": event_states.get(e["id"])} if event_states is not None else e for e in cards]
    events: list[CoachEvent] = found
    courts: list[ScheduleCourt] = []
    if is_self or (await readable_lines(db, actor["userId"] if actor else "", await provider_user_id(db, provider["id"])) or {}).get("homeCourts", True):
        courts = [{"id": c["id"], "name": c["name"]} for c in await list_courts(db, provider["id"], active_only=True, order="manual")]
    answer: CoachSchedule = {
        "provider": provider,
        "openTimes": flow["openTimes"],
        "canTakeBookings": flow["canTakeBookings"],
        "sessions": sessions,
        "events": events,
        "courts": courts,
        "signedOutNote": None if actor else BOOKING_COPY["signedOutNote"],
        "blocked": await pair_block_state(db, actor["userId"], await provider_user_id(db, provider["id"])) if actor else "none",
    }
    return answer
