from typing import Annotated

from app.core.schemas import StrictInput, Text, maximum, minimum, trim

SUPPORT_MESSAGE_MAX = 2000


class SupportSendInput(StrictInput):
    message: Annotated[str, Text(trim, minimum(1), maximum(SUPPORT_MESSAGE_MAX))]
