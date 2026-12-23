from typing import Annotated, Literal

from app.core.schemas import Input, Text, lower, pattern, trim

device_token = Annotated[str, Text(trim, lower, pattern(r"\A[0-9a-f]{64,200}\Z", "That isn’t a device token."))]


class RegisterInput(Input):
    token: device_token
    environment: Literal["sandbox", "production"]


class UnregisterInput(Input):
    token: device_token
