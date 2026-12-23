from datetime import timedelta
from typing import cast

from fastapi import APIRouter

from app.api.deps import CoachId, Database
from app.api.route import ApiRoute
from app.core import clock
from app.domains.coaches.schemas import CoachSettingsChanges
from app.domains.coaches.service import profile
from app.domains.coaches.types import CoachSettings, ProviderSettings
from app.domains.payments.service.payhow import get_pay_how
from app.domains.schedule.service.start_times import busy_between, default_start, usual_start
from app.shared.format import window_text
from app.shared.wording import INVITE_COPY

router = APIRouter(tags=["coach"], route_class=ApiRoute)


@router.get("/coach/settings", summary="Your coaching business settings: rates, policies, payouts, and how players pay you.")
async def get_coach_settings(db: Database, coach: CoachId) -> CoachSettings:
    settings = await profile.require_provider(db, coach)
    now = clock.now()
    busy = await busy_between(db, coach, now, now + timedelta(days=2))
    return cast(
        "CoachSettings",
        {
            **settings,
            "payHow": await get_pay_how(db, coach),
            "defaultStart": default_start(settings["timezone"], now, busy, await usual_start(db, coach)),
            "weeklyCardText": INVITE_COPY["formDayBefore"].replace("{window}", window_text(settings["cancelWindowHours"]), 1),
        },
    )


@router.patch("/coach/settings", summary="Change your business settings. What you leave out stays as it is.")
async def update_coach_settings(db: Database, coach: CoachId, changes: CoachSettingsChanges) -> ProviderSettings:
    return await profile.update_provider(db, coach, changes)
