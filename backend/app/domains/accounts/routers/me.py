from fastapi import APIRouter

from app.api.caller import CallerDep
from app.api.deps import Account, CurrentUser, Database, VerifiedAccount
from app.api.once import ONCE
from app.api.route import ApiRoute
from app.domains.accounts.family_schemas import OnboardingData, PrivacyChanges
from app.domains.accounts.service import onboarding, privacy
from app.domains.accounts.service.me import me_page
from app.domains.accounts.service.onboarding import OnboardingResult
from app.domains.accounts.types import MePage, Privacy
from app.domains.notifications.schemas import PreferenceChanges
from app.domains.notifications.service.preferences import read_preferences, write_preferences
from app.domains.notifications.types import NotificationPreferences, PreferenceChange

router = APIRouter(prefix="/me", tags=["me"], route_class=ApiRoute)


@router.get("", summary="The Me page, ready to show: your groups with their rows, wording and pages to open.")
async def get_me_page(db: Database, actor: CurrentUser) -> MePage:
    return await me_page(db, actor)


@router.get("/privacy", summary="Who can find you: per-channel switches. Only you can see this.")
async def get_privacy(db: Database, actor: CurrentUser) -> Privacy:
    return await privacy.read_privacy(db, actor["userId"])


@router.patch("/privacy", summary="Set who can find you per channel. Juniors cap at connections.")
async def update_privacy(db: Database, actor: CurrentUser, changes: PrivacyChanges) -> Privacy:
    return await privacy.set_privacy(db, actor["userId"], changes)


@router.get("/notification-preferences", summary="Your notification categories, reminders and quiet hours.")
async def get_notification_preferences(db: Database, actor: Account) -> NotificationPreferences:
    return await read_preferences(db, actor["userId"])


@router.patch("/notification-preferences", summary="Change any notification category, reminder or quiet hours.")
async def update_notification_preferences(db: Database, actor: Account, changes: PreferenceChanges) -> NotificationPreferences:
    return await write_preferences(db, actor["userId"], PreferenceChange(**changes.given()))


@router.post(
    "/onboarding",
    dependencies=[ONCE],
    summary="Finish sign-up on one page: name, username, adult tick, play, kids, coach or hitting. Returns the kids added and where to go next.",
)
async def complete_onboarding(db: Database, actor: VerifiedAccount, who: CallerDep, wish: OnboardingData) -> OnboardingResult:
    return await onboarding.complete_onboarding(db, actor, wish, who.ip)
