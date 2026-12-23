from typing import Annotated

from pydantic import Field

from app.core.schemas import Input, Num, Opt, StrictInput, Text, maximum, minimum, pattern, whole

TIME = r"\A([01]\d|2[0-3]):[0-5]\d\Z"


class NotificationsList(Input):
    limit: Annotated[int, Num(whole, minimum(1), maximum(100))] = 30


class NotificationsSetPreferences(StrictInput):
    messages: Opt[bool] = None
    group_updates: Opt[bool] = None
    bookings: Opt[bool] = None
    payments: Opt[bool] = None
    invites: Opt[bool] = None
    reminder24h: Opt[bool] = Field(default=None, alias="reminder24h")
    reminder2h: Opt[bool] = Field(default=None, alias="reminder2h")
    quiet_hours: Opt[bool] = None
    quiet_from: Opt[Annotated[str, Text(pattern(TIME))]] = None
    quiet_to: Opt[Annotated[str, Text(pattern(TIME))]] = None
