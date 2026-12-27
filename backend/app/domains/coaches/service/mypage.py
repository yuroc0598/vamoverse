from __future__ import annotations

from typing import TYPE_CHECKING

from app.core import clock
from app.core.db import Db, maybe_one
from app.core.errors import fail
from app.core.unset import UNSET
from app.domains.accounts.repo import visibility as visibility_repo
from app.domains.coaches.repo import mypage as repo
from app.domains.coaches.types import MyPageFilter, MyPageState, MyPageUpcomingSession, MyPageUpdate, MyPageVisibility, MyPageWithHidden
from app.domains.schedule.repo.sessions import SESSION_SELECT

if TYPE_CHECKING:
    from app.domains.coaches.schemas import CoachPageChanges


async def get_my_page_visibility(db: Db, provider_id: str) -> MyPageWithHidden:
    row = await repo.visibility(db, provider_id)
    if row is None:
        raise fail.not_found("Coach")
    return {
        **row,
        "hiddenSessionIds": await repo.hidden_sessions(db, provider_id),
        "hiddenEventIds": await repo.hidden_events(db, provider_id),
        "hiddenOfferingIds": await repo.hidden_offerings(db, provider_id),
    }


async def update_my_page_visibility(db: Db, provider_id: str, data: MyPageUpdate) -> MyPageVisibility:
    if not await repo.exists(db, provider_id):
        raise fail.not_found("Coach")
    await repo.update_visibility(
        db,
        provider_id,
        {"show_credentials": data.get("showCredentials", UNSET), "show_upcoming": data.get("showUpcoming", UNSET)},
    )
    owner = await maybe_one(db, visibility_repo.PROVIDER_USER_OF, [provider_id])
    if owner is not None:
        if data.get("showCredentials", UNSET) is not UNSET:
            await db.query(visibility_repo.SET_LINE, [owner["user_id"], "credentials", data["showCredentials"]])
        if data.get("showUpcoming", UNSET) is not UNSET:
            await db.query(visibility_repo.SET_LINE, [owner["user_id"], "openClasses", data["showUpcoming"]])
    row = await repo.visibility(db, provider_id)
    assert row is not None
    return row


async def hide_my_page_session(db: Db, provider_id: str, session_id: str) -> dict[str, bool]:
    if not await repo.own_session(db, provider_id, session_id):
        raise fail.not_found("Session")
    await repo.hide_session(db, provider_id, session_id)
    return {"hidden": True}


async def unhide_my_page_session(db: Db, provider_id: str, session_id: str) -> dict[str, bool]:
    if not await repo.own_session(db, provider_id, session_id):
        raise fail.not_found("Session")
    await repo.unhide_session(db, provider_id, session_id)
    return {"hidden": False}


async def list_my_page_upcoming(db: Db, provider_id: str) -> list[MyPageUpcomingSession]:
    rows = await repo.upcoming(db, SESSION_SELECT, provider_id, clock.business_now())
    hidden = await repo.hidden_session_ids(db, provider_id)
    return [MyPageUpcomingSession(**s, hidden=s["id"] in hidden) for s in rows]


async def my_page_state(db: Db, provider_id: str) -> MyPageState:
    prefs = await get_my_page_visibility(db, provider_id)
    return {**prefs, "upcoming": await list_my_page_upcoming(db, provider_id)}


async def update_my_page(db: Db, provider_id: str, data: CoachPageChanges) -> MyPageState:
    if data.show_credentials is not None or data.show_upcoming is not None:
        await update_my_page_visibility(
            db,
            provider_id,
            {
                "showCredentials": data.show_credentials if data.show_credentials is not None else UNSET,
                "showUpcoming": data.show_upcoming if data.show_upcoming is not None else UNSET,
            },
        )
    if data.hide_session_id is not None:
        await hide_my_page_session(db, provider_id, data.hide_session_id)
    if data.unhide_session_id is not None:
        await unhide_my_page_session(db, provider_id, data.unhide_session_id)
    if data.hide_event_id is not None:
        await hide_my_page_event(db, provider_id, data.hide_event_id)
    if data.unhide_event_id is not None:
        await unhide_my_page_event(db, provider_id, data.unhide_event_id)
    if data.hide_offering_id is not None:
        await hide_my_page_offering(db, provider_id, data.hide_offering_id)
    if data.unhide_offering_id is not None:
        await unhide_my_page_offering(db, provider_id, data.unhide_offering_id)
    return await my_page_state(db, provider_id)


async def my_page_public_filter(db: Db, provider_id: str) -> MyPageFilter:
    prefs = await get_my_page_visibility(db, provider_id)
    return {
        "showCredentials": prefs["showCredentials"],
        "showUpcoming": prefs["showUpcoming"],
        "hidden": set(prefs["hiddenSessionIds"]),
        "hiddenEvents": set(prefs["hiddenEventIds"]),
    }


async def hide_my_page_offering(db: Db, provider_id: str, offering_id: str) -> dict[str, bool]:
    if not await repo.own_offering(db, provider_id, offering_id):
        raise fail.not_found("Offering")
    await repo.hide_offering(db, provider_id, offering_id)
    return {"hidden": True}


async def unhide_my_page_offering(db: Db, provider_id: str, offering_id: str) -> dict[str, bool]:
    if not await repo.own_offering(db, provider_id, offering_id):
        raise fail.not_found("Offering")
    await repo.unhide_offering(db, provider_id, offering_id)
    return {"hidden": False}


async def hide_my_page_event(db: Db, provider_id: str, event_id: str) -> dict[str, bool]:
    if not await repo.own_event(db, provider_id, event_id):
        raise fail.not_found("Event")
    await repo.hide_event(db, provider_id, event_id)
    return {"hidden": True}


async def unhide_my_page_event(db: Db, provider_id: str, event_id: str) -> dict[str, bool]:
    if not await repo.own_event(db, provider_id, event_id):
        raise fail.not_found("Event")
    await repo.unhide_event(db, provider_id, event_id)
    return {"hidden": False}
