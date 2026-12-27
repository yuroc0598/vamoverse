from typing import TypedDict

from app.core import settings
from app.core.errors import fail
from app.domains.calendar_sync.types import Provider

providers: tuple[Provider, ...] = ("google", "outlook")

NOT_CONFIGURED = "calendar_not_configured"

GOOGLE_SCOPES = ("https://www.googleapis.com/auth/calendar.calendarlist.readonly", "https://www.googleapis.com/auth/calendar.events.owned")
OUTLOOK_SCOPES = ("Calendars.ReadWrite", "offline_access")


class Endpoints(TypedDict):
    authorize: str
    token: str
    revoke: str | None
    api: str


def available(provider: Provider) -> bool:
    if provider == "google":
        return bool(settings.env("GOOGLE_CALENDAR_CLIENT_ID") and settings.env("GOOGLE_CALENDAR_CLIENT_SECRET"))
    return bool(settings.env("MICROSOFT_CALENDAR_CLIENT_ID") and settings.env("MICROSOFT_CALENDAR_CLIENT_SECRET"))


def require_available(provider: Provider) -> None:
    if not available(provider):
        raise fail.unavailable("Calendar sync is not set up on this server.", {"reason": NOT_CONFIGURED})


def redirect_base() -> str:
    return (settings.env("CALENDAR_OAUTH_REDIRECT_BASE") or settings.app_url()).removesuffix("/")


def double_base() -> str | None:
    if settings.is_production():
        return None
    value = settings.env("CALENDAR_DOUBLE_URL")
    return value.removesuffix("/") if value else None


def tenant() -> str:
    return settings.env("MICROSOFT_CALENDAR_TENANT") or "common"


def client_id(provider: Provider) -> str:
    return settings.env("GOOGLE_CALENDAR_CLIENT_ID" if provider == "google" else "MICROSOFT_CALENDAR_CLIENT_ID") or ""


def client_secret(provider: Provider) -> str:
    return settings.env("GOOGLE_CALENDAR_CLIENT_SECRET" if provider == "google" else "MICROSOFT_CALENDAR_CLIENT_SECRET") or ""


def scopes(provider: Provider) -> list[str]:
    return list(GOOGLE_SCOPES if provider == "google" else OUTLOOK_SCOPES)


def redirect_uri(provider: Provider) -> str:
    return f"{redirect_base()}/api/calendar/oauth/{provider}/callback"


def endpoints(provider: Provider) -> Endpoints:
    double = double_base()
    if provider == "google":
        if double:
            return {
                "authorize": f"{double}/google/auth",
                "token": f"{double}/google/token",
                "revoke": f"{double}/google/revoke",
                "api": f"{double}/google/calendar/v3",
            }
        return {
            "authorize": "https://accounts.google.com/o/oauth2/v2/auth",
            "token": "https://oauth2.googleapis.com/token",
            "revoke": "https://oauth2.googleapis.com/revoke",
            "api": "https://www.googleapis.com/calendar/v3",
        }
    if double:
        return {"authorize": f"{double}/outlook/authorize", "token": f"{double}/outlook/token", "revoke": None, "api": f"{double}/outlook/v1.0"}
    base = f"https://login.microsoftonline.com/{tenant()}/oauth2/v2.0"
    return {"authorize": f"{base}/authorize", "token": f"{base}/token", "revoke": None, "api": "https://graph.microsoft.com/v1.0"}
