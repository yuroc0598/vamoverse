from typing import TypedDict

from app.domains.app_info.flags import event_details_enabled, privacy_enabled, report_v3_enabled
from app.domains.connector.service.flag import connector_enabled


class AppCapabilities(TypedDict):
    connector: bool
    eventDetails: bool
    privacy: bool
    reportV3: bool


def capabilities() -> AppCapabilities:
    return {
        "connector": connector_enabled(),
        "eventDetails": event_details_enabled(),
        "privacy": privacy_enabled(),
        "reportV3": report_v3_enabled(),
    }
