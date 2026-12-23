from typing import Annotated

from pydantic import Field

from app.core.bodies import Body
from app.core.fields import ClockTime, LeftOut


class PreferenceChanges(Body):
    messages: LeftOut[Annotated[bool, Field(description="Messages from other players.")]] = None
    group_updates: LeftOut[Annotated[bool, Field(description="Updates from your groups.")]] = None
    bookings: LeftOut[Annotated[bool, Field(description="Bookings, invites, sessions, draws and matches.")]] = None
    payments: LeftOut[Annotated[bool, Field(description="Payments and packages.")]] = None
    invites: LeftOut[Annotated[bool, Field(description="Invites to connect, book or join.")]] = None
    reminder24h: LeftOut[Annotated[bool, Field(description="A reminder a day before.")]] = Field(default=None, alias="reminder24h")
    reminder2h: LeftOut[Annotated[bool, Field(description="A reminder two hours before.")]] = Field(default=None, alias="reminder2h")
    quiet_hours: LeftOut[Annotated[bool, Field(description="Pause all notifications every night.")]] = None
    quiet_from: LeftOut[Annotated[ClockTime, Field(description="Quiet starts, like 22:00.")]] = None
    quiet_to: LeftOut[Annotated[ClockTime, Field(description="Quiet ends, like 07:00.")]] = None
