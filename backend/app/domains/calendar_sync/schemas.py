from typing import Annotated, Literal

from pydantic import StringConstraints

from app.core.bodies import Body


class AuthorizationBody(Body):
    client: Literal["web", "ios"]


class GrantBody(Body):
    grant: Annotated[str, StringConstraints(min_length=1, max_length=200)]


class ConnectBody(Body):
    calendar: Annotated[str, StringConstraints(min_length=1, max_length=256)]
