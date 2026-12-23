import re
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from app.core.bodies import Body
from app.core.fields import says

_TOKEN = re.compile(r"\A[0-9a-f]{64,200}\Z", re.ASCII)
Token = Annotated[str, StringConstraints(strip_whitespace=True, to_lower=True), says(_TOKEN.fullmatch, "That isn’t a device token.")]


class DeviceRegistration(Body):
    token: Annotated[Token, Field(description="The phone's push token.")]
    environment: Annotated[Literal["sandbox", "production"], Field(description="Use sandbox for test builds, production for the App Store build.")]


class DeviceRemoval(Body):
    token: Annotated[Token, Field(description="The phone's push token.")]
