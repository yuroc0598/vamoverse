from typing import Annotated, Any

from pydantic import Field, StringConstraints

from app.core.bodies import Body
from app.core.fields import BLANK_IS_NONE, LeftOut


class RequestConnection(Body):
    user_id: Annotated[str, Field(description="The person to ask.")]
    note: Annotated[
        str | None, StringConstraints(strip_whitespace=True, max_length=300), BLANK_IS_NONE, Field(description="An optional note with the request.")
    ] = None


class ReportConnection(Body):
    reason: LeftOut[Annotated[str, StringConstraints(strip_whitespace=True, max_length=500), Field(description="What was wrong (at most 500 characters).")]] = (
        None
    )


class QrCode(Body):
    code: Annotated[Any, Field(description="The code from the shared link.")] = None


class FollowBody(Body):
    user_id: Annotated[str, Field(description="The person to follow.")]
